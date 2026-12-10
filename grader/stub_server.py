"""Tiny local stub of the Night Watch API for exercising play.py.

It cannot read English: it recovers the compiled rules from the grader's own generator
(session ids look like S-<seed>-<n>; night 0 uses the hand-compiled rules of selftest.py).
It does implement ordering (gap timeout), duplicates, PAYLOAD_MISMATCH, STALE_SEQ, validation.

  python grader/stub_server.py --port 3000 [--bug balance|facts|order|dup]
"""
import argparse
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nights as N  # noqa: E402
import reference as R  # noqa: E402
import selftest as ST  # noqa: E402

SESSIONS = {}
GLOCK = threading.Lock()
BUG = None


class Session:
    def __init__(self, sid, ev):
        self.cv = threading.Condition()
        self.eng = R.Engine(ev["config"])
        self.accounts = {a["account_id"] for a in ev["config"]["accounts"]}
        self.stored = {}       # seq -> (payload json, status, body)
        self.next_seq = 1
        self.gap = ev["config"].get("gap_timeout_ms", 1500) / 1000.0
        self.waiting = set()
        if sid == "S-014":
            self.compiled = ST.COMPILED
        else:
            seed = int(sid.split("-")[1])
            self.compiled = N.gen_night(seed).compiled


def handle(raw):
    try:
        ev = json.loads(raw.decode("utf8"))
        if not isinstance(ev, dict):
            raise ValueError
    except Exception:
        return 400, {"error": "MALFORMED_JSON"}
    sid = ev.get("session_id")
    with GLOCK:
        sess = SESSIONS.get(sid) if isinstance(sid, str) else None
    known = sess is not None or ev.get("type") == "SESSION_START"
    v = R.validate(ev, sess.accounts if sess else {a.get("account_id") for a in
                   (ev.get("config", {}) or {}).get("accounts", [])} if ev.get("type") == "SESSION_START" else set(), sess is not None)
    if v:
        return v[0], {"error": v[1]}
    seq = ev["seq"]
    if sess is None:
        with GLOCK:
            sess = SESSIONS.get(sid)
            if sess is None:
                sess = SESSIONS[sid] = Session(sid, ev)
    with sess.cv:
        key = json.dumps(ev, sort_keys=True)
        if seq in sess.stored:
            k0, st, body = sess.stored[seq]
            if k0 != key and BUG != "dup":
                return 409, {"error": "PAYLOAD_MISMATCH"}
            return st, body
        if seq < sess.next_seq:
            return 409, {"error": "STALE_SEQ"}
        deadline = time.time() + sess.gap
        sess.waiting.add(seq)
        while sess.next_seq < seq and seq not in sess.stored:
            left = deadline - time.time()
            if left <= 0:
                # give up the missing slots: jump to the lowest waiting seq
                sess.next_seq = min(s for s in sess.waiting if s >= sess.next_seq)
                sess.cv.notify_all()
                break
            sess.cv.wait(left)
        sess.waiting.discard(seq)
        if seq in sess.stored:
            k0, st, body = sess.stored[seq]
            return st, body
        if seq < sess.next_seq:
            return 409, {"error": "STALE_SEQ"}
        st, body = sess.eng.process(ev, sess.compiled.get(seq))
        if BUG == "balance" and "balance_after" in body and seq % 7 == 0:
            body["balance_after"] += 1
        if BUG == "facts" and body.get("facts"):
            k = next(iter(body["facts"]))
            body["facts"][k] = 12345
        sess.stored[seq] = (key, st, body)
        sess.next_seq = seq + 1
        sess.cv.notify_all()
        return st, body


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        self.send(200, {"status": "ok"})

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(n)
        st, body = handle(raw)
        self.send(st, body)

    def send(self, st, body):
        b = json.dumps(body, ensure_ascii=False).encode("utf8")
        self.send_response(st)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)


def main():
    global BUG
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=3000)
    ap.add_argument("--bug", default=None)
    a = ap.parse_args()
    BUG = a.bug
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), H)
    srv.daemon_threads = True
    print("stub listening on", a.port, flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
