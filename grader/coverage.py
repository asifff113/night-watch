"""Reports which keywords / operators / situations the generator reaches over a range of seeds."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nights as N  # noqa: E402
import reference as R  # noqa: E402

used, ops, types = set(), set(), set()
cnt = {"disabled": 0, "hold_cap": 0, "frozen": 0, "insufficient": 0, "freeze_action": 0, "stop": 0, "nostop": 0}


def walk(c):
    if "all" in c or "any" in c:
        for x in c.get("all", c.get("any")):
            walk(x)
    elif "not" in c:
        walk(c["not"])
    else:
        used.add(c["fact"])
        ops.add(c["op"])


n = int(sys.argv[1]) if len(sys.argv) > 1 else 150
for s in range(1, n + 1):
    nt = N.gen_night(s)
    for comp in nt.compiled.values():
        for r in comp["rules"]:
            walk(r["when"])
            cnt["disabled"] += not r["enabled"]
            cnt["stop" if r["stop"] else "nostop"] += 1
    types.update(e["type"] for e in nt.events)
    for st, b in N.run_all(nt).values():
        rc = b.get("reason_codes", [])
        cnt["hold_cap"] += "HOLD_CAPACITY_EXCEEDED" in rc
        cnt["frozen"] += "ACCOUNT_FROZEN" in rc
        cnt["insufficient"] += "INSUFFICIENT_FUNDS" in rc
        cnt["freeze_action"] += bool(b.get("actions"))
allk = set(R.FEATURES) | R.BUILTINS | {"event." + p for p in R.EVENT_PATHS}
print("seeds 1..%d" % n)
print("keywords never used:", sorted(allk - used))
print("operators:", sorted(ops))
print("event types:", len(types), "of", len(R.TYPE_FIELDS))
print(cnt)
