"""Reference engine for Night Watch, written only from the official PDFs.

Engine(config).process(event, compiled=None) -> (status, body) for ONE valid, new event.
The caller decides delivery: it feeds events in seq order, skips lost/given-up ones,
and answers duplicates / validation / stale itself (see validate()/play.py).

`compiled` is the compiled ruleset (Rule Language 1.1 JSON) for a SESSION_START /
RULES_UPDATE event: {"version","default":{decision,reason},"rules":[{"id","priority",
"enabled","when","then":{decision,reason,freeze},"stop"}]}; None => 422 COMPILATION_FAILED.
"""
import re
import unicodedata
from datetime import datetime, timezone, timedelta

DHAKA = timezone(timedelta(hours=6))
MONEY_IN = ("SALARY_CREDIT", "REMITTANCE_IN")
MONEY_OUT = ("TRANSFER", "MFS_CASHOUT", "CARD_TXN", "BILL_PAY")
OUT4 = MONEY_OUT
STRICT = {"DECLINE": 3, "HOLD": 2, "APPROVE": 1}

ENV = ("session_id", "seq", "type", "ts", "received_at")
CUSTOMER_REQ = ("id", "segment", "age_band", "account_age_days", "last_active_days",
                "avg_monthly_out", "home_geo")
CP_REQ = ("account_id", "bank", "name", "first_seen")
BEN_REQ = ("account_id", "bank", "name")
MERCH_REQ = ("id", "category", "country")
TYPE_FIELDS = {
    "ANALYST_VERDICT": ("ref_seq", "verdict"),
    "BENEFICIARY_ADD": ("customer", "beneficiary"),
    "BILL_PAY": ("customer", "account_id", "amount", "biller_category"),
    "CARD_TXN": ("customer", "account_id", "amount", "card_id", "merchant", "entry_mode"),
    "DEVICE_CHANGE": ("customer", "old_device_id", "new_device_id"),
    "LOGIN": ("customer", "device_id", "geo", "success"),
    "MFS_CASHOUT": ("customer", "account_id", "amount", "agent_id", "geo"),
    "PASSWORD_RESET": ("customer", "device_id", "method"),
    "REMITTANCE_IN": ("customer", "account_id", "amount", "source_country"),
    "RULES_UPDATE": ("rules",),
    "SALARY_CREDIT": ("customer", "account_id", "amount", "source"),
    "SESSION_END": (),
    "SESSION_START": ("config",),
    "SIM_SWAP": ("customer",),
    "TRANSFER": ("customer", "account_id", "amount", "rail", "device_id", "geo", "counterparty"),
}
RAILS = ("NPSB", "BEFTN", "RTGS", "INTERNAL")
TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+06:00$")


def parse_ts(s):
    return int(datetime.fromisoformat(s).timestamp())


def dhaka(t):
    return datetime.fromtimestamp(t, DHAKA)


def is_num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def jeq(a, b):
    if is_num(a) and is_num(b):
        return a == b
    return type(a) is type(b) and a == b


def get_path(ev, path):
    cur = ev
    for p in path.split("."):
        if not isinstance(cur, dict) or p not in cur:
            return None
        cur = cur[p]
    return cur


# ---------------------------------------------------------------- keyword table
EVENT_PATHS = {
    "type", "amount", "account_id", "customer.id", "customer.segment", "customer.age_band",
    "customer.account_age_days", "customer.last_active_days", "customer.avg_monthly_out",
    "customer.home_geo", "geo", "device_id", "rail", "memo", "counterparty.account_id",
    "counterparty.bank", "counterparty.name", "counterparty.first_seen", "agent_id", "card_id",
    "merchant.id", "merchant.category", "merchant.country", "entry_mode", "biller_category",
    "source", "source_country", "success", "old_device_id", "new_device_id", "method",
    "beneficiary.account_id", "beneficiary.bank", "beneficiary.name", "ref_seq", "verdict"}
BUILTINS = {"account.balance", "txn.hour", "txn.geo_is_home", "txn.amount_pct_of_monthly_avg",
            "counterparty.is_new", "counterparty.first_seen_days",
            "counterparty.confirmed_fraud", "counterparty.mins_since_beneficiary_add"}

# name -> (kind, types, filter, key, window_minutes, include_current, attr)
# kind: count|distinct|sum|max|last|since
FEATURES = {}


def _f(name, kind, types, key, win=None, inc=False, attr=None, flt=None):
    FEATURES[name] = (kind, types, flt, key, win, inc, attr)


_f("f.agents_90m", "distinct", ("MFS_CASHOUT",), "account_id", 90, True, "agent_id")
_f("f.bills_20m", "count", ("BILL_PAY",), "account_id", 20)
for _w in (5, 10, 15, 30):
    _n = {5: "f.card_cnt_5m", 10: "f.card_count_10m", 15: "f.card_txn_15m", 30: "f.card_30m"}[_w]
    _f(_n, "count", ("CARD_TXN",), "card_id", _w)
_f("f.card_max_120m", "max", ("CARD_TXN",), "card_id", 120, True)
_f("f.card_max_30m", "max", ("CARD_TXN",), "card_id", 30)
_f("f.cash_count_60m", "count", ("MFS_CASHOUT",), "customer.id", 60)
_f("f.cash_max_45m", "max", ("MFS_CASHOUT",), "account_id", 45)
_f("f.cashouts_10m", "count", ("MFS_CASHOUT",), "account_id", 10)
_f("f.cp_senders_30m", "distinct", ("TRANSFER",), "counterparty.account_id", 30, True, "account_id")
_f("f.cust_amt_60m", "sum", ("TRANSFER", "LOGIN"), "customer.id", 60)
_f("f.dev_big_60m", "count", ("TRANSFER", "MFS_CASHOUT"), "device_id", 60, flt="big")
_f("f.dev_fail_30m", "count", ("LOGIN",), "device_id", 30, flt="fail")
_f("f.dev_people_60m", "distinct", ("LOGIN", "TRANSFER"), "device_id", 60, False, "customer.id")
_f("f.devices_60m", "distinct", ("LOGIN",), "customer.id", 60, False, "device_id")
_f("f.failed_25m", "count", ("LOGIN",), "customer.id", 25, flt="fail")
for _w in (20, 30, 45, 60):
    _f("f.failed_logins_%dm" % _w, "count", ("LOGIN",), "customer.id", _w, flt="fail")
_f("f.last_memo", "last", ("TRANSFER",), "account_id", attr="memo")
_f("f.last_out_memo", "last", ("TRANSFER", "MFS_CASHOUT"), "account_id", attr="memo")
_f("f.last_reset_method", "last", ("PASSWORD_RESET",), "customer.id", attr="method")
_f("f.mins_since_device_change", "since", ("DEVICE_CHANGE",), "customer.id")
_f("f.mins_since_fail", "since", ("LOGIN",), "customer.id", flt="fail")
_f("f.mins_since_login", "since", ("LOGIN",), "customer.id", flt="ok")
_f("f.mins_since_out", "since", OUT4, "account_id")
_f("f.mins_since_reset", "since", ("PASSWORD_RESET",), "customer.id")
_f("f.mins_since_sim_swap", "since", ("SIM_SWAP",), "customer.id")
_f("f.new_device", "last", ("DEVICE_CHANGE",), "customer.id", attr="new_device_id")
_f("f.out_cnt_60m", "count", OUT4, "account_id", 60)
for _w in (10, 15, 20, 25, 30):
    _f("f.out_count_%dm" % _w, "count", OUT4, "account_id", _w)
_f("f.out_new_sum_90m", "sum", ("TRANSFER",), "account_id", 90, flt="newpayee")
_f("f.out_sum_30m_inc", "sum", OUT4, "account_id", 30, True)
for _w in (15, 30, 60, 90):
    _f("f.out_sum_%dm" % _w, "sum", OUT4, "account_id", _w)
_f("f.payers_60m", "distinct", ("TRANSFER",), "counterparty.account_id", 60, False, "account_id")
_f("f.senders_15m", "distinct", ("TRANSFER",), "counterparty.account_id", 15, True, "account_id")
_f("f.senders_to_cp_60m", "distinct", ("TRANSFER",), "counterparty.account_id", 60, True, "account_id")
_f("f.small_card_10m", "count", ("CARD_TXN",), "card_id", 10, flt="small")
_f("f.tr_max_60m", "max", ("TRANSFER",), "account_id", 60)

# Rule Language 1.6 item 3: key must exist on the current event or the feature is missing.


def _passes(flt, e):
    if flt is None:
        return True
    if flt == "big":
        a = e.get("amount")
        return is_num(a) and a >= 10000
    if flt == "small":
        a = e.get("amount")
        return is_num(a) and a <= 100
    if flt == "fail":
        return e.get("success") is False
    if flt == "ok":
        return e.get("success") is True
    if flt == "newpayee":
        return get_path(e, "counterparty.first_seen") is None
    return True


def _hk(v):
    return (type(v).__name__ if not is_num(v) else "n", v)


class Engine:
    def __init__(self, config):
        self.cfg = config
        self.bal = {a["account_id"]: a["balance"] for a in config["accounts"]}
        self.frozen = set()
        self.hold_used = {}
        self.history = []          # [(t, event)] processed, in seq order
        self.stored = {}           # seq -> dict(decision, account, amount, internal_to, open, type, payee)
        self.fraud_payees = set()
        self.ben = []              # (t, customer_id, account_id)
        self.rules = None          # list of compiled rules sorted
        self.default = {"decision": "APPROVE", "reason": "NONE"}
        self.cap = config.get("hold_capacity_per_hour", 0)

    # ---------------------------------------------------------------- facts
    def feature(self, name, ev, t):
        kind, types, flt, key, win, inc, attr = FEATURES[name]
        kv = get_path(ev, key)
        if kv is None:
            return None
        cands = []
        for (pt, pe) in self.history:
            if pe["type"] not in types or not _passes(flt, pe):
                continue
            pv = get_path(pe, key)
            if pv is None or not jeq(pv, kv):
                continue
            if win is not None and not (t - win * 60 <= pt <= t):
                continue
            cands.append(pe)
        cur_q = inc and ev["type"] in types and _passes(flt, ev)
        if cur_q:
            cands.append(ev)
        if kind == "count":
            return len(cands)
        if kind == "distinct":
            return len({_hk(get_path(c, attr)) for c in cands if get_path(c, attr) is not None})
        if kind == "sum":
            return sum(c["amount"] for c in cands if is_num(c.get("amount")))
        if kind == "max":
            xs = [c["amount"] for c in cands if is_num(c.get("amount"))]
            return max(xs) if xs else None
        # last / since: latest earlier (never the current one)
        past = [c for c in cands if c is not ev]
        if not past:
            return None
        last = past[-1]
        if kind == "last":
            return get_path(last, attr)
        pt = parse_ts(last["ts"])
        return (t - pt) // 60

    def fact(self, name, ev, t):
        typ = ev["type"]
        if name in FEATURES:
            return self.feature(name, ev, t)
        if name.startswith("event."):
            p = name[6:]
            return get_path(ev, p) if p in EVENT_PATHS else None
        if name == "account.balance":
            return self.bal.get(ev.get("account_id")) if typ in MONEY_OUT else None
        if typ in MONEY_OUT:
            if name == "txn.hour":
                return dhaka(t).hour
            if name == "txn.geo_is_home":
                g = ev.get("geo")
                return None if g is None else g == ev["customer"]["home_geo"]
            if name == "txn.amount_pct_of_monthly_avg":
                return ev["amount"] * 100 // max(1, ev["customer"]["avg_monthly_out"])
        if typ == "TRANSFER":
            cp = ev["counterparty"]
            if name == "counterparty.is_new":
                return cp.get("first_seen") is None
            if name == "counterparty.first_seen_days":
                fs = cp.get("first_seen")
                if fs is None:
                    return None
                d = datetime.strptime(fs, "%Y-%m-%d").date()
                return (dhaka(t).date() - d).days
            if name == "counterparty.confirmed_fraud":
                return cp["account_id"] in self.fraud_payees
            if name == "counterparty.mins_since_beneficiary_add":
                best = None
                for (bt, cid, acc) in self.ben:
                    if cid == ev["customer"]["id"] and acc == cp["account_id"]:
                        best = bt
                return None if best is None else (t - best) // 60
        return None

    def all_facts(self, ev):
        """Every defined keyword computed for this event (used by the generator)."""
        t = parse_ts(ev["ts"])
        names = list(FEATURES) + sorted(BUILTINS) + ["event." + p for p in sorted(EVENT_PATHS)]
        return {n: self.fact(n, ev, t) for n in names}

    # ---------------------------------------------------------------- rules
    def leaf(self, c, ev, t):
        v = self.fact(c["fact"], ev, t)
        op, val = c["op"], c.get("value")
        if op == "is_missing":
            return v is None
        if v is None:
            return False
        if op in ("eq", "neq"):
            if not (is_num(v) and is_num(val)) and type(v) is not type(val):
                return False
            e = jeq(v, val)
            return e if op == "eq" else not e
        if op in ("gt", "gte", "lt", "lte"):
            if not (is_num(v) and is_num(val)):
                return False
            return {"gt": v > val, "gte": v >= val, "lt": v < val, "lte": v <= val}[op]
        if op in ("in", "not_in"):
            if not isinstance(val, list):
                return False
            hit = any(jeq(v, x) for x in val)
            return hit if op == "in" else not hit
        if op == "contains_any":
            if not isinstance(v, str) or not isinstance(val, list):
                return False
            hv = unicodedata.normalize("NFC", v).lower()
            for x in val:
                if isinstance(x, str) and unicodedata.normalize("NFC", x).lower() in hv:
                    return True
            return False
        return False

    def cond(self, c, ev, t):
        if "all" in c:
            return all(self.cond(x, ev, t) for x in c["all"])
        if "any" in c:
            return any(self.cond(x, ev, t) for x in c["any"])
        if "not" in c:
            return not self.cond(c["not"], ev, t)
        return self.leaf(c, ev, t)

    @staticmethod
    def cond_facts(c, out):
        if "all" in c:
            for x in c["all"]:
                Engine.cond_facts(x, out)
        elif "any" in c:
            for x in c["any"]:
                Engine.cond_facts(x, out)
        elif "not" in c:
            Engine.cond_facts(c["not"], out)
        else:
            out.append(c["fact"])

    def set_rules(self, rs):
        self.default = rs["default"]
        self.rules = sorted(rs["rules"], key=lambda r: (r["priority"], r["id"]))

    def run_rules(self, ev, t):
        matched, outs = [], []
        for r in self.rules or []:
            if not r.get("enabled", True):
                continue
            if self.cond(r["when"], ev, t):
                matched.append(r["id"])
                outs.append(r)
                if r["stop"]:
                    break
        names = []
        for r in self.rules or []:
            if r.get("enabled", True):
                self.cond_facts(r["when"], names)
        facts = {}
        for n in names:
            if n in FEATURES or n in BUILTINS or (n.startswith("event.") and n[6:] in EVENT_PATHS):
                if n.startswith("event."):
                    continue          # event.* fields are not echoed
                facts[n] = self.fact(n, ev, t)
        if not outs:
            return self.default["decision"], [self.default["reason"]], matched, False, facts
        dec = max((r["then"]["decision"] for r in outs), key=lambda d: STRICT[d])
        reasons = []
        for r in outs:
            x = r["then"]["reason"]
            if x not in reasons:
                reasons.append(x)
        nn = [x for x in reasons if x != "NONE"]
        reasons = nn if nn else ["NONE"]
        freeze = dec == "DECLINE" and any(
            r["then"]["decision"] == "DECLINE" and r["then"].get("freeze") for r in outs)
        return dec, reasons, matched, freeze, facts

    # ---------------------------------------------------------------- pipeline
    def process(self, ev, compiled=None):
        typ = ev["type"]
        t = parse_ts(ev["ts"])
        ack = {"decision": "ACK", "reason_codes": ["NONE"], "matched_rules": [], "actions": []}
        if typ in ("SESSION_START", "RULES_UPDATE"):
            if compiled is None:
                if typ == "SESSION_START":
                    self.set_rules({"default": ev["config"]["rules"]["default"], "rules": []})
                return 422, {"error": "COMPILATION_FAILED"}
            self.set_rules(compiled)
            return 200, ack
        if typ not in MONEY_IN and typ not in MONEY_OUT:
            if typ == "ANALYST_VERDICT":
                self.verdict(ev)
            elif typ == "BENEFICIARY_ADD":
                self.ben.append((t, ev["customer"]["id"], ev["beneficiary"]["account_id"]))
            self.history.append((t, ev))
            return 200, ack
        acct = ev["account_id"]
        amt = ev["amount"]
        if typ in MONEY_IN:
            self.bal[acct] += amt
            self.history.append((t, ev))
            body = {"decision": "APPROVE", "reason_codes": ["NONE"], "matched_rules": [],
                    "actions": [], "balance_after": self.bal[acct], "facts": {},
                    "explanation": "Money coming in is credited; no rules apply."}
            self.stored[ev["seq"]] = {"decision": "APPROVE", "open": False, "type": typ}
            return 200, body
        info = {"decision": None, "account": acct, "amount": amt, "open": False, "type": typ,
                "internal_to": None, "payee": None}
        if typ == "TRANSFER":
            info["payee"] = ev["counterparty"]["account_id"]
            if ev["rail"] == "INTERNAL":
                info["internal_to"] = info["payee"]

        def done(dec, reasons, matched, actions, facts, expl):
            info["decision"] = dec
            self.stored[ev["seq"]] = info
            self.history.append((t, ev))
            return 200, {"decision": dec, "reason_codes": reasons, "matched_rules": matched,
                         "actions": actions, "balance_after": self.bal[acct], "facts": facts,
                         "explanation": expl}

        if acct in self.frozen:
            return done("DECLINE", ["ACCOUNT_FROZEN"], [], [], {}, "Declined: the account is frozen.")
        if self.bal[acct] < amt:
            return done("DECLINE", ["INSUFFICIENT_FUNDS"], [], [], {},
                        "Declined: available balance is lower than the amount.")
        if self.rules is None:
            self.set_rules({"default": self.cfg["rules"]["default"], "rules": []})
        dec, reasons, matched, freeze, facts = self.run_rules(ev, t)
        if dec == "HOLD":
            hk = dhaka(t).strftime("%Y-%m-%d %H")
            if self.hold_used.get(hk, 0) >= self.cap:
                dec, reasons = "APPROVE", ["HOLD_CAPACITY_EXCEEDED"]
            else:
                self.hold_used[hk] = self.hold_used.get(hk, 0) + 1
        actions = []
        if freeze:
            actions = [{"type": "FREEZE", "account_id": acct}]
            self.frozen.add(acct)
        if dec == "APPROVE":
            self.bal[acct] -= amt
            if info["internal_to"] in self.bal:
                self.bal[info["internal_to"]] += amt
        elif dec == "HOLD":
            self.bal[acct] -= amt
            info["open"] = True
        expl = "%s by %s (%s); facts: %s." % (
            dec, ",".join(matched) or "default", ",".join(reasons),
            ", ".join("%s=%s" % (k, v) for k, v in facts.items()))
        return done(dec, reasons, matched, actions, facts, expl)

    def verdict(self, ev):
        s = self.stored.get(ev["ref_seq"])
        if s is None or ev["ref_seq"] >= ev["seq"]:
            return
        if ev["verdict"] == "FRAUD" and s["type"] == "TRANSFER" and s.get("payee"):
            self.fraud_payees.add(s["payee"])
        if s.get("decision") == "HOLD" and s["open"]:
            s["open"] = False
            if ev["verdict"] == "FRAUD":
                self.bal[s["account"]] += s["amount"]
            elif s["internal_to"] in self.bal:
                self.bal[s["internal_to"]] += s["amount"]


# ---------------------------------------------------------------- validation (8.4)
def validate(ev, known_accounts, session_known):
    """Return None or (400, error code). Only one problem per invalid event is expected."""
    if not isinstance(ev, dict):
        return 400, "MALFORMED_JSON"
    for k in ENV:
        if k not in ev or ev[k] is None:
            return 400, "MISSING_FIELD"
    typ = ev["type"]
    if not isinstance(typ, str) or typ not in TYPE_FIELDS:
        return 400, "UNKNOWN_TYPE"
    for k in TYPE_FIELDS[typ]:
        if k not in ev or ev[k] is None:
            return 400, "MISSING_FIELD"

    def sub(block, req):
        if not isinstance(block, dict):
            return "INVALID_FIELD"
        for k in req:
            if k not in block or (block[k] is None and k != "first_seen"):
                return "MISSING_FIELD"
        return None
    checks = []
    if "customer" in TYPE_FIELDS[typ]:
        checks.append(sub(ev["customer"], CUSTOMER_REQ))
    if typ == "TRANSFER":
        checks.append(sub(ev["counterparty"], CP_REQ))
    if typ == "BENEFICIARY_ADD":
        checks.append(sub(ev["beneficiary"], BEN_REQ))
    if typ == "CARD_TXN":
        checks.append(sub(ev["merchant"], MERCH_REQ))
    if typ == "SESSION_START":
        checks.append(sub(ev["config"], ("night_start", "night_end", "hold_capacity_per_hour",
                                         "gap_timeout_ms", "accounts", "rules")))
    for c in checks:
        if c == "MISSING_FIELD":
            return 400, c
    if "INVALID_FIELD" in checks:
        return 400, "INVALID_FIELD"
    for k in ("ts", "received_at"):
        if not isinstance(ev[k], str) or not TS_RE.match(ev[k]):
            return 400, "INVALID_FIELD"
        try:
            parse_ts(ev[k])
        except ValueError:
            return 400, "INVALID_FIELD"
    if not isinstance(ev["seq"], int) or isinstance(ev["seq"], bool) or ev["seq"] < 1:
        return 400, "INVALID_FIELD"
    if not isinstance(ev["session_id"], str):
        return 400, "INVALID_FIELD"
    if "amount" in TYPE_FIELDS[typ]:
        a = ev["amount"]
        if not isinstance(a, int) or isinstance(a, bool) or a <= 0:
            return 400, "INVALID_FIELD"
    if typ == "TRANSFER" and ev["rail"] not in RAILS:
        return 400, "INVALID_FIELD"
    if typ == "CARD_TXN" and ev["entry_mode"] not in ("ONLINE", "POS"):
        return 400, "INVALID_FIELD"
    if typ == "ANALYST_VERDICT":
        if ev["verdict"] not in ("FRAUD", "LEGIT") or not isinstance(ev["ref_seq"], int) \
                or isinstance(ev["ref_seq"], bool):
            return 400, "INVALID_FIELD"
    if typ == "LOGIN" and not isinstance(ev["success"], bool):
        return 400, "INVALID_FIELD"
    if typ != "SESSION_START" and not session_known:
        return 400, "UNKNOWN_SESSION"
    if "account_id" in TYPE_FIELDS[typ]:
        if ev["account_id"] not in known_accounts:
            return 400, "UNKNOWN_ACCOUNT"
        if typ == "TRANSFER" and ev["rail"] == "INTERNAL" \
                and ev["counterparty"]["account_id"] not in known_accounts:
            return 400, "UNKNOWN_ACCOUNT"
    return None


def run_night(config, events, compiled_by_seq, skip=()):
    """Process events (seq order) skipping `skip` seqs (lost ones). Returns {seq: (status, body)}."""
    eng = Engine(config)
    out = {}
    for ev in sorted(events, key=lambda e: e["seq"]):
        if ev["seq"] in skip:
            continue
        out[ev["seq"]] = eng.process(ev, compiled_by_seq.get(ev["seq"]))
    return out
