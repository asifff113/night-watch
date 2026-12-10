"""Writes a JSON map from rule text to its compiled JSON, for grader/oracle_server.mjs (testing only).

  python grader/dump_rules.py --seeds 1-120 --out grader/rules_map.json

Every night the generator (nights.py) makes comes with English texts and the JSON each text means.
The three Night 0 texts get the JSON printed on page 8 of the Rule Language PDF.
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nights as N  # noqa: E402

NIGHT0 = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tests", "fixtures", "night_0.json")

# Rule Language page 8: the two rules of R-2 (R-ATO-02 is the same rule in R-1).
ATO_02 = {"when": {"all": [
    {"fact": "f.mins_since_sim_swap", "op": "lte", "value": 60},
    {"fact": "counterparty.is_new", "op": "eq", "value": True},
    {"any": [{"fact": "event.amount", "op": "gte", "value": 50000},
             {"fact": "f.out_count_10m", "op": "gte", "value": 1}]}]},
    "then": {"decision": "DECLINE", "reason": "ACCOUNT_TAKEOVER", "freeze": True}, "stop": True}
ATO_03 = {"when": {"all": [
    {"fact": "f.failed_logins_45m", "op": "gte", "value": 2},
    {"fact": "f.mins_since_sim_swap", "op": "lte", "value": 60}]},
    "then": {"decision": "HOLD", "reason": "ACCOUNT_TAKEOVER"}, "stop": False}


def add(table, text, meaning):
    if text in table and table[text] != meaning:
        raise SystemExit("the same text means two different rules: " + text)
    table[text] = meaning


def add_night0(table):
    d = json.load(open(NIGHT0, encoding="utf8"))
    meaning = {"R-ATO-02": ATO_02, "R-ATO-03": ATO_03}
    for x in d["deliveries"]:
        e = x["event"]
        ruleset = e["config"]["rules"] if e["type"] == "SESSION_START" else e.get("rules")
        for r in (ruleset or {}).get("rules", []):
            add(table, r["text"], meaning[r["id"]])


def add_seed(table, seed):
    nt = N.gen_night(seed)
    rulesets = [nt.config["rules"], next(e["rules"] for e in nt.events if e["type"] == "RULES_UPDATE")]
    compiled = list(nt.compiled.values())
    for ruleset, comp in zip(rulesets, compiled):
        by_id = {r["id"]: r for r in comp["rules"]}
        for r in ruleset["rules"]:
            c = by_id[r["id"]]
            add(table, r["text"], {"when": c["when"], "then": c["then"], "stop": c["stop"]})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", default="1-120", help="for example 1-120 or 5")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "rules_map.json"))
    a = ap.parse_args()
    low, _, high = a.seeds.partition("-")
    table = {}
    add_night0(table)
    for seed in range(int(low), int(high or low) + 1):
        add_seed(table, seed)
    with open(a.out, "w", encoding="utf8") as f:
        json.dump(table, f, ensure_ascii=False)
    print("wrote %d rule texts to %s" % (len(table), a.out))


if __name__ == "__main__":
    main()
