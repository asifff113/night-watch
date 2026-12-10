"""Replays tests/fixtures/night_0.json through the reference engine and compares every reply."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from reference import Engine  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURE = os.path.join(HERE, "..", "tests", "fixtures", "night_0.json")

# Compiled by hand from Rule Language page 8 (the two rulesets of night P-03).
R1 = {"version": "R-1", "default": {"decision": "APPROVE", "reason": "NONE"}, "rules": [
    {"id": "R-ATO-02", "priority": 10, "enabled": True,
     "when": {"all": [
         {"fact": "f.mins_since_sim_swap", "op": "lte", "value": 60},
         {"fact": "counterparty.is_new", "op": "eq", "value": True},
         {"any": [{"fact": "event.amount", "op": "gte", "value": 50000},
                  {"fact": "f.out_count_10m", "op": "gte", "value": 1}]}]},
     "then": {"decision": "DECLINE", "reason": "ACCOUNT_TAKEOVER", "freeze": True},
     "stop": True}]}
R2 = {"version": "R-2", "default": {"decision": "APPROVE", "reason": "NONE"}, "rules": [
    dict(R1["rules"][0]),
    {"id": "R-ATO-03", "priority": 20, "enabled": True,
     "when": {"all": [{"fact": "f.failed_logins_45m", "op": "gte", "value": 2},
                      {"fact": "f.mins_since_sim_swap", "op": "lte", "value": 60}]},
     "then": {"decision": "HOLD", "reason": "ACCOUNT_TAKEOVER", "freeze": False},
     "stop": False}]}
COMPILED = {1: R1, 5: R2}


def main():
    d = json.load(open(FIXTURE, encoding="utf8"))
    by_seq = {}
    for x in d["deliveries"]:
        by_seq.setdefault(x["event"]["seq"], x)
    eng = Engine(by_seq[1]["event"]["config"])
    bad = 0
    for seq in sorted(by_seq):
        x = by_seq[seq]
        status, body = eng.process(x["event"], COMPILED.get(seq))
        exp = x["body"]
        errs = []
        if status != x["status"]:
            errs.append(("status", x["status"], status))
        for k in ("decision", "reason_codes", "matched_rules", "actions", "balance_after"):
            if exp.get(k) != body.get(k):
                errs.append((k, exp.get(k), body.get(k)))
        for k, v in (exp.get("facts") or {}).items():
            if (body.get("facts") or {}).get(k, "<absent>") != v:
                errs.append(("facts." + k, v, (body.get("facts") or {}).get(k, "<absent>")))
        for e in errs:
            bad += 1
            print("seq", seq, "MISMATCH", e)
    print("selftest: %d replies checked, %d mismatches" % (len(by_seq), bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
