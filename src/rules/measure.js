// Step 3b: read what a single condition measures, and pick the keyword that fits.
// A condition's words give a "description": how (count, sum, largest, distinct, minutes since,
// latest value), what events, whose history, which window, whether this event counts.
// Features are then looked up in the official table (src/shared/keywords.js) by that description.

import { FEATURES } from '../shared/keywords.js';

const EVENT_CUES = [
  ['MFS_CASHOUT', /MFS cash-?outs?|cash-?outs?/i],
  ['CARD_TXN', /card (?:payments?|transactions?|purchases?)/i],
  ['BILL_PAY', /bill payments?/i],
  ['TRANSFER', /\btransfers?\b/i],
  ['LOGIN', /\blog-?ins?\b|log(?:ged|ging)? in\b|login attempts?/i],
  ['SIM_SWAP', /\bSIM(?: card)? (?:swaps?|swapped|replaced|replacement|was (?:last )?(?:swapped|replaced))/i],
  ['DEVICE_CHANGE', /device (?:changes?|was changed|changed)|changed (?:their|the|his|her) device/i],
  ['PASSWORD_RESET', /password (?:resets?|was reset|reset)|reset (?:their|the|his|her) password/i],
];
const OUTGOING = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];

const KEY_CUES = [
  ['counterparty.account_id', /\b(?:this|the|that|same|a given)\s+(?:same\s+)?payee|\bto (?:the )?payee/i],
  ['card_id', /\b(?:this|the|that|same)\s+(?:same\s+)?card\b/i],
  ['device_id', /\b(?:this|the|that|same)\s+(?:same\s+)?device\b/i],
  ['account_id', /\b(?:this|the|that|same)\s+(?:same\s+)?account(?:'s)?\b|\baccount's\b|\bfrom this account\b/i],
  ['customer.id', /\b(?:this|the|that|same)\s+(?:same\s+)?customer\b|\bcustomer's\b|\b(?:their|they)\b/i],
];

const DEFAULT_KEY = {
  CARD_TXN: 'card_id', LOGIN: 'customer.id', SIM_SWAP: 'customer.id', DEVICE_CHANGE: 'customer.id',
  PASSWORD_RESET: 'customer.id', TRANSFER: 'account_id', MFS_CASHOUT: 'account_id', BILL_PAY: 'account_id',
};

// Fields and built-in facts read without counting anything. First matching cue wins.
const FIELD_CUES = [
  [/percent/i, 'txn.amount_pct_of_monthly_avg'],
  [/(?:saved|added) (?:this|the) payee|as a beneficiary/i, 'counterparty.mins_since_beneficiary_add'],
  [/calendar days|first paid[^.]*\bdays?\b|\bdays?\b[^.]*first paid/i, 'counterparty.first_seen_days'],
  [/last active/i, 'event.customer.last_active_days'],
  [/(?:account|it) (?:was |is )?opened|account age|\bdays? old\b|account is[^.]*old/i, 'event.customer.account_age_days'],
  [/average monthly|monthly (?:average|outgoing)|sends? out in an average month/i, 'event.customer.avg_monthly_out'],
  [/could still spend|available balance|\bbalance\b/i, 'account.balance'],
  [/\bhour\b|o'clock|\bclock\b/i, 'txn.hour'],
  [/first[- ]paid date|date[^.]*first paid|first[- ]seen/i, 'event.counterparty.first_seen'],
  [/never paid|new payee|payee (?:is|being) new/i, 'counterparty.is_new'],
  [/confirmed[^.]*fraud/i, 'counterparty.confirmed_fraud'],
  [/(?:saved|being saved|beneficiary)[^.]*\bbank\b|\bbank\b[^.]*(?:being saved|beneficiary)/i, 'event.beneficiary.bank'],
  [/(?:saved|being saved|beneficiary)[^.]*\bname\b|\bname\b[^.]*(?:being saved|beneficiary)/i, 'event.beneficiary.name'],
  [/(?:saved|being saved)[^.]*\baccount\b|beneficiary[^.]*\baccount\b|account (?:of the saved payee|saved as a payee)/i, 'event.beneficiary.account_id'],
  [/payee'?s? bank|bank of the payee|payee bank/i, 'event.counterparty.bank'],
  [/payee'?s? name|name of the payee/i, 'event.counterparty.name'],
  [/payee'?s? account|payee account|account of the payee/i, 'event.counterparty.account_id'],
  [/merchant'?s? category|merchant category|category of the merchant|merchant sells/i, 'event.merchant.category'],
  [/merchant'?s? country|merchant country|country of the merchant/i, 'event.merchant.country'],
  [/merchant'?s? (?:identifier|id)\b|merchant id|identifier of the merchant|\bmerchant\b/i, 'event.merchant.id'],
  [/card (?:identifier|id|number)\b|identifier of the card|card used|which card/i, 'event.card_id'],
  [/\bagent\b/i, 'event.agent_id'],
  [/kind of bill|bill category|type of bill|biller category|what kind of bill/i, 'event.biller_category'],
  [/entry mode|how the card was used/i, 'event.entry_mode'],
  [/salary (?:was )?paid|paid the salary|salary source|source of the salary|payer of the salary/i, 'event.source'],
  [/remittance (?:came|was sent|originated)|source country|country the remittance/i, 'event.source_country'],
  [/\brail\b/i, 'event.rail'],
  [/\bmemo\b/i, 'event.memo'],
  [/reset method|method (?:of|used)|\bmethod\b/i, 'event.method'],
  [/old device|previous device|device before/i, 'event.old_device_id'],
  [/new device|device after/i, 'event.new_device_id'],
  [/device (?:used|identifier|id)\b|which device/i, 'event.device_id'],
  [/\bsegment\b/i, 'event.customer.segment'],
  [/age band|age group/i, 'event.customer.age_band'],
  [/kind of (?:this |the )?event|event type|type of (?:this |the )?event|event is\b/i, 'event.type'],
  [/sequence number|\bseq\b|position of the earlier event|judged|refers to/i, 'event.ref_seq'],
  [/verdict|what the analysts decided/i, 'event.verdict'],
  [/\bplace\b[^.;]*\b(?:is exactly|exactly matches) (?:their|the customer's) (?:usual|home) (?:city|district|place)/i, 'txn.geo_is_home'],
  [/usual (?:city|district|place)|home (?:city|geo)|customer's usual/i, 'event.customer.home_geo'],
  [/\b(?:place|location|geo)\b|where (?:this|the|it)/i, 'event.geo'],
  [/customer(?:'s)? (?:identifier|id)\b|(?:identifier|id) of the customer\b/i, 'event.customer.id'],
  [/account (?:identifier|id)\b|customer's own account/i, 'event.account_id'],
  [/\bamount\b/i, 'event.amount'],
  [/login (?:succeeded|worked|success)|login was successful/i, 'event.success'],
];

const FEATURE_WHERE = (f) => {
  const w = f.where;
  if (!w) return null;
  if (w.path === 'success') return w.eq ? 'success' : 'failed';
  if (w.path === 'amount') return w.lte !== undefined ? 'small' : 'big';
  if (w.path === 'counterparty.first_seen') return 'newpayee';
  return 'other';
};

function eventTypes(t) {
  const types = new Set();
  if (/outgoing/i.test(t)) OUTGOING.forEach((x) => types.add(x));
  for (const [name, re] of EVENT_CUES) if (re.test(t)) types.add(name);
  return types;
}

function describeText(text) {
  const t = ` ${text} `;
  const d = { types: eventTypes(t), unknown: false };
  d.how = null;
  if (/\b(?:sum|total|totals|totalled|totaled|add up|adds up)\b/i.test(t)) d.how = 'sum';
  else if (/\b(?:largest|biggest|highest|maximum)\b/i.test(t)) d.how = 'max';
  else if (/\b(?:distinct|different|unique)\b/i.test(t)) d.how = 'distinct';
  else if (/\bminutes?\b[^.]*\b(?:ago|since|passed|from the latest)\b|\bsince\b|\bago\b|minutes? figure|elapsed/i.test(t) && !/\bdays?\b/i.test(t)) d.how = 'minutes';
  else if (/\b(?:memo|method|new device|device [^.]*moved)\b/i.test(t) && /\b(?:latest|most recent|last)\b/i.test(t)) d.how = 'last';
  else if (/\b(?:count|number of|how many|times)\b/i.test(t)) d.how = 'count';

  d.cueFact = (FIELD_CUES.find(([re]) => re.test(t)) ?? [])[1] ?? null;
  if (!d.how && d.types.size && !d.cueFact) d.how = 'count';

  d.failed = /\bfailed\b|unsuccessful|did not succeed|failed to log in/i.test(t);
  d.success = /\bsuccessful(?:ly)?\b|succeeded/i.test(t);
  d.small = /_SMALL_/.test(t);
  d.big = /_BIG_/.test(t);
  d.newpayee = /_NEWPAYEE_/.test(t);
  d.unknownWord = /\b(?:declined|rejected|refused|blocked|reversed|cancell?ed|international|foreign|large|big)\b/i.test(t);

  const key = KEY_CUES.find(([, re]) => re.test(t));
  d.key = key ? key[0] : null;
  if (/_INCLUDE_CURRENT_|counting (?:only )?(?:this|the current)|including (?:this|the current)|(?:this|the current) (?:event|one) (?:counted(?: too)?|included|counts)|counted too|also counts/i.test(t)
    && !/not counting|excluding|not including/i.test(t)) d.inc = true;
  else d.inc = false;

  const w = /\b(\d+)\s+minutes?\b(?!\s+(?:ago|since))/i.exec(t);
  d.window = w ? Number(w[1]) : null;

  if (d.how === 'distinct') {
    if (/\bagents?\b/i.test(t)) d.of = 'agent_id';
    else if (/\bdevices?\b/i.test(t)) d.of = 'device_id';
    else if (/\bcustomers?\b/i.test(t) && !/this customer/i.test(t)) d.of = 'customer.id';
    else d.of = 'account_id';
    if (/\b(?:distinct|different|unique)\s+customers\b/i.test(t)) d.of = 'customer.id';
  } else if (d.how === 'last') {
    d.of = /\bmemo\b/i.test(t) ? 'memo' : /\bmethod\b/i.test(t) ? 'method' : 'new_device_id';
    if (/\bmemo\b/i.test(t) && !d.types.size) d.types.add('TRANSFER');
  } else {
    d.of = 'amount';
  }
  return d;
}

// Fill gaps in an "elliptical" description ("the count", "the largest amount among them") from the one before it.
function inherit(d, before) {
  if (!before) return d;
  const elliptical = !d.types.size && (d.how || d.window !== null)
    && (!d.cueFact || d.cueFact === 'event.amount');
  if (!elliptical) return d;
  const merged = { ...d };
  if (!merged.how) merged.how = before.how;
  merged.types = before.types;
  if (!merged.key) merged.key = before.key;
  if (!d.inc) merged.inc = before.inc;
  if (merged.window === null && before.window !== null) merged.window = before.window;
  merged.failed = d.failed || before.failed;
  merged.success = d.success || before.success;
  merged.small = d.small || before.small;
  merged.big = d.big || before.big;
  if (merged.how === 'distinct' || merged.how === 'last') merged.of = d.of === 'amount' ? before.of : d.of;
  merged.cueFact = null;
  merged.inherited = true;
  return merged;
}

function sameSet(a, b) {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

function findFeature(d) {
  const wantWhere = d.small ? 'small' : d.big ? 'big' : d.newpayee ? 'newpayee' : d.failed ? 'failed' : d.success ? 'success' : null;
  const tries = [wantWhere];
  if (d.how === 'minutes' && d.types.has('LOGIN') && !wantWhere) tries.push('success');
  for (const where of tries) {
    for (const [name, f] of Object.entries(FEATURES)) {
      if (f.agg !== (d.how === 'minutes' ? 'minutes' : d.how)) continue;
      if (!sameSet(new Set(f.types), d.types)) continue;
      if (FEATURE_WHERE(f) !== where) continue;
      if (!!f.inc !== !!d.inc && f.agg !== 'minutes' && f.agg !== 'last') continue;
      if ((f.agg === 'distinct' || f.agg === 'last') && f.of !== d.of) continue;
      if (f.agg !== 'minutes' && f.agg !== 'last' && (f.window ?? null) !== d.window) continue;
      const key = d.key ?? DEFAULT_KEY[[...d.types][0]];
      if (f.key !== key && f.agg !== 'last') continue;
      return name;
    }
  }
  return null;
}

// Returns { fact, sure } for one condition. `before` is the description of the condition before it.
export function readMeasure(text, cue, before) {
  let d = describeText(`${text} ${cue ?? ''}`);
  d = inherit(d, before);
  const resolved = { desc: d };
  if (d.unknownWord && d.how) return { ...resolved, fact: 'UNDEFINED', sure: true };
  if (d.how && d.types.size) {
    const name = findFeature(d);
    if (name) return { ...resolved, fact: name, sure: true };
    return { ...resolved, fact: 'UNDEFINED', sure: false };
  }
  if (d.cueFact) return { ...resolved, fact: d.cueFact, sure: true };
  return { ...resolved, fact: 'UNDEFINED', sure: false };
}
