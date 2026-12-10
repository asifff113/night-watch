"""Plays generated nights (or the official night 0) against a running Night Watch API.

  python grader/play.py --url http://localhost:3000 --nights 20 --seed 1
  python grader/play.py --url http://localhost:3000 --night0
"""
import argparse
import copy
import http.client
import json
import os
import random
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nights as N  # noqa: E402
import reference as R  # noqa: E402

MARKS = {"Facts & features": 18, "Rule engine": 14, "Concurrency": 12, "Out-of-order handling": 12,
         "Consequences (Taka)": 12, "Ledger": 10, "Idempotency": 9, "Validation": 7, "Isolation": 6}
TIMEOUT = 8.0
LOCK = threading.Lock()
CHECKS = []      # dicts: night, seq, delivery, field, exp, got, dim, ok, rules
SLOWEST = [0.0, ""]
TAKA = {}        # night -> (saved_ref, saved_you)


# ------------------------------------------------------------------ http
class Conn:
    def __init__(self, url):
        u = urlparse(url)
        self.host, self.port, self.tls = u.hostname, u.port or (443 if u.scheme == "https" else 80), u.scheme == "https"
        if self.host == "localhost":      # avoid a ~2 s IPv6 connect stall on Windows
            import socket
            try:
                socket.create_connection(("127.0.0.1", self.port), 0.5).close()
                self.host = "127.0.0.1"
            except OSError:
                pass

    def request(self, method, path, body=None, timeout=TIMEOUT):
        t0 = time.time()
        try:
            cls = http.client.HTTPSConnection if self.tls else http.client.HTTPConnection
            c = cls(self.host, self.port, timeout=timeout)
            data = body if isinstance(body, (bytes, type(None))) else json.dumps(body, ensure_ascii=False).encode("utf8")
            c.request(method, path, data, {"Content-Type": "application/json"})
            r = c.getresponse()
            raw = r.read()
            c.close()
            el = time.time() - t0
            if el > timeout:
                return None, None, el, "timeout"
            try:
                js = json.loads(raw.decode("utf8"))
            except Exception:
                js = None
            return r.status, js, el, None
        except Exception as ex:  # noqa: BLE001
            return None, None, time.time() - t0, "%s: %s" % (type(ex).__name__, ex)


def wait_health(conn, secs=90):
    t0 = time.time()
    while time.time() - t0 < secs:
        st, js, _, _ = conn.request("GET", "/health", timeout=3)
        if st == 200 and js == {"status": "ok"}:
            return True
        time.sleep(0.5)
    return False


# ------------------------------------------------------------------ comparison
def same(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return type(a) is type(b) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    return type(a) is type(b) and a == b


def dim_of(field, delivery, first_money):
    if field.startswith("facts."):
        return "Facts & features"
    if field == "balance_after":
        return "Isolation" if first_money else "Ledger"
    if delivery == "start" or delivery == "unknown_session":
        return "Isolation"
    if delivery == "invalid":
        return "Validation"
    if delivery in ("dup", "dup_update", "mismatch"):
        return "Idempotency"
    if delivery == "rush":
        return "Concurrency"
    if delivery in ("ooo", "afterlost", "stale"):
        return "Out-of-order handling"
    return "Rule engine" if field in ("decision", "reason_codes", "matched_rules", "actions") else "Out-of-order handling"


def compare(night, seq, delivery, exp, got, ctx):
    """exp=(status, body); got=(status, body, elapsed, err). ctx: dict(money, first_money, rules)"""
    es, eb = exp
    gs, gb, el, err = got
    out = []

    def add(field, e, g):
        d = dim_of(field, delivery, ctx.get("first_money") and field == "balance_after")
        if delivery == "invalid" and ctx.get("unknown_session"):
            d = "Isolation"
        out.append({"night": night, "seq": seq, "delivery": delivery, "field": field, "exp": e, "got": g,
                    "dim": d, "ok": same(e, g), "rules": ctx.get("rules")})
    if err:
        gs_, gb_ = "<%s>" % err, None
    else:
        gs_, gb_ = gs, gb
    add("status", es, gs_)
    if es != 200:
        add("error", eb.get("error"), gb_.get("error") if isinstance(gb_, dict) else None)
        return out
    ok_body = isinstance(gb_, dict) and gs_ == 200
    g = gb_ if ok_body else {}
    for f in ("decision", "reason_codes", "matched_rules", "actions"):
        add(f, eb.get(f), g.get(f) if ok_body else "<no body>")
    if "balance_after" in eb and eb["balance_after"] is not None:
        add("balance_after", eb["balance_after"], g.get("balance_after") if ok_body else "<no body>")
    for k, v in (eb.get("facts") or {}).items():
        gf = g.get("facts") if isinstance(g.get("facts"), dict) else {}
        add("facts." + k, v, gf.get(k) if ok_body else "<no body>")
    return out


def record(chks, el, label):
    with LOCK:
        CHECKS.extend(chks)
        if el > SLOWEST[0]:
            SLOWEST[0], SLOWEST[1] = el, label


# ------------------------------------------------------------------ night planning
def add_extras(rng, e):
    e = copy.deepcopy(e)
    r = rng.random()
    if r < 0.15:
        e["x_trace_id"] = "t-%d" % rng.randrange(10 ** 6)
    elif r < 0.25 and isinstance(e.get("customer"), dict):
        e["customer"]["tier"] = "gold"
    elif r < 0.3:
        e["debug"] = {"hop": 2, "tags": ["a", "b"]}
    return e


def mutate_invalid(rng, e, code, sid):
    m = copy.deepcopy(e)
    t = m["type"]
    if code == "MALFORMED_JSON":
        return b'{"session_id": "%s", "seq": %d, "type": ' % (sid.encode(), e["seq"])
    if code == "UNKNOWN_TYPE":
        m["type"] = "WIRE_TRANSFER"
    elif code == "UNKNOWN_SESSION":
        m["session_id"] = "S-never-started-%d" % rng.randrange(10 ** 6)
    elif code == "UNKNOWN_ACCOUNT":
        if "account_id" not in m:
            return None
        if t == "TRANSFER" and m["rail"] == "INTERNAL" and rng.random() < 0.5:
            m["counterparty"]["account_id"] = "A-999999"
        else:
            m["account_id"] = "A-999999"
    elif code == "MISSING_FIELD":
        opts = [("ts", "del"), ("received_at", "null")]
        for k in R.TYPE_FIELDS[t]:
            opts.append((k, rng.choice(["del", "null"])))
        if t == "TRANSFER":
            opts.append(("counterparty.first_seen", "del"))
        if "customer" in m:
            opts.append(("customer.segment", "del"))
        k, how = rng.choice(opts)
        cur = m
        parts = k.split(".")
        for p in parts[:-1]:
            cur = cur[p]
        if how == "del":
            cur.pop(parts[-1], None)
        else:
            cur[parts[-1]] = None
    elif code == "INVALID_FIELD":
        opts = ["ts"]
        if "amount" in m:
            opts += ["neg", "zero", "float", "str"]
        if t == "TRANSFER":
            opts.append("rail")
        o = rng.choice(opts)
        if o == "ts":
            m["ts"] = "2026-12-10 23:00:00"
        elif o == "neg":
            m["amount"] = -rng.randrange(1, 500)
        elif o == "zero":
            m["amount"] = 0
        elif o == "float":
            m["amount"] = 12.5
        elif o == "str":
            m["amount"] = "1000"
        else:
            m["rail"] = "SWIFT"
    return m


def plan_night(nt, rng):
    """Return (steps, lost, expected) where steps is a list of phases."""
    n = len(nt.events)
    ev = {e["seq"]: e for e in nt.events}
    upd = nt.upd
    burst = set()
    for (a, b) in nt.bursts:
        burst.update(range(a, b + 1))
    payload = {s: add_extras(rng, e) for s, e in ev.items()}
    steps = []
    lost = []
    used_swap = set()
    i = 2
    lost_n = 0
    while i <= n:
        r = rng.random()
        if i in burst:
            a = [b for b in nt.bursts if b[0] == i]
            if a:
                ks = list(range(a[0][0], a[0][1] + 1))
                steps.append(("rush", ks))
                i = ks[-1] + 1
                continue
        free = lambda k: k <= n and k != upd and k not in burst and k != n  # noqa: E731
        if i == upd or i == n:
            steps.append(("single", i))
            i += 1
        elif r < 0.10 and free(i) and free(i + 1):
            steps.append(("swap", i, i + 1))
            i += 2
        elif r < 0.17 and lost_n < 2 and free(i) and (i + 1) not in burst and i + 1 != upd and i + 1 <= n:
            steps.append(("lost", i))
            steps.append(("single", i + 1, "afterlost"))
            lost.append(i)
            lost_n += 1
            i += 2
        elif r < 0.24 and all(free(k) for k in range(i, i + 3)):
            ks = []
            for k in range(i, min(i + rng.randint(3, 6), n)):
                if not free(k):
                    break      # stop at the update or a burst: skipping it would drop that event
                ks.append(k)
            steps.append(("rush", ks))
            i = ks[-1] + 1
        else:
            steps.append(("single", i))
            i += 1
    # decorations on singles: invalid copies, duplicates, mismatches
    singles = [k for k, s in enumerate(steps) if s[0] == "single" and s[1] not in (upd, n) and len(s) == 2]
    rng.shuffle(singles)
    deco = {}
    for code in ["MALFORMED_JSON", "MISSING_FIELD", "INVALID_FIELD", "UNKNOWN_TYPE", "UNKNOWN_SESSION", "UNKNOWN_ACCOUNT"]:
        for k in singles:
            if k in deco and "invalid" in deco[k]:
                continue
            e = ev[steps[k][1]]
            if code == "UNKNOWN_ACCOUNT" and "account_id" not in e:
                continue
            m = mutate_invalid(rng, payload[steps[k][1]], code, nt.session_id)
            if m is None:
                continue
            deco.setdefault(k, {})["invalid"] = (code, m)
            break
    for k in singles:
        d = deco.setdefault(k, {})
        if rng.random() < 0.12:
            d["dup"] = rng.choice(["after", "parallel"])
        e = ev[steps[k][1]]
        if "mismatch" not in d and rng.random() < 0.08 and e["type"] in ("TRANSFER", "MFS_CASHOUT", "CARD_TXN", "BILL_PAY", "SALARY_CREDIT", "REMITTANCE_IN"):
            d["mismatch"] = True
    return steps, lost, deco, payload


def expected_for(nt, lost):
    return R.run_night(nt.config, nt.events, nt.compiled, skip=set(lost))


# ------------------------------------------------------------------ playing
def send_event(conn, payload_obj):
    body = payload_obj if isinstance(payload_obj, bytes) else payload_obj
    return conn.request("POST", "/decide", body)


def live_rules(nt, seq):
    keys = [k for k in nt.compiled if k <= seq]
    return max(keys) if keys else 1


def rule_ctx(nt, seq, exp_body, got_body, field):
    """Texts + meanings of the rules implicated in a mismatch."""
    if field == "decision" or field == "reason_codes" or field == "matched_rules" or field == "actions" \
            or field.startswith("facts.") or field == "balance_after":
        key = live_rules(nt, seq)
        ids = set(exp_body.get("matched_rules", []) if isinstance(exp_body, dict) else [])
        if isinstance(got_body, dict) and isinstance(got_body.get("matched_rules"), list):
            ids.update(x for x in got_body["matched_rules"] if isinstance(x, str))
        info = nt.rule_info.get(key, [])
        sel = []
        for r in info:
            if r["id"] in ids or (field.startswith("facts.") and field[6:] in r["meaning"]):
                sel.append(r)
        return [dict(r, ruleset=key) for r in sel]
    return None


def play_night(conn, nt, seed, errs):
    rng = random.Random(seed * 7919 + 13)
    steps, lost, deco, payload = plan_night(nt, rng)
    exp = expected_for(nt, lost)
    ev = {e["seq"]: e for e in nt.events}
    first_money = {}
    for e in nt.events:
        if "account_id" in e and e["account_id"] not in first_money:
            first_money[e["account_id"]] = e["seq"]
    nid = nt.id
    results = {}                # seq -> got (first delivery) for taka
    threads = []

    def ctx(seq, extra=None):
        d = {"first_money": first_money.get(ev[seq].get("account_id")) == seq}
        d.update(extra or {})
        return d

    def deliver(seq, delivery, exp_override=None, body=None, extra=None, label=None):
        got = conn.request("POST", "/decide", body if body is not None else payload[seq])
        e_ = exp_override if exp_override is not None else exp[seq]
        chks = compare(nid, seq, delivery, e_, got, ctx(seq, extra))
        for c in chks:
            if not c["ok"]:
                c["rulectx"] = lambda c=c: rule_ctx(nt, seq, e_[1], got[1], c["field"])
        record(chks, got[2], "%s seq %d (%s)" % (nid, seq, delivery))
        if exp_override is None and delivery in ("seq", "ooo", "rush", "afterlost", "start"):
            results[seq] = got
        return got

    # SESSION_START alone, wait for reply
    deliver(1, "start")
    start_len = None
    for si, st in enumerate(steps):
        kind = st[0]
        if kind == "single":
            seq = st[1]
            delivery = st[2] if len(st) > 2 else "seq"
            d = deco.get(si, {})
            if "invalid" in d:
                code, m = d["invalid"]
                e_ = (400, {"error": code})
                if not isinstance(m, bytes):
                    chk = R.validate(m, set(a["account_id"] for a in nt.config["accounts"]), code != "UNKNOWN_SESSION")
                    if chk != (400, code):
                        errs.append("generator/validate disagree for %s seq %d: %s vs %s" % (nid, seq, code, chk))
                deliver(seq, "invalid", e_, body=m, extra={"unknown_session": code == "UNKNOWN_SESSION"})
            if d.get("dup") == "parallel":
                t = threading.Thread(target=deliver, args=(seq, "dup"))
                t.start()
                deliver(seq, delivery)
                t.join()
            else:
                deliver(seq, delivery)
                if d.get("dup") == "after":
                    deliver(seq, "dup")
            if d.get("mismatch"):
                m = copy.deepcopy(payload[seq])
                if "amount" in m:
                    m["amount"] = m["amount"] + 1
                deliver(seq, "mismatch", (409, {"error": "PAYLOAD_MISMATCH"}), body=m)
            if seq == nt.upd:
                olds = [s for s in range(1, seq) if s not in lost]
                for s in rng.sample(olds, min(len(olds), 4)):
                    deliver(s, "dup_update", exp_override=exp[s])
            if delivery == "afterlost":
                prev_lost = max(x for x in lost if x < seq)

                def late(k=prev_lost):
                    time.sleep(6.0)
                    deliver(k, "stale", (409, {"error": "STALE_SEQ"}))
                t = threading.Thread(target=late)
                t.start()
                threads.append(t)
        elif kind == "swap":
            a, b = st[1], st[2]
            ta = threading.Thread(target=deliver, args=(b, "ooo"))
            ta.start()
            time.sleep(rng.uniform(0.0, 0.1))
            tb = threading.Thread(target=deliver, args=(a, "ooo"))
            tb.start()
            ta.join()
            tb.join()
        elif kind == "rush":
            ks = st[1][:]
            rng.shuffle(ks)
            go = threading.Event()

            def worker(k):
                go.wait()
                deliver(k, "rush")
            ths = [threading.Thread(target=worker, args=(k,)) for k in ks]
            for t in ths:
                t.start()
            go.set()
            for t in ths:
                t.join()
        elif kind == "lost":
            pass            # never delivered now; its late copy comes 6 s after the slot is given up
    for t in threads:
        t.join()
    # Taka
    fr = nt.fraud
    s_ref = s_you = 0.0
    for e in nt.events:
        if "amount" not in e or e["type"] in R.MONEY_IN or e["seq"] in lost:
            continue
        sgn = 1.0 if e["seq"] in fr else -1.5
        rd = exp[e["seq"]][1].get("decision")
        if rd in ("HOLD", "DECLINE"):
            s_ref += sgn * e["amount"]
        g = results.get(e["seq"])
        if g and g[0] == 200 and isinstance(g[1], dict) and g[1].get("decision") in ("HOLD", "DECLINE"):
            s_you += sgn * e["amount"]
    with LOCK:
        TAKA[nid] = (s_ref, s_you, bool(fr))


# ------------------------------------------------------------------ night 0
def play_night0(conn):
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tests", "fixtures", "night_0.json")
    d = json.load(open(path, encoding="utf8"))
    waves = {}
    for w in d.get("waves", []):
        waves[tuple(sorted(w["order"]))] = w["order"]
    dl = d["deliveries"]
    by_seq = {x["event"]["seq"]: x for x in dl}
    done = set()
    i = 0
    first = True

    def go(x, delivery):
        got = conn.request("POST", "/decide", x["event"])
        chks = compare("night0", x["event"]["seq"], delivery, (x["status"], x["body"]), got,
                       {"first_money": x["event"]["type"] in ("TRANSFER",)})
        record(chks, got[2], "night0 seq %d" % x["event"]["seq"])
    while i < len(dl):
        x = dl[i]
        s = x["event"]["seq"]
        if s in done:
            i += 1
            continue
        if x["wave"] == "ooo":
            grp = [y for y in dl if y["wave"] == "ooo"]
            order = None
            for k, v in waves.items():
                if s in k:
                    order = v
            order = order or [y["event"]["seq"] for y in grp]
            ths = []
            for o in order:
                t = threading.Thread(target=go, args=(by_seq[o], "ooo"))
                t.start()
                ths.append(t)
                time.sleep(0.05)
                done.add(o)
            for t in ths:
                t.join()
        else:
            go(x, "start" if first else "seq")
            first = False
            done.add(s)
        i += 1


# ------------------------------------------------------------------ report
def short(x):
    s = json.dumps(x, ensure_ascii=False)
    return s if len(s) < 300 else s[:300] + "..."


def report():
    by = {k: [0, 0] for k in MARKS}
    for c in CHECKS:
        by[c["dim"]][1] += 1
        by[c["dim"]][0] += c["ok"]
    total = 0.0
    print("\n==== score by dimension ====")
    for k, m in MARKS.items():
        if k == "Consequences (Taka)":
            sc = [min(1.0, max(0.0, (y / r) if r > 0 else (1.0 if y >= r else 0.0))) for r, y, hasf in TAKA.values() if hasf]
            if sc:
                pts = m * sum(sc) / len(sc)
                print("%-24s %2d marks: %6.2f   (Taka saved ratio over %d fraud nights)" % (k, m, pts, len(sc)))
            else:
                pts = float(m)
                print("%-24s %2d marks: %6.2f   (no fraud night: n/a, full marks)" % (k, m, pts))
        else:
            p, t = by[k]
            if t == 0:
                pts = float(m)
                print("%-24s %2d marks: %6.2f   (no checks: n/a, full marks)" % (k, m, pts))
            else:
                pts = m * p / t
                print("%-24s %2d marks: %6.2f   (%d / %d checks)" % (k, m, pts, p, t))
        total += pts
    print("TOTAL %.2f / 100" % total)
    print("slowest reply: %.3f s  [%s]" % (SLOWEST[0], SLOWEST[1]))
    bad = [c for c in CHECKS if not c["ok"]]
    print("checks failed: %d of %d" % (len(bad), len(CHECKS)))
    for c in bad[:15]:
        print("\n--- MISMATCH night=%s seq=%s delivery=%s field=%s dim=%s" % (c["night"], c["seq"], c["delivery"], c["field"], c["dim"]))
        print("    expected: %s" % short(c["exp"]))
        print("    got:      %s" % short(c["got"]))
        rc = c.get("rulectx")
        rules = rc() if rc else None
        for r in rules or []:
            print("    rule %s (ruleset live from seq %s): %s" % (r["id"], r["ruleset"], r["text"]))
            print("      intended meaning: %s" % r["meaning"])
    return len(bad)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:3000")
    ap.add_argument("--nights", type=int, default=10)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--night0", action="store_true")
    ap.add_argument("--parallel", type=int, default=4, help="nights played at the same time")
    a = ap.parse_args()
    conn = Conn(a.url)
    if not wait_health(conn):
        print("GET /health did not return 200 within 90 s")
        return 1
    errs = []
    if a.night0:
        play_night0(conn)
    else:
        nts = [(a.seed + i, N.gen_night(a.seed + i)) for i in range(a.nights)]
        with ThreadPoolExecutor(max_workers=a.parallel) as ex:
            futs = [ex.submit(play_night, conn, nt, s, errs) for s, nt in nts]
            for f in futs:
                f.result()
    nbad = report()
    for e in errs:
        print("GRADER SELF-CHECK:", e)
    return 1 if nbad or errs else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(errors="backslashreplace")
    sys.exit(main())
