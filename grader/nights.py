"""Seeded generator of Night Watch nights: events, compiled rules, English texts (Rule Language 1.7).

gen_night(seed) -> Night with .config .events .compiled {seq: compiled ruleset} .rule_info {seq: [..]}
"""
import json
import random
from datetime import datetime, timedelta

from reference import (DHAKA, FEATURES, BUILTINS, EVENT_PATHS, OUT4, MONEY_OUT, Engine,
                       parse_ts, get_path)

REASONS = ["ACCOUNT_TAKEOVER", "MULE_ACTIVITY", "SOCIAL_ENGINEERING_SCAM", "CARD_TESTING",
           "DORMANT_REACTIVATION", "NONE"]
REASON_SAY = {"ACCOUNT_TAKEOVER": "an account takeover", "MULE_ACTIVITY": "mule activity",
              "SOCIAL_ENGINEERING_SCAM": "a social engineering scam", "CARD_TESTING": "card testing",
              "DORMANT_REACTIVATION": "a dormant reactivation", "NONE": "no fraud reason"}
SEGMENTS = ["STUDENT", "SALARIED", "BUSINESS", "ELDERLY", "EXPAT_FAMILY", "GENERAL"]
AGE_BANDS = ["18-25", "26-35", "36-45", "46-59", "60+"]
GEOS = ["Dhaka", "Rajshahi", "Chattogram", "Sylhet", "Khulna", "Barishal"]
MEMOS = ["invest bonus", "Cash", "CASH", "লোন", "ঈদ বোনাস", "Zakat", "bkash পাঠাও", "Pay NOW",
         "loan shark", "দোকান বাকি", "Rent Dec", "gift", "INVEST Bonus", "টাকা ফেরত", "urgent!!"]
MEMO_WORDS = ["invest", "cash", "লোন", "বোনাস", "zakat", "pay now", "rent", "urgent", "টাকা", ""]
METHODS = ["SMS_OTP", "CALL_CENTER", "EMAIL_LINK", "sms_otp"]
CATEGORIES = ["GROCERY", "ELECTRONICS", "GAMING", "TRAVEL", "FOOD"]
COUNTRIES = ["BD", "US", "SG", "NG", "IN"]
BILLERS = ["ELECTRICITY", "GAS", "WATER", "INTERNET"]
BANKS = ["Eastern Bank", "Delta Bank", "City Trust", "Padma Bank"]
FIRST_SEEN = [None, None, "2026-12-10", "2026-12-09", "2026-12-03", "2026-11-10", "2026-06-01"]
WINDOWS = [5, 10, 15, 20, 25, 30, 45, 60, 90, 120]


class Night:
    pass


# ============================================================== English
def pick(rng, xs):
    return xs[rng.randrange(len(xs))]


KEYP = {"account_id": ["the same account", "this account"],
        "customer.id": ["the same customer", "this customer"],
        "card_id": ["the same card", "this card"],
        "device_id": ["the same device", "this device"],
        "counterparty.account_id": ["the same payee account", "this payee account"]}
TYPE_SAY = {"TRANSFER": "transfers", "MFS_CASHOUT": "MFS cash-outs", "CARD_TXN": "card payments",
            "BILL_PAY": "bill payments", "LOGIN": "logins", "PASSWORD_RESET": "password resets",
            "SIM_SWAP": "SIM swaps", "DEVICE_CHANGE": "device changes"}
FLT_SAY = {"fail": " whose success equals false", "ok": " whose success equals true",
           "big": " whose amount is at least 10000", "small": " whose amount is at most 100",
           "newpayee": " whose payee's first-seen date is missing or null"}
ATTR_SAY = {"agent_id": "MFS agents", "account_id": "sending accounts", "customer.id": "customers",
            "device_id": "devices"}


def evs(types, flt):
    if tuple(types) == OUT4:
        s = "outgoing payments (transfers, MFS cash-outs, card payments or bill payments)"
    else:
        s = " or ".join(TYPE_SAY[t] for t in types)
    return s + FLT_SAY.get(flt, "")


def win_say(rng, w, inc):
    if inc:
        return pick(rng, [
            "in the %d minutes before this event (both ends of the window included, and this event also counts if it qualifies)" % w,
            "during the %d minutes up to this event (both ends of the window included, with this event counting too if it qualifies)" % w])
    return pick(rng, [
        "in the %d minutes before this event (both ends of the window included, this event does not count)" % w,
        "during the %d minutes before this one (both ends of the window included, not counting this event)" % w])


MANUAL = {
    "f.last_memo": ["the memo of the latest earlier transfer of this account (missing if there is none or if that transfer has no memo)",
                    "what the customer wrote as the memo on the most recent earlier transfer from the same account, missing if there is no such transfer or it has no memo"],
    "f.last_out_memo": ["the memo of the latest earlier transfer or MFS cash-out of this account (missing if there is none or if that event has no memo)",
                        "the memo written on the most recent earlier transfer or MFS cash-out from the same account, missing if there is none or it has no memo"],
    "f.last_reset_method": ["the method of the latest earlier password reset of this customer (missing if there is none or it has no method)",
                            "how the same customer's most recent earlier password reset was done, missing if there is none or it has no method"],
    "f.new_device": ["the new device of the latest earlier device change of this customer (missing if there is none or it has no new device)",
                     "the device the same customer moved to in the most recent earlier device change, missing if there is none or it names no new device"],
    "account.balance": ["what the customer could still spend from this account just before this event",
                        "the available balance of the account just before this event"],
    "txn.hour": ["the hour a clock in Dhaka showed when the event happened", "the hour of the day in Dhaka when this event happened (0 to 23)"],
    "txn.geo_is_home": ["whether the place where this event was made is exactly the customer's usual city or district",
                        "whether the event's place exactly matches the customer's home place"],
    "txn.amount_pct_of_monthly_avg": ["the amount as a whole-number percentage of the customer's average monthly outgoing amount, rounded down, with that average counted as at least 1",
                                      "how large the amount is as a percentage of the customer's average monthly outgoing amount (rounded down, average taken as at least 1)"],
    "counterparty.is_new": ["whether this is a transfer to a payee this customer has never paid before",
                            "whether the payee is one the customer has never paid before (a transfer)"],
    "counterparty.first_seen_days": ["how many days ago, counted on a calendar in Dhaka, the customer first paid this payee",
                                     "the number of calendar days in Dhaka since the customer first paid this payee"],
    "counterparty.confirmed_fraud": ["whether the bank's analysts have confirmed this payee as a fraudster",
                                     "whether this payee has been confirmed as a fraudster by the analysts"],
    "counterparty.mins_since_beneficiary_add": ["the full minutes that had passed, when this event happened, since this customer last added this payee as a beneficiary",
                                                "how many whole minutes before this event the customer last saved this payee as a beneficiary"],
    "f.mins_since_device_change": ["the whole minutes, rounded down, from the latest earlier device change of this customer to this event (missing if there is none)",
                                   "how many whole minutes ago the same customer's latest earlier device change was (rounded down, missing if none)"],
    "f.mins_since_reset": ["the whole minutes, rounded down, from the latest earlier password reset of this customer to this event (missing if there is none)",
                           "how many whole minutes ago the same customer's latest earlier password reset was (rounded down, missing if none)"],
    "f.mins_since_sim_swap": ["the whole minutes, rounded down, from the latest earlier SIM swap of this customer to this event (missing if there is none)",
                              "how many whole minutes ago the same customer's SIM card was last swapped (rounded down, missing if none)"],
    "f.mins_since_fail": ["the whole minutes, rounded down, from the latest earlier login of this customer whose success equals false to this event (missing if there is none)",
                          "how many whole minutes ago the same customer's latest earlier failed login was (rounded down, missing if none)"],
    "f.mins_since_login": ["the whole minutes, rounded down, from the latest earlier login of this customer whose success equals true to this event (missing if there is none)",
                           "how many whole minutes ago the same customer's latest earlier successful login was (rounded down, missing if none)"],
    "f.mins_since_out": ["the whole minutes, rounded down, from the latest earlier outgoing payment (transfer, MFS cash-out, card payment or bill payment) of this account to this event (missing if there is none)",
                         "how many whole minutes ago this account last made an outgoing payment (a transfer, MFS cash-out, card payment or bill payment), rounded down, missing if none"],
    # undefined on purpose (the keyword table has no such thing)
    "f.risk_score": ["the customer's risk score", "the risk score of this account"],
    "f.failed_logins_15m": ["the number of earlier failed logins of this customer in the 15 minutes before this event",
                            "how many logins this customer failed in the 15 minutes before this one"],
    "f.out_count_5m": ["the number of earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of this account in the 5 minutes before this event",
                       "how many outgoing payments (a transfer, MFS cash-out, card payment or bill payment) this account made in the 5 minutes before this one"],
    "f.out_sum_45m": ["the sum of the amounts of earlier outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of this account in the 45 minutes before this event",
                      "the total amount this account sent out (transfers, MFS cash-outs, card payments or bill payments) in the 45 minutes before this one"],
    "customer.risk_score": ["the risk grade the bank gave the customer", "the customer's credit risk grade"],
}
UNDEFINED = ["f.risk_score", "f.failed_logins_15m", "f.out_count_5m", "f.out_sum_45m", "customer.risk_score"]

EVN = {
    "amount": ["the amount in Taka", "how much money this payment moves, in whole Taka"],
    "account_id": ["the customer's own account", "the account at the bank this event belongs to"],
    "customer.id": ["the customer's identifier", "the id of the customer"],
    "customer.segment": ["the customer's segment", "which segment the customer belongs to"],
    "customer.age_band": ["the customer's age band", "the age band of the customer"],
    "customer.account_age_days": ["the days since the customer's account was opened", "how many days old the customer's account is"],
    "customer.last_active_days": ["the days since the customer was last active before tonight", "how many days ago the customer was last active before tonight"],
    "customer.avg_monthly_out": ["the customer's average monthly outgoing amount in Taka", "how much the customer sends out in an average month, in Taka"],
    "customer.home_geo": ["the customer's usual city or district", "the home city or district of the customer"],
    "geo": ["the place where this event was made", "the city or district of this event"],
    "device_id": ["the device used", "which device was used for this event"],
    "rail": ["the rail the transfer was sent by", "the transfer rail"],
    "memo": ["the free text the customer wrote on this transfer or cash-out", "the customer's memo text"],
    "counterparty.account_id": ["the payee's account", "the account of the payee"],
    "counterparty.bank": ["the payee's bank", "the bank of the payee"],
    "counterparty.name": ["the payee's name", "the name of the payee"],
    "counterparty.first_seen": ["the date this customer first paid this payee", "the first-seen date of this payee for the customer"],
    "agent_id": ["the MFS agent who paid the cash out", "which MFS agent handed over the cash"],
    "card_id": ["the card used", "which card paid"],
    "merchant.id": ["the merchant", "the id of the merchant"],
    "merchant.category": ["what the merchant sells", "the merchant's category"],
    "merchant.country": ["the merchant's country", "the country of the merchant"],
    "entry_mode": ["how the card was used", "the way the card was presented"],
    "biller_category": ["what kind of bill this is", "the category of the bill"],
    "source": ["who paid the salary", "the payer of the salary"],
    "source_country": ["where the remittance came from", "the country the remittance was sent from"],
    "success": ["whether the login worked", "whether the login succeeded"],
    "old_device_id": ["the device before the change", "the previous device of the customer"],
    "new_device_id": ["the device after the change", "the device the customer moved to"],
    "method": ["how the password was reset", "the method of the password reset"],
    "beneficiary.account_id": ["the account saved as a payee", "the account of the saved payee"],
    "beneficiary.bank": ["the saved payee's bank", "the bank of the saved payee"],
    "beneficiary.name": ["the saved payee's name", "the name of the saved payee"],
    "ref_seq": ["the position of the earlier event the verdict is about", "which earlier event the verdict refers to, by number"],
    "verdict": ["the analysts' verdict", "what the analysts decided"],
    "type": ["the kind of this event", "this event's kind"],
}
ENUM_SAY = {
    "customer.segment": {"STUDENT": "student", "SALARIED": "salaried", "BUSINESS": "business",
                         "ELDERLY": "elderly", "EXPAT_FAMILY": "expat family", "GENERAL": "general"},
    "customer.age_band": {"18-25": "aged 18 to 25", "26-35": "aged 26 to 35", "36-45": "aged 36 to 45",
                          "46-59": "aged 46 to 59", "60+": "aged 60 or more"},
    "rail": {"NPSB": "NPSB", "BEFTN": "BEFTN", "RTGS": "RTGS", "INTERNAL": "INTERNAL (inside the bank)"},
    "entry_mode": {"ONLINE": "online", "POS": "at a point of sale"},
    "verdict": {"FRAUD": "fraud", "LEGIT": "legit"},
    "type": {"TRANSFER": "a transfer", "MFS_CASHOUT": "an MFS cash-out", "CARD_TXN": "a card payment",
             "BILL_PAY": "a bill payment", "LOGIN": "a login", "SIM_SWAP": "a SIM swap"},
}
INT_EVENT = {"amount", "customer.account_age_days", "customer.last_active_days",
             "customer.avg_monthly_out", "ref_seq"}


def fact_kind(name):
    if name in ("f.last_memo", "f.last_out_memo", "f.last_reset_method", "f.new_device"):
        return "str"
    if name in ("txn.geo_is_home", "counterparty.is_new", "counterparty.confirmed_fraud"):
        return "bool"
    if name.startswith("event."):
        p = name[6:]
        if p in ENUM_SAY:
            return "enum"
        if p in INT_EVENT:
            return "int"
        if p == "success":
            return "bool"
        return "str"
    if name in ("customer.risk_score",):
        return "int"
    return "int"


def noun(name, rng):
    if name in MANUAL:
        return pick(rng, MANUAL[name])
    if name.startswith("event."):
        return pick(rng, EVN[name[6:]])
    kind, types, flt, key, win, inc, attr = FEATURES[name]
    K = KEYP[key]
    E = evs(types, flt)
    if kind == "count":
        return pick(rng, ["the number of earlier %s of %s %s" % (E, K[0], win_say(rng, win, inc)),
                          "how many %s %s had %s" % (E, K[1], win_say(rng, win, inc))])
    if kind == "distinct":
        return pick(rng, ["the number of different %s among the earlier %s of %s %s" % (ATTR_SAY[attr], E, K[0], win_say(rng, win, inc)),
                          "the count of distinct %s in the earlier %s of %s %s" % (ATTR_SAY[attr], E, K[1], win_say(rng, win, inc))])
    if kind == "sum":
        return pick(rng, ["the sum of the amounts of the earlier %s of %s %s (events without an amount are skipped)" % (E, K[0], win_say(rng, win, inc)),
                          "the total amount of the earlier %s of %s %s (skipping events without an amount)" % (E, K[1], win_say(rng, win, inc))])
    if kind == "max":
        return pick(rng, ["the largest amount among the earlier %s of %s %s (missing if there is none)" % (E, K[0], win_say(rng, win, inc)),
                          "the biggest single amount in the earlier %s of %s %s (missing if none qualifies)" % (E, K[1], win_say(rng, win, inc))])
    raise KeyError(name)


def qs(s):
    return '"%s"' % s


def val_say(v, kind, fact):
    """Say one value; name the type when it differs from what the fact holds."""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v) if kind in ("int",) else "the number %d" % v
    if isinstance(v, str):
        if kind == "enum":
            return ENUM_SAY[fact[6:]].get(v) or ("the string " + qs(v))
        return qs(v) if kind == "str" else "the string " + qs(v)
    return json.dumps(v)


def say_leaf(c, rng):
    f, op, v = c["fact"], c["op"], c.get("value")
    n = noun(f, rng)
    kind = fact_kind(f)
    if op == "is_missing":
        return "%s is missing or null" % n
    if op in ("gte", "lte", "gt", "lt"):
        x = str(v)
        return pick(rng, {"gte": ["%s is at least %s", "%s is %s or more"],
                          "lte": ["%s is %s or less", "%s is no more than %s"],
                          "gt": ["%s is more than %s", "%s is more than %s"],
                          "lt": ["%s is less than %s", "%s is less than %s"]}[op]) % (n, x)
    if op in ("eq", "neq"):
        x = val_say(v, kind, f)
        if op == "eq":
            return pick(rng, ["%s is equal to %s", "%s equals %s"]) % (n, x)
        return pick(rng, ["%s is not equal to %s", "%s is something other than %s"]) % (n, x)
    if op in ("in", "not_in", "contains_any"):
        if not v:
            return {"in": "%s is one of an empty list of values, which is never true",
                    "not_in": "%s is none of an empty list of values, which is always true",
                    "contains_any": "%s contains any of an empty list of values, which is never true"}[op] % n
        xs = ", ".join(val_say(x, kind, f) for x in v)
        return {"in": "%s is one of these: %s", "not_in": "%s is none of these: %s",
                "contains_any": "%s contains any of these, ignoring case: %s"}[op] % (n, xs)
    raise ValueError(op)


def say_cond(c, rng):
    if "all" in c or "any" in c:
        key = "all" if "all" in c else "any"
        ch = c[key]
        parts = [say_cond(x, rng) if not ("all" in x or "any" in x or "not" in x)
                 else "(" + say_cond(x, rng) + ")" for x in ch]
        if not ch:
            return ("all of an empty list of conditions are met, which is always true" if key == "all"
                    else "any one of an empty list of conditions is met, which is never true")
        if len(ch) == 1:
            return ("all of these: " if key == "all" else "any one of these: ") + parts[0]
        if len(ch) == 2:
            return ("both %s and %s" if key == "all" else "either %s or %s") % tuple(parts)
        if rng.random() < 0.5:
            nm = {3: "three", 4: "four", 5: "five"}.get(len(ch), str(len(ch)))
            lead = "%s things: " % nm if key == "all" else "any one of %s things: " % nm
            return "(" + lead + "; ".join("(%d) %s" % (i + 1, p) for i, p in enumerate(parts)) + ")"
        lead = "all of these: " if key == "all" else "any one of these: "
        return lead + "; ".join("(%d) %s" % (i + 1, p) for i, p in enumerate(parts))
    if "not" in c:
        ch = c["not"]
        inner = say_cond(ch, rng)
        if "all" in ch or "any" in ch or "not" in ch:
            inner = "(" + inner + ")"
        return "it is not the case that " + inner
    return say_leaf(c, rng)


def say_rule(r, rng):
    cond = say_cond(r["when"], rng)
    th = r["then"]
    dec = {"APPROVE": "approve it", "HOLD": pick(rng, ["hold it for the analysts", "hold it (for the analysts)"]),
           "DECLINE": "decline it"}[th["decision"]]
    reason = " with no fraud reason" if th["reason"] == "NONE" else " as " + REASON_SAY[th["reason"]]
    frz = " and freeze the account" if th.get("freeze") else ""
    stop = "don't check any further rules" if r["stop"] else "keep checking the rest"
    v = rng.randrange(4)
    if v == 0:
        return "If %s, then %s%s%s, and %s." % (cond, dec, reason, frz, stop)
    if v == 1:
        return "%s%s%s when %s. Once that matches, %s." % (dec.capitalize(), reason, frz, cond, stop) \
            if r["stop"] else "%s%s%s when %s, and %s." % (dec.capitalize(), reason, frz, cond, stop)
    if v == 2:
        return "When %s, %s%s%s, and %s." % (cond, dec, reason, frz, stop)
    return "%s%s%s if %s; %s." % (dec.capitalize(), reason, frz, cond, stop)


# ============================================================== events
def fmt(t):
    return datetime.fromtimestamp(t, DHAKA).strftime("%Y-%m-%dT%H:%M:%S+06:00")


def gen_events(rng, n, accounts, customers, cap, upd_seq):
    t0 = parse_ts("2026-12-10T21:30:00+06:00") + rng.randrange(0, 5400)
    end_t = None
    devs = {c["id"]: ["D-%s%d" % (c["id"][-2:], i) for i in range(2)] for c in customers}
    cards = {c["id"]: ["K-%s%d" % (c["id"][-3:], i) for i in range(2)] for c in customers}
    payees = [("X-%d" % (700 + i), pick(rng, BANKS), "Payee %d" % i) for i in range(4)]
    seen = {}
    ev = []
    clock = t0 + 60
    recent = []   # (ts, customer idx)
    acct_of = {c["id"]: c["acct"] for c in customers}
    beneficiaries = []
    state = {"ben": beneficiaries}

    def nxt():
        nonlocal clock
        r = rng.random()
        if recent and r < 0.35:
            (pt, _) = pick(rng, recent[-12:])
            w = pick(rng, WINDOWS)
            d = pick(rng, [0, 0, 0, 1, -1, 60, -60])
            target = pt + w * 60 + d
            if target > clock:
                clock = target
                return clock
        clock += pick(rng, [5, 20, 45, 60, 90, 120, 180, 300, 420, 600, 61, 599])
        return clock

    types = (["TRANSFER"] * 8 + ["MFS_CASHOUT"] * 3 + ["CARD_TXN"] * 6 + ["BILL_PAY"] * 2 + ["LOGIN"] * 5 +
             ["DEVICE_CHANGE", "SIM_SWAP", "SIM_SWAP", "PASSWORD_RESET", "BENEFICIARY_ADD", "BENEFICIARY_ADD",
              "SALARY_CREDIT", "REMITTANCE_IN", "ANALYST_VERDICT", "ANALYST_VERDICT"])
    forced = ["TRANSFER", "MFS_CASHOUT", "CARD_TXN", "BILL_PAY", "LOGIN", "DEVICE_CHANGE", "SIM_SWAP",
              "PASSWORD_RESET", "BENEFICIARY_ADD", "SALARY_CREDIT", "REMITTANCE_IN", "ANALYST_VERDICT"]
    rng.shuffle(forced)
    mid = list(range(2, n))
    for seq in range(1, n + 1):
        if seq == 1:
            ev.append({"session_id": None, "seq": 1, "received_at": fmt(t0), "ts": fmt(t0),
                       "type": "SESSION_START", "config": None})
            continue
        t = nxt()
        base = {"session_id": None, "seq": seq, "ts": fmt(t), "received_at": fmt(t + rng.randrange(0, 15))}
        if seq == n:
            ev.append(dict(base, type="SESSION_END"))
            break
        if seq == upd_seq:
            ev.append(dict(base, type="RULES_UPDATE", rules=None))
            continue
        typ = forced.pop() if (forced and seq > 2 and rng.random() < 0.5) else pick(rng, types)
        # prefer repeating a recent customer to build histories
        c = pick(rng, customers[:2]) if rng.random() < 0.55 else pick(rng, customers)
        cust = {k: c[k] for k in ("id", "segment", "age_band", "account_age_days", "last_active_days",
                                  "avg_monthly_out", "home_geo")}
        e = dict(base, type=typ, customer=cust)
        acct = c["acct"]
        geo = c["home_geo"] if rng.random() < 0.6 else pick(rng, GEOS)
        dev = devs[c["id"]][0] if rng.random() < 0.7 else pick(rng, devs[c["id"]] + ["D-new%d" % rng.randrange(3)])
        amt = pick(rng, [rng.randrange(100, 3000), rng.randrange(1000, 20000), rng.randrange(5000, 60000),
                         50000, 49999, 50001, 10000, 9999, 100, 101, 99, rng.randrange(20, 100),
                         max(1, c["avg_monthly_out"] * 2), max(1, c["avg_monthly_out"]), rng.randrange(80000, 250000)])
        if typ == "TRANSFER":
            if rng.random() < 0.3 and len(customers) > 1:
                other = pick(rng, [x for x in customers if x is not c])
                cp = {"account_id": other["acct"], "bank": "Byte City Bank", "name": other["id"], "first_seen": pick(rng, FIRST_SEEN)}
                rail = "INTERNAL"
            else:
                p = pick(rng, payees)
                fs = seen.setdefault((c["id"], p[0]), pick(rng, FIRST_SEEN))
                cp = {"account_id": p[0], "bank": p[1], "name": p[2], "first_seen": fs}
                rail = pick(rng, ["NPSB", "BEFTN", "RTGS"])
            if beneficiaries and rng.random() < 0.5:
                b = pick(rng, beneficiaries)
                if b[0] == c["id"] and not b[1].startswith("A-"):
                    cp = {"account_id": b[1], "bank": b[2], "name": b[3], "first_seen": None}
                    rail = "NPSB"
            e.update(account_id=acct, amount=amt, rail=rail, device_id=dev, geo=geo, counterparty=cp)
            m = rng.random()
            if m < 0.5:
                e["memo"] = pick(rng, MEMOS)
            elif m < 0.65:
                e["memo"] = None
        elif typ == "MFS_CASHOUT":
            e.update(account_id=acct, amount=amt, agent_id=pick(rng, ["AG-1", "AG-2", "AG-3", "AG-7"]), geo=geo)
            if rng.random() < 0.5:
                e["memo"] = pick(rng, MEMOS)
        elif typ == "CARD_TXN":
            e.update(account_id=acct, amount=amt if rng.random() < 0.5 else rng.randrange(20, 160),
                     card_id=pick(rng, cards[c["id"]]),
                     merchant={"id": "M-%d" % rng.randrange(1, 4), "category": pick(rng, CATEGORIES), "country": pick(rng, COUNTRIES)},
                     entry_mode=pick(rng, ["ONLINE", "POS"]))
        elif typ == "BILL_PAY":
            e.update(account_id=acct, amount=amt, biller_category=pick(rng, BILLERS))
        elif typ == "LOGIN":
            e.update(device_id=dev, geo=geo, success=rng.random() < 0.4)
        elif typ == "DEVICE_CHANGE":
            e.update(old_device_id=devs[c["id"]][0], new_device_id=dev)
        elif typ == "PASSWORD_RESET":
            e.update(device_id=dev, method=pick(rng, METHODS))
        elif typ == "BENEFICIARY_ADD":
            p = pick(rng, payees)
            e["beneficiary"] = {"account_id": p[0], "bank": p[1], "name": p[2]}
            beneficiaries.append((c["id"], p[0], p[1], p[2]))
        elif typ == "SALARY_CREDIT":
            e.update(account_id=acct, amount=rng.randrange(5000, 90000), source=pick(rng, ["ACME Ltd", "Govt", "বেক্সিমকো"]))
        elif typ == "REMITTANCE_IN":
            e.update(account_id=acct, amount=rng.randrange(5000, 90000), source_country=pick(rng, ["SA", "AE", "MY", "US"]))
        elif typ == "ANALYST_VERDICT":
            e.update(ref_seq=max(1, seq - rng.randrange(1, 8)), verdict=pick(rng, ["FRAUD", "LEGIT"]))
            e.pop("customer")
        elif typ == "SIM_SWAP":
            pass
        recent.append((t, c["id"]))
        ev.append(e)
    return ev


# ============================================================== rules
class _Eval(Engine):
    def __init__(self):
        self.F = {}

    def fact(self, name, ev, t):
        return self.F.get(name)


EVAL = _Eval()


def leaf_true(F, leaf):
    EVAL.F = F
    return EVAL.leaf(leaf, None, 0)


def mk_leaf(rng, name, v):
    kind = fact_kind(name)
    mis = rng.random() < 0.06
    if v is None and rng.random() < 0.5 or (v is None and kind == "int" and mis):
        return {"fact": name, "op": "is_missing"}
    ops = {"int": ["gte", "gte", "lte", "lte", "gt", "lt", "eq", "neq", "in", "not_in"],
           "str": ["eq", "neq", "in", "not_in", "contains_any", "contains_any"],
           "enum": ["eq", "neq", "in", "not_in"],
           "bool": ["eq", "eq", "neq", "in", "not_in"]}[kind]
    op = pick(rng, ops)
    if rng.random() < 0.04:
        op = "is_missing"
        return {"fact": name, "op": op}
    d = pick(rng, [0, 0, 0, 0, 1, -1, 5, -5, 50])
    if kind == "int":
        w = v if isinstance(v, int) and not isinstance(v, bool) else rng.randint(0, 100)
        if rng.random() < 0.03:
            return {"fact": name, "op": pick(rng, ["gte", "lte"]), "value": pick(rng, [5000000000, 2 ** 40, -3])}
        if op in ("gte", "lte", "eq", "neq"):
            val = w + d
            if rng.random() < 0.05:
                return {"fact": name, "op": pick(rng, ["eq", "neq"]), "value": pick(rng, [1, True, str(w), "7000"])}
            return {"fact": name, "op": op, "value": val}
        if op == "gt":
            return {"fact": name, "op": op, "value": w - 1 + d}
        if op == "lt":
            return {"fact": name, "op": op, "value": w + 1 + d}
        xs = [w + d] + [rng.randint(0, 100000) for _ in range(rng.randrange(0, 3))]
        if rng.random() < 0.15:
            xs.append(pick(rng, ["5", True]))
        if rng.random() < 0.05:
            xs = []
        rng.shuffle(xs)
        return {"fact": name, "op": op, "value": xs}
    if kind == "bool":
        w = v if isinstance(v, bool) else True
        if op in ("eq", "neq"):
            val = w if rng.random() < 0.8 else (pick(rng, [1, 0, "true"]))
            return {"fact": name, "op": op, "value": val}
        return {"fact": name, "op": op, "value": [w] if rng.random() < 0.8 else [w, 1]}
    if kind == "enum":
        allv = list(ENUM_SAY[name[6:]])
        w = v if isinstance(v, str) else pick(rng, allv)
        if op in ("eq", "neq"):
            return {"fact": name, "op": op, "value": w if rng.random() < 0.7 else pick(rng, allv)}
        xs = [w] + [pick(rng, allv) for _ in range(rng.randrange(0, 2))]
        return {"fact": name, "op": op, "value": list(dict.fromkeys(xs))}
    # str
    w = v if isinstance(v, str) else pick(rng, MEMO_WORDS[:-1] + ["Dhaka"])
    if op in ("eq", "neq"):
        return {"fact": name, "op": op, "value": w if rng.random() < 0.8 else w.upper()}
    if op in ("in", "not_in"):
        xs = [w] + [pick(rng, GEOS + MEMOS) for _ in range(rng.randrange(0, 3))]
        if rng.random() < 0.05:
            xs = []
        return {"fact": name, "op": op, "value": xs}
    if not w:
        return {"fact": name, "op": "contains_any", "value": [""]}
    a = rng.randrange(0, len(w))
    b = rng.randrange(a + 1, len(w) + 1)
    sub = w[a:b]
    sub = pick(rng, [sub, sub.upper(), sub.lower(), sub.title()])
    xs = [sub] + ([pick(rng, MEMO_WORDS)] if rng.random() < 0.3 else [])
    if rng.random() < 0.05:
        xs = []
    return {"fact": name, "op": "contains_any", "value": xs}


FACT_POOL = None


def fact_pool():
    global FACT_POOL
    if FACT_POOL is None:
        feats = sorted(FEATURES)
        blt = sorted(BUILTINS)
        evp = ["event." + p for p in sorted(EVENT_PATHS) if p != "type"] + ["event.type"] * 2
        FACT_POOL = (feats, blt, evp)
    return FACT_POOL


def build_leaf(rng, F, want):
    feats, blt, evp = fact_pool()
    best = None
    for _ in range(40):
        r = rng.random()
        if r < 0.05:
            name = pick(rng, UNDEFINED)
        elif r < 0.55:
            name = pick(rng, feats)
        elif r < 0.78:
            name = pick(rng, blt)
        else:
            name = pick(rng, evp)
        leaf = mk_leaf(rng, name, F.get(name))
        if "value" in leaf and leaf["op"] in ("gte", "lte", "gt", "lt") and not isinstance(leaf["value"], int):
            continue
        if leaf_true(F, leaf) == want:
            return leaf
        best = best or leaf
    return best


def build_tree(rng, F, want, depth):
    if depth <= 0 or rng.random() < 0.45:
        return build_leaf(rng, F, want)
    kind = pick(rng, ["all", "all", "any", "not"])
    if kind == "not":
        return {"not": build_tree(rng, F, not want, depth - 1)}
    k = pick(rng, [2, 2, 2, 3, 4])
    if kind == "all":
        if want:
            ch = [build_tree(rng, F, True, depth - 1) for _ in range(k)]
        else:
            ch = [build_tree(rng, F, rng.random() < 0.5, depth - 1) for _ in range(k)]
            ch[rng.randrange(k)] = build_tree(rng, F, False, depth - 1)
        return {"all": ch}
    if want:
        ch = [build_tree(rng, F, rng.random() < 0.5, depth - 1) for _ in range(k)]
        ch[rng.randrange(k)] = build_tree(rng, F, True, depth - 1)
    else:
        ch = [build_tree(rng, F, False, depth - 1) for _ in range(k)]
    return {"any": ch}


def build_rule(rng, rid, prio, targets, probe, broad_amount=None):
    seq = pick(rng, targets)
    F = probe[seq]
    cond = build_tree(rng, F, True, pick(rng, [1, 2, 2, 3, 4]))
    dec = pick(rng, ["DECLINE", "DECLINE", "HOLD", "HOLD", "APPROVE"])
    reason = "NONE" if dec == "APPROVE" and rng.random() < 0.7 else pick(rng, REASONS[:-1] + ["NONE"] * 1)
    then = {"decision": dec, "reason": reason, "freeze": dec == "DECLINE" and rng.random() < 0.4}
    r = {"id": rid, "priority": prio, "enabled": rng.random() < 0.85, "when": cond, "then": then,
         "stop": rng.random() < 0.35}
    if broad_amount is not None:
        r["when"] = {"fact": "event.amount", "op": "gte", "value": broad_amount}
        r["then"] = {"decision": "HOLD", "reason": pick(rng, REASONS[:-1]), "freeze": False}
        r["enabled"] = True
        r["stop"] = False
    return r


def ruleset_json(version, default, rules, rng):
    out = {"version": version, "default": default, "rules": []}
    info = []
    for r in rules:
        text = say_rule(r, rng)
        out["rules"].append({"id": r["id"], "priority": r["priority"], "enabled": r["enabled"], "text": text})
        info.append({"id": r["id"], "text": text, "meaning": json.dumps(
            {"when": r["when"], "then": r["then"], "stop": r["stop"]}, ensure_ascii=False)})
    comp = {"version": version, "default": default, "rules": rules}
    return out, comp, info


def gen_night(seed):
    rng = random.Random(seed)
    n = rng.randint(25, 60)
    ncust = rng.randint(3, 5)
    base = pick(rng, [100, 200, 300])      # overlapping ids between nights on purpose
    customers = []
    for i in range(ncust):
        cid = base + 10 + i
        customers.append({"id": "C-%d" % cid, "acct": "A-%d" % cid, "segment": pick(rng, SEGMENTS),
                          "age_band": pick(rng, AGE_BANDS), "account_age_days": pick(rng, [20, 400, 1460, 3000]),
                          "last_active_days": pick(rng, [0, 1, 5, 200]),
                          "avg_monthly_out": pick(rng, [0, 5000, 30000, 120000]),
                          "home_geo": pick(rng, GEOS)})
    accounts = [{"account_id": c["acct"], "customer_id": c["id"],
                 "balance": pick(rng, [3000, 40000, 80000, 150000, 300000])} for c in customers]
    cap = rng.randint(1, 3)
    upd = rng.randint(n // 3, (2 * n) // 3)
    events = gen_events(rng, n, accounts, customers, cap, upd)
    bursts = make_burst(rng, events, customers, accounts, upd, n)
    nt = Night()
    nt.bursts = bursts
    nt.seed = seed
    nt.id = "N%d" % seed
    sid = "S-%d-%d" % (seed, rng.randrange(100, 999))
    t0 = parse_ts(events[0]["ts"])
    nt.config = {"night_start": fmt(t0), "night_end": fmt(t0 + 6 * 3600), "hold_capacity_per_hour": cap,
                 "gap_timeout_ms": 1500, "accounts": accounts, "rules": None}
    for e in events:
        e["session_id"] = sid
    nt.session_id = sid
    nt.events = events
    # probe facts per money-out event (no rules)
    eng = Engine(nt.config)
    eng.set_rules({"default": {"decision": "APPROVE", "reason": "NONE"}, "rules": []})
    probe = {}
    for e in events:
        if e["type"] in MONEY_OUT:
            probe[e["seq"]] = eng.all_facts(e)
        eng.process(e, None) if e["type"] not in ("SESSION_START", "RULES_UPDATE") else None
    mo = sorted(probe)
    first = [s for s in mo if s < upd] or mo
    second = [s for s in mo if s > upd] or mo
    amts = sorted(probe[s]["event.amount"] for s in mo)
    # ruleset 1 and 2, retried until most enabled rules match somewhere
    best = None
    for attempt in range(8):
        r1 = [build_rule(rng, "R-%s-%02d" % (pick(rng, ["ATO", "MULE", "CARD", "DORM", "SOC"]), i + 1),
                         rng.randrange(1, 60), first, probe) for i in range(rng.randint(3, 6))]
        ids = set()
        for r in r1:
            if r["id"] in ids:
                r["id"] += "x"
            ids.add(r["id"])
        if rng.random() < 0.5 and amts:
            b = build_rule(rng, "R-BROAD-01", rng.randrange(1, 60), first, probe, broad_amount=amts[len(amts) // 5])
            r1.append(b)
        r2 = []
        for r in r1:           # same rules said again after the update
            if rng.random() < 0.4:
                r2.append(json.loads(json.dumps(r)))
        used = {r["id"] for r in r2}
        for i in range(rng.randint(2, 4)):
            rid = "R-U%s-%02d" % (pick(rng, ["ATO", "MULE", "CARD"]), i + 1)
            if rid not in used:
                r2.append(build_rule(rng, rid, rng.randrange(1, 60), second, probe))
                used.add(rid)
        default1 = pick(rng, [{"decision": "APPROVE", "reason": "NONE"}] * 5 + [{"decision": "HOLD", "reason": "NONE"}])
        default2 = pick(rng, [{"decision": "APPROVE", "reason": "NONE"}] * 5 + [{"decision": "DECLINE", "reason": "MULE_ACTIVITY"}])
        j1, c1, i1 = ruleset_json("R-1", default1, r1, rng)
        j2, c2, i2 = ruleset_json("R-2", default2, r2, rng)
        nt.config["rules"] = j1
        events[0]["config"] = nt.config
        events[upd - 1]["rules"] = j2
        nt.compiled = {1: c1, upd: c2}
        nt.rule_info = {1: i1, upd: i2}
        nt.upd = upd
        score = rate(nt)
        if best is None or score > best[0]:
            best = (score, json.dumps([nt.config, events[upd - 1]["rules"]]), nt.compiled, nt.rule_info)
        if score >= 0.6:
            break
    if best[0] < 0.6 or True:
        cfg, rl = json.loads(best[1])
        nt.config = cfg
        events[0]["config"] = cfg
        events[upd - 1]["rules"] = rl
        nt.compiled, nt.rule_info = best[2], best[3]
    # point verdicts at open HOLDs when possible
    for _ in range(2):
        res = run_all(nt)
        holds = [s for s, (st, b) in res.items() if b.get("decision") == "HOLD"]
        for e in events:
            if e["type"] == "ANALYST_VERDICT":
                prior = [h for h in holds if h < e["seq"]]
                r = rng.random()
                if prior and r < 0.7:
                    e["ref_seq"] = pick(rng, prior)
                elif r < 0.8:
                    e["ref_seq"] = min(n, e["seq"] + rng.randrange(0, 3))      # self / future
                elif r < 0.9:
                    e["ref_seq"] = 1
    nt.fraud = fraud_labels(nt)
    return nt


def make_burst(rng, events, customers, accounts, upd, n):
    """Rewrite a run of events into a rush on one account whose balance cannot cover it all."""
    ln = rng.randint(5, 12)
    cands = [s for s in range(3, n - ln) if all(x != upd for x in range(s - 1, s + ln))]
    if not cands or rng.random() < 0.15:
        return []
    s = pick(rng, cands)            # events[s-1] is seq s
    c = pick(rng, customers)
    bal = [a["balance"] for a in accounts if a["account_id"] == c["acct"]][0]
    prev = parse_ts(events[s - 2]["ts"])
    last_old = parse_ts(events[s - 2 + ln - 1]["ts"])
    payee = ("X-%d" % rng.randrange(800, 830), pick(rng, BANKS), "Burst Payee")
    for i in range(ln):
        e = events[s - 1 + i]
        for k in [k for k in e if k not in ("session_id", "seq")]:
            del e[k]
        ts = prev + 1 + i
        kind = pick(rng, ["TRANSFER", "TRANSFER", "MFS_CASHOUT", "BILL_PAY"])
        e.update(ts=fmt(ts), received_at=fmt(ts + rng.randrange(0, 4)), type=kind,
                 customer={k: c[k] for k in ("id", "segment", "age_band", "account_age_days",
                                             "last_active_days", "avg_monthly_out", "home_geo")},
                 account_id=c["acct"], amount=max(2, int(bal * rng.uniform(0.25, 0.45))))
        if kind == "TRANSFER":
            e.update(rail="NPSB", device_id="D-burst", geo=c["home_geo"],
                     counterparty={"account_id": payee[0], "bank": payee[1], "name": payee[2], "first_seen": None})
        elif kind == "MFS_CASHOUT":
            e.update(agent_id="AG-9", geo=c["home_geo"])
        else:
            e.update(biller_category="ELECTRICITY")
    new_last = prev + ln
    old_last = parse_ts(events[s - 1 + ln]["ts"]) if s - 1 + ln < len(events) else new_last + 1
    delta = max(0, new_last + 1 - old_last)
    for e in events[s - 1 + ln:]:
        t = parse_ts(e["ts"]) + delta
        e["ts"] = fmt(t)
        e["received_at"] = fmt(t + rng.randrange(0, 15))
    return [(s, s + ln - 1)]


def run_all(nt):
    eng = Engine(nt.config)
    out = {}
    for e in nt.events:
        out[e["seq"]] = eng.process(e, nt.compiled.get(e["seq"]))
    return out


def rate(nt):
    """Fraction of enabled rules that matched at least once."""
    res = run_all(nt)
    matched = set()
    for st, b in res.values():
        matched.update(b.get("matched_rules", []))
    en = [r["id"] for c in nt.compiled.values() for r in c["rules"] if r["enabled"]]
    return len(set(en) & matched) / max(1, len(set(en)))


def fraud_labels(nt):
    fr = set()
    for e in nt.events:
        if e["type"] == "ANALYST_VERDICT" and e["verdict"] == "FRAUD":
            fr.add(e["ref_seq"])
    swap = {}
    for e in nt.events:
        if e["type"] in ("SIM_SWAP", "DEVICE_CHANGE", "PASSWORD_RESET"):
            swap[e["customer"]["id"]] = parse_ts(e["ts"])
        if e["type"] == "TRANSFER" and e["counterparty"]["first_seen"] is None:
            st = swap.get(e["customer"]["id"])
            if st is not None and parse_ts(e["ts"]) - st <= 3600:
                fr.add(e["seq"])
    return fr


if __name__ == "__main__":
    import sys
    s = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    nt = gen_night(s)
    print(len(nt.events), "events", rate(nt))
    for k, v in nt.rule_info.items():
        for i in v:
            print(k, i["id"], i["text"])
