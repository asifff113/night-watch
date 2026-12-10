// Step 4: one leaf. A leaf is one keyword, one operator, one value, said in English.
// We find (a) the operator and value, (b) the window and whether this event counts, then
// (c) link the rest to a keyword. Whatever we do not understand is reported ("unsure").

import { findFeature } from './features.js';
import {
  OUTGOING_SRC,
  TYPE_NOUNS,
  MONEY_OUT,
  SEGMENT_WORDS,
  RAIL_WORDS,
  ENTRY_WORDS,
  VERDICT_WORDS,
  enumValues,
  KNOWN_WORDS,
} from './vocab.js';

// ---------- small helpers ----------

const decodePlaceholder = (ph) => {
  let n = 0;
  for (const ch of ph.slice(2)) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};
const quoteValue = (st, ph) => st.quotes[decodePlaceholder(ph)];

function take(st, re) {
  const m = re.exec(st.t);
  if (!m) return null;
  st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
  return m;
}

const LISTVAL = String.raw`(?:emptylist|QV[A-Z]+(?:\s*\+\s*QV[A-Z]+)*|-?\d+(?:\s*\+\s*-?\d+)*)`;

function listFrom(st, text) {
  if (/emptylist/.test(text)) return [];
  const out = [];
  for (const part of text.split('+')) {
    const p = part.trim();
    if (/^QV/.test(p)) out.push(quoteValue(st, p));
    else if (/^-?\d+$/.test(p)) out.push(Number(p));
  }
  return out;
}

// ---------- window and inclusion ----------

const WINDOW_TAIL = String.raw`(?:\s+(?:before|prior to|preceding|leading up to|ending at)\s+(?:this|the current|the present|now)(?:\s+(?:event|one|transaction|payment|transfer|login|\w+))?)?`;
const WINDOW_RES = [
  new RegExp(String.raw`\b(?:in|within|over|during|throughout|across|for|from|inside)\s+(?:the\s+)?(?:last|past|previous|preceding|prior)\s+(\d+)\s*(minutes?|mins?|hours?|hrs?)\b${WINDOW_TAIL}`),
  new RegExp(String.raw`\b(?:in|within|over|during|throughout|across|inside)\s+the\s+(\d+)\s*(minutes?|mins?|hours?|hrs?)\b${WINDOW_TAIL}`),
  new RegExp(String.raw`\b(?:the\s+)?(?:last|past|previous|preceding)\s+(\d+)\s*(minutes?|mins?|hours?|hrs?)\b${WINDOW_TAIL}`),
  new RegExp(String.raw`\b(?:a|an|the)\s+(\d+)\s*(?:minute|min|hour)\s+window\b`),
];

function takeWindow(st) {
  for (const re of WINDOW_RES) {
    const m = re.exec(st.t);
    if (m) {
      const n = Number(m[1]);
      const hours = /^h/.test(m[2] || 'minute');
      st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
      return hours ? n * 60 : n;
    }
  }
  const h = /\b(?:in|within|over|during)\s+the\s+(?:last|past|previous|preceding)\s+hour\b/.exec(st.t);
  if (h) {
    st.t = st.t.slice(0, h.index) + ' ' + st.t.slice(h.index + h[0].length);
    return 60;
  }
  return null;
}

function takeInclusion(st) {
  if (take(st, /\bwithcurrent\b/)) return { inc: true, explicit: true };
  if (take(st, /\bwithoutcurrent\b/)) return { inc: false, explicit: true };
  return { inc: null, explicit: false };
}

// ---------- operator and value ----------

const BEFORE_OPS = [
  ['gte', /(?:at least|no less than|not less than|greater than or equal to|a minimum of|minimum of)\s*(?:the number\s*)?$/],
  ['lte', /(?:at most|no more than|not more than|less than or equal to|a maximum of|maximum of|up to)\s*(?:the number\s*)?$/],
  ['gt', /(?:more than|greater than|larger than|over|above|exceeds?|exceeding|higher than|bigger than|longer than)\s*(?:the number\s*)?$/],
  ['lt', /(?:less than|fewer than|lower than|below|under|smaller than|shorter than)\s*(?:the number\s*)?$/],
  ['neq', /(?:not equal to|something other than|other than|different from|is not|are not|was not|not)\s*(?:exactly\s*)?(?:the number\s*)?$/],
  ['eq', /(?:equals?|equal to|exactly|is|was|are|were|of|at|be)\s*(?:exactly\s*)?(?:the number\s*)?$/],
];

function takeNumber(st, minutesUnits = false) {
  const re = /(?<![A-Za-z\d-])(-?\d+)(\+?)(?![A-Za-z\d])/g;
  const found = [];
  let m;
  while ((m = re.exec(st.t))) found.push({ text: m[0], value: Number(m[1]), index: m.index, end: m.index + m[0].length });
  if (found.length === 0) return null;
  let chosen = null;
  for (const f of found) {
    const before = st.t.slice(Math.max(0, f.index - 50), f.index);
    const after = st.t.slice(f.end);
    let op = null;
    let phrase = null;
    for (const [name, re2] of BEFORE_OPS.slice(0, 5)) {
      const bm = re2.exec(before);
      if (bm) {
        op = name;
        phrase = bm[0];
        break;
      }
    }
    const am = /^((?:\s+[a-z]+){0,3})\s+(ormore|orless)\b/.exec(after);
    let afterLen = 0;
    if (!op && am) {
      op = am[2] === 'ormore' ? 'gte' : 'lte';
      afterLen = am[0].length - am[1].length;
    }
    if (op) {
      chosen = { f, op, phrase, afterTok: am && !phrase ? am : null, afterLen };
      break;
    }
  }
  if (!chosen) {
    const f = found[0];
    const before = st.t.slice(Math.max(0, f.index - 50), f.index);
    const bm = BEFORE_OPS[5][1].exec(before);
    chosen = { f, op: 'eq', phrase: bm ? bm[0] : null, afterTok: null, afterLen: 0 };
  }
  const { f } = chosen;
  let value = f.value;
  // minutes said in hours or days
  if (minutesUnits) {
    const u = /^\s*(?:full\s+)?(hours?|hrs?|days?)\b/.exec(st.t.slice(f.end));
    if (u) value *= /^h/.test(u[1]) ? 60 : 1440;
  }
  if (f.text.endsWith('+') && chosen.op === 'eq') chosen.op = 'gte';
  // cut the phrase, the number and the "or more / or less" token
  let t = st.t;
  if (chosen.afterTok) {
    const idx = f.end + chosen.afterTok[1].length;
    const tokEnd = idx + chosen.afterTok[0].length - chosen.afterTok[1].length;
    t = t.slice(0, idx) + ' ' + t.slice(tokEnd);
  }
  let start = f.index;
  if (chosen.phrase) start = f.index - (st.t.slice(Math.max(0, f.index - 50), f.index).length - st.t.slice(Math.max(0, f.index - 50), f.index).lastIndexOf(chosen.phrase));
  t = t.slice(0, Math.max(0, start)) + ' ' + t.slice(f.end);
  st.t = t;
  return { op: chosen.op, value };
}

function takeComparison(st, { minutes = false, numbersOnly = false } = {}) {
  // missing
  if (take(st, /\bismissing\b/)) return { op: 'is_missing', value: null };
  // contains any ignoring case
  let m = new RegExp(String.raw`\bcontainsany\s*:?\s*(${LISTVAL})`).exec(st.t);
  if (m) {
    st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
    return { op: 'contains_any', value: listFrom(st, m[1]).map(String) };
  }
  // one of / none of
  m = new RegExp(String.raw`(?:\b(?:is|are|was|be)\s+)?\b(one|none) of(?:\s+(?:these|the following|them|the values|the strings|the numbers))?(?:\s+[a-z]+)?\s*:?\s*(${LISTVAL})`).exec(st.t);
  if (m) {
    st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
    return { op: m[1] === 'one' ? 'in' : 'not_in', value: listFrom(st, m[2]) };
  }
  // string values
  m = new RegExp(String.raw`(?:\b(?:is|are|was|were|be|equals?|equal to)\s+)?(?:(not)\s+(?:equal to\s+)?|something other than\s+|other than\s+|different from\s+)?(?:exactly\s+)?(?:the string\s+)?(QV[A-Z]+(?:\s*\+\s*QV[A-Z]+)*)`).exec(st.t);
  if (m && !numbersOnly) {
    const neg = Boolean(m[1]) || /other than|different from/.test(m[0]);
    st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
    const vals = listFrom(st, m[2]);
    if (vals.length > 1) return { op: neg ? 'not_in' : 'in', value: vals };
    return { op: neg ? 'neq' : 'eq', value: vals[0] };
  }
  // booleans
  m = /\b(?:is|are|was|equals?|equal to)\s+(?:(not)\s+(?:equal to\s+)?)?(?:the boolean\s+)?(true|false)\b/.exec(st.t);
  if (m) {
    st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
    return { op: m[1] ? 'neq' : 'eq', value: m[2] === 'true' };
  }
  // numbers
  const n = takeNumber(st, minutes);
  if (n) return n;
  return null;
}

// ---------- event types ----------

function findTypes(t) {
  const hits = [];
  const out = new RegExp(`\\b(?:${OUTGOING_SRC})\\b`, 'g');
  let m;
  while ((m = out.exec(t))) hits.push([m.index, 'OUT']);
  const masked = t.replace(new RegExp(`\\b(?:${OUTGOING_SRC})\\b`, 'g'), (x) => ' '.repeat(x.length));
  for (const [code, src] of TYPE_NOUNS) {
    const re = new RegExp(`\\b(?:${src})\\b`, 'g');
    while ((m = re.exec(masked))) hits.push([m.index, code]);
  }
  hits.sort((a, b) => a[0] - b[0]);
  const types = [];
  for (const [, c] of hits) {
    const list = c === 'OUT' ? MONEY_OUT : [c];
    for (const x of list) if (!types.includes(x)) types.push(x);
  }
  return types;
}

function findKeys(t) {
  const keys = [];
  let explicit = false;
  const det = String.raw`(?:this|that|the same|same|the|their|its|each)`;
  const add = (k, strong) => {
    if (!keys.includes(k)) keys.push(k);
    if (strong) explicit = true;
  };
  if (new RegExp(String.raw`\b${det}\s+payee(?:\s+account)?\b|\bto the same payee\b`).test(t)) add('payee', /\b(?:this|that|the same|same)\s+payee/.test(t));
  if (new RegExp(String.raw`\b${det}\s+device\b(?!\s+change)`).test(t)) add('device', /\b(?:this|that|the same|same)\s+device\b(?!\s+change)/.test(t));
  if (new RegExp(String.raw`\b${det}\s+card\b(?!\s+(?:payments?|transactions?|purchases?))`).test(t)) add('card', /\b(?:this|that|the same|same)\s+card\b(?!\s+(?:payments?|transactions?|purchases?))/.test(t));
  const t2 = t.replace(/\bpayee account\b/g, ' ').replace(/\bcustomer account\b/g, ' ');
  if (new RegExp(String.raw`\b${det}\s+account\b`).test(t2)) add('account', /\b(?:this|that|the same|same)\s+account\b/.test(t2));
  if (/\b(?:this|that|the same|same|the|their|its|each)\s+customer\b|\btheir\b|\bcustomer\b/.test(t2)) add('customer', /\b(?:this|that|the same|same|their)\s+customer\b|\btheir\b/.test(t2));
  return { keys, explicit };
}

// ---------- recognisers: each returns { fact, ...comparison } or null ----------

function polarityFromText(st) {
  // explicit "is true/false" first
  const m = /\b(?:is|are|was|equals?|equal to)\s+(?:(not)\s+(?:equal to\s+)?)?(?:the boolean\s+)?(true|false)\b/.exec(st.t);
  if (m) {
    st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
    return { op: m[1] ? 'neq' : 'eq', value: m[2] === 'true' };
  }
  return null;
}

function boolLeaf(st, fact, value) {
  const typed = takeComparisonLite(st);
  if (typed) return { fact, ...typed };
  return { fact, op: 'eq', value };
}

function takeComparisonLite(st) {
  const b = polarityFromText(st);
  if (b) return b;
  const m = /\b(?:is|are|was|equals?|equal to)\s+(?:(not)\s+(?:equal to\s+)?)?(?:the number\s+)?(-?\d+)\b/.exec(st.t);
  if (m) {
    st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
    return { op: m[1] ? 'neq' : 'eq', value: Number(m[2]) };
  }
  const s = /\b(?:is|are|was|equals?|equal to)\s+(?:(not)\s+(?:equal to\s+)?)?(?:the string\s+)?(QV[A-Z]+)/.exec(st.t);
  if (s) {
    st.t = st.t.slice(0, s.index) + ' ' + st.t.slice(s.index + s[0].length);
    return { op: s[1] ? 'neq' : 'eq', value: quoteValue(st, s[2]) };
  }
  return null;
}

function recCounterparty(st) {
  const t = st.t;
  const hasPayee = /\b(?:payee|counterparty|recipient|beneficiary)\b/.test(t);
  if (
    hasPayee &&
    /\bminutes?\b/.test(t) &&
    /\b(?:since|ago|passed|elapsed)\b/.test(t) &&
    /\b(?:added|add|saved|save|adding|saving)\b/.test(t)
  ) {
    const cmp = takeComparison(st, { minutes: true });
    return cmp && { fact: 'counterparty.mins_since_beneficiary_add', ...cmp };
  }
  if (/\bfirst (?:paid|sent|saw|seen|transferred)\b/.test(t) && /\bdays?\b/.test(t) && !/\b(?:total|sum)\b/.test(t)) {
    const cmp = takeComparison(st);
    return cmp && { fact: 'counterparty.first_seen_days', ...cmp };
  }
  return null;
}

function recCounterpartyFlags(st) {
  const t = st.t;
  const hasPayee = /\b(?:payee|counterparty|recipient)\b/.test(t);
  if (/\bfirst (?:paid|seen)\b/.test(t) && /\bdate\b/.test(t) && /\bismissing\b/.test(t)) {
    take(st, /\bismissing\b/);
    return { fact: 'event.counterparty.first_seen', op: 'is_missing', value: null };
  }
  if (hasPayee && (/\bconfirmed\b.*\b(?:fraud|fraudster|mule|scammer)\b|\b(?:fraud|fraudster)\b.*\bconfirmed\b|\banalysts?\b.*\b(?:confirmed|flagged|marked|identified)\b/.test(t))) {
    const neg = /\bnot (?:been )?(?:confirmed|flagged|marked)\b|\bhave not\b|\bhas not\b/.test(t);
    return boolLeaf(st, 'counterparty.confirmed_fraud', !neg);
  }
  const posNew = /\bnever paid\b|\bnot paid\b.*\bbefore\b|\bnew (?:payee|counterparty|beneficiary|recipient)\b|\bfirst time\b|\bnot been paid\b|\bunknown payee\b|\bnever (?:sent|transferred)\b|\bpayee\b.*\bis new\b|\bpayee\b.*\bnew\b|\bpaid before\b/.test(t);
  if (hasPayee && posNew) {
    const neg = /\bnot (?:a )?new\b|\balready paid\b|\bpreviously paid\b|\bknown payee\b|\bexisting payee\b|\b(?:have|has|had) paid\b(?!.*\bnever\b)/.test(t);
    const never = /\bnever\b|\bnot paid\b|\bnot been paid\b|\bfirst time\b|\bnew\b/.test(t);
    return boolLeaf(st, 'counterparty.is_new', !(neg && !never) && !(neg && never && /\bnot (?:a )?new\b/.test(t)));
  }
  return null;
}

function whereFlags(st, types) {
  const t = st.t;
  const flags = { where: 'none', amountsTaken: 0 };
  if (/\bfirst paid\b.*\bismissing\b|\bnever paid\b|\bnew payees?\b|\bfirst time payees?\b|\bnot paid before\b|\bnot been paid\b/.test(t) && types.includes('TRANSFER')) {
    flags.where = 'newpayee';
    take(st, /\bwhose\b[^+]*?\bismissing\b/);
    take(st, /\bfirst paid date\b/);
    take(st, /\bcounting only\b/);
    take(st, /\bto (?:payees? )?(?:never paid before|that were never paid before)\b/);
    return flags;
  }
  if (types.includes('LOGIN')) {
    // table style: "logins whose success is false"
    const sm = /\b(?:whose|with)\s+(?:the\s+)?success\s+(?:is|equals?|being)\s+(true|false)\b/.exec(t);
    if (sm) {
      take(st, /\b(?:whose|with)\s+(?:the\s+)?success\s+(?:is|equals?|being)\s+(?:true|false)\b/);
      flags.where = sm[1] === 'false' ? 'failed' : 'success';
      return flags;
    }
    if (/\bfail(?:ed|ure|ures|s|ing)?\b|\bunsuccessful\b|\bnot successful\b|\bdid not work\b/.test(t)) flags.where = 'failed';
    else if (/\bsuccessful(?:ly)?\b|\bsucceeded\b|\bworked\b/.test(t)) flags.where = 'success';
  }
  return flags;
}

function recFeature(st) {
  const t0 = st.t;
  const types = findTypes(t0);
  const hasMin =
    (/\b(?:minutes?|mins?|hours?)\s+(?:ago|have passed|has passed|passed|elapsed|since)\b|\b(?:minutes?|time|hours?) since\b|\bsince\s+(?:the\s+)?(?:this\s+)?(?:customer\s+)?(?:last|latest|most recent|previous)\b|\bago\b/.test(t0)) &&
    !/\bdays?\s+ago\b/.test(t0);
  const lastWord = /\b(?:latest|most recent|last|previous|earlier|prior)\b/.test(t0);
  const ofLast = /\bmemo\b/.test(t0) ? 'memo' : /\bnew device\b|\bmoved (?:the )?account to\b/.test(t0) ? 'new_device_id' : /\bmethod\b/.test(t0) ? 'method' : null;
  const hasDistinct = /\b(?:different|distinct|unique|separate)\b/.test(t0);
  const hasMax = /\b(?:largest|biggest|highest|maximum|greatest)\b/.test(t0);
  const hasSum = /\b(?:total|totals|sum|altogether|combined|cumulative|adds? up|aggregate)\b/.test(t0);
  const hasCount = /\b(?:number of|count|counts|how many|times)\b/.test(t0);
  const windowed = st.window != null;

  let agg = null;
  if (ofLast && lastWord && !hasMin) agg = 'last';
  else if (hasMin && types.length && !hasCount && !hasSum) agg = 'minutes';
  else if (hasDistinct) agg = 'distinct';
  else if (hasMax) agg = 'max';
  else if (hasSum) agg = 'sum';
  else if (hasCount) agg = 'count';
  else if (windowed && types.length) agg = 'count';
  else if (hasMin && !types.length) agg = null;
  if (!agg) return null;

  const work = { ...st };
  const flags = whereFlags(work, types);
  const { keys, explicit } = findKeys(work.t);

  // small card payments (100 Taka or less), big transfers/cash-outs (10000 Taka or more)
  let where = flags.where;
  if (agg === 'count' && types.length === 1 && types[0] === 'CARD_TXN') {
    const m = /(?<![\d-])100\s+(?:taka\s+)?orless\b|\b(?:at most|no more than|up to)\s+100\b/.exec(work.t);
    if (m && (work.t.match(/\d+/g) || []).length >= 2) {
      work.t = work.t.slice(0, m.index) + ' ' + work.t.slice(m.index + m[0].length);
      work.t = work.t.replace(/\b(?:each\s+)?(?:for|of|worth)\s+(?:an amount of\s+)?(?=\s|$)/, ' ');
      where = 'small';
    } else if (/\bsmall\b/.test(work.t)) where = 'small';
  }
  if (agg === 'count' && types.length === 2 && types.includes('TRANSFER') && types.includes('MFS_CASHOUT')) {
    const m = /(?:\b(?:of|for|worth)\s+)?(?:at least\s+)?(?<![\d-])10000\s+(?:taka\s+)?(?:ormore\s+)?(?:each\b)?/.exec(work.t);
    if (m && (work.t.match(/\d+/g) || []).length >= 2) {
      work.t = work.t.slice(0, m.index) + ' ' + work.t.slice(m.index + m[0].length);
      where = 'big';
    }
  }

  const ofMap = [
    [/\b(?:different|distinct|unique|separate)\s+(?:other\s+)?(?:accounts?|senders?|payers?)\b|\bhow many (?:different )?accounts\b/, 'account_id'],
    [/\b(?:different|distinct|unique|separate)\s+(?:other\s+)?(?:customers?|people|persons?|users?)\b/, 'customer.id'],
    [/\b(?:different|distinct|unique|separate)\s+(?:other\s+)?devices?\b/, 'device_id'],
    [/\b(?:different|distinct|unique|separate)\s+(?:other\s+)?agents?\b/, 'agent_id'],
  ];
  let of = null;
  if (agg === 'distinct') {
    for (const [re, name] of ofMap) if (re.test(work.t)) of = name;
  } else if (agg === 'last') of = ofLast;

  let useTypes = types.length ? types : null;
  if (agg === 'last' && !useTypes) useTypes = of === 'method' ? ['PASSWORD_RESET'] : of === 'new_device_id' ? ['DEVICE_CHANGE'] : null;
  if (agg === 'distinct' && !useTypes && of) {
    useTypes = { account_id: ['TRANSFER'], 'customer.id': ['LOGIN', 'TRANSFER'], device_id: ['LOGIN'], agent_id: ['MFS_CASHOUT'] }[of];
  }
  if (agg === 'distinct' && !of) return { incomplete: true };
  if (!useTypes) return { incomplete: true };

  const incInfo = { inc: st.inc, incExplicit: st.incExplicit };
  const d = {
    agg,
    types: useTypes,
    keys,
    keysExplicit: explicit,
    window: agg === 'minutes' || agg === 'last' ? null : st.window,
    inc: incInfo.inc,
    incExplicit: incInfo.incExplicit,
    where,
    of: agg === 'sum' || agg === 'max' || agg === 'count' || agg === 'minutes' ? null : of,
  };
  const found = findFeature(d);
  Object.assign(st, { t: work.t });
  const cmp = takeComparison(st, { minutes: agg === 'minutes' });
  if (!cmp) return { incomplete: true };
  const fact = found.name || 'UNDEFINED';
  return { fact, ...cmp, unsure: found.unsure, why: found.why, definedByTable: Boolean(found.name) };
}

// ----- enum style facts (said in plain words) -----

function enumCmp(st, table, { fallbackQuoted = true } = {}) {
  if (fallbackQuoted && /QV[A-Z]/.test(st.t)) {
    const cmp = takeComparison(st);
    if (cmp) return cmp;
  }
  const vals = enumValues(st.t, table);
  if (!vals.length) return null;
  const neg = /\bnot\b|\bother than\b|\bnone of\b|\bnon\b/.test(st.t);
  const setWord = /\b(?:one|none) of\b/.test(st.t);
  for (const [, src] of table) take(st, new RegExp(String.raw`\b(?:${src})\b`));
  take(st, /\b(?:one|none) of(?: these)?\b/);
  take(st, /\bnot\b|\bother than\b/);
  if (vals.length > 1 || setWord) return { op: neg ? 'not_in' : 'in', value: vals };
  return { op: neg ? 'neq' : 'eq', value: vals[0] };
}

function ageBand(st) {
  const t = st.t;
  if (!/\bage\b|\baged\b|\byears old\b|\bage band\b/.test(t)) return null;
  const neg = /\bnot\b|\bother than\b/.test(t);
  let value = null;
  let m = /(\d+)\s*(?:-|to|and)\s*(\d+)/.exec(t);
  if (m) {
    value = `${m[1]}-${m[2]}`;
    st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
  } else if ((m = /(\d+)\+/.exec(t) || /(\d+)\s+(?:ormore|and over|and above|or older|and older|plus)/.exec(t) || /\b(?:over|above|older than)\s+(\d+)/.exec(t))) {
    value = `${m[1]}+`;
    st.t = st.t.slice(0, m.index) + ' ' + st.t.slice(m.index + m[0].length);
  } else if (/QV/.test(t)) {
    const cmp = takeComparison(st);
    return cmp && { fact: 'event.customer.age_band', ...cmp };
  }
  if (!value) return null;
  take(st, /\bnot\b/);
  return { fact: 'event.customer.age_band', op: neg ? 'neq' : 'eq', value };
}

// ----- built-ins and event fields -----

function recBuiltinsAndFields(st) {
  const t = st.t;
  const num = (fact, opts) => {
    const cmp = takeComparison(st, opts);
    return cmp && { fact, ...cmp };
  };
  const has = (re) => re.test(t);

  if (has(/\bpercent(?:age)?\b/) && has(/\b(?:average|avg|monthly|usual|typical)\b/)) return num('txn.amount_pct_of_monthly_avg');
  if (has(/\b(?:average|avg)\b/) && has(/\bmonthly\b/)) return num('event.customer.avg_monthly_out');
  if (has(/\blast active\b|\binactive\b|\bdays? since\b.*\bactive\b|\bactive\b.*\bdays?\b|\bdormant\b/)) return num('event.customer.last_active_days');
  if (has(/\baccount\b.*\b(?:opened|age|old)\b|\bopened\b|\baccount age\b|\bdays old\b/) && has(/\bdays?\b/)) return num('event.customer.account_age_days');
  if (has(/\bbalance\b|\bstill spend\b|\bavailable (?:funds|money)\b/)) return num('account.balance');
  if (has(/\bhour\b|\bo clock\b|\btime of day\b|\bclock\b/)) return num('txn.hour');
  if (has(/\bsequence number\b|\bseq\b|\bref seq\b/)) return num('event.ref_seq');

  // home place
  if (has(/\b(?:usual|home)\b/) && has(/\b(?:city|district|geo|location|place|area|town)\b/)) {
    if (/QV/.test(t) || /\b(?:one|none) of\b/.test(t) || /\bismissing\b/.test(t)) return num('event.customer.home_geo');
    const typed = takeComparisonLite(st);
    if (typed) return { fact: 'txn.geo_is_home', ...typed };
    return { fact: 'txn.geo_is_home', op: 'eq', value: !/\bnot\b|\baway\b|\boutside\b/.test(t) };
  }
  if (has(/\baway from home\b|\boutside (?:the )?(?:home|usual)\b/)) return { fact: 'txn.geo_is_home', op: 'eq', value: false };
  if (has(/\bat home\b|\bnear home\b/)) return { fact: 'txn.geo_is_home', op: 'eq', value: !/\bnot\b/.test(t) };

  if (has(/\brail\b|\b(?:rtgs|npsb|beftn)\b|\binternal\b/)) {
    const c = enumCmp(st, RAIL_WORDS);
    if (c) return { fact: 'event.rail', ...c };
  }
  if (has(/\bsegment\b|\bcustomers?\b|\bclients?\b/) && enumValues(t, SEGMENT_WORDS).length) {
    const c = enumCmp(st, SEGMENT_WORDS, { fallbackQuoted: false });
    if (c) return { fact: 'event.customer.segment', ...c };
  }
  const age = ageBand(st);
  if (age) return age;
  if (has(/\bverdict\b/) && enumValues(t, VERDICT_WORDS).length) {
    const c = enumCmp(st, VERDICT_WORDS, { fallbackQuoted: false });
    if (c) return { fact: 'event.verdict', ...c };
  }
  if (enumValues(t, ENTRY_WORDS).length && has(/\bcard\b|\bused\b|\bentered\b|\bentry\b|\bmode\b|\bpurchase\b|\bpaid\b|\bpayment\b|\bpos\b/)) {
    const c = enumCmp(st, ENTRY_WORDS, { fallbackQuoted: false });
    if (c) return { fact: 'event.entry_mode', ...c };
  }
  if (has(/\blog ?in\b|\blogin\b|\blogged\b|\bsuccess\b/) && has(/\bfail\w*|\bsucce\w+|\bworked\b|\bsuccessful\b|\bunsuccessful\b|\bsuccess\b/)) {
    const typed = takeComparisonLite(st);
    if (typed) return { fact: 'event.success', ...typed };
    const bad = /\bfail\w*|\bunsuccessful\b|\bnot (?:successful|work\w*|succe\w+)\b|\bdid not work\b/.test(t);
    return { fact: 'event.success', op: 'eq', value: !bad };
  }
  if (has(/\bmethod\b/) || (/QV/.test(t) && has(/\breset\b.*\b(?:by|using|via|through|with)\b/))) return num('event.method');
  if (has(/\bold device\b|\bdevice before\b|\bprevious device\b/)) return num('event.old_device_id');
  if (has(/\bnew device\b|\bdevice after\b/)) return num('event.new_device_id');

  const benef = has(/\b(?:saved|being saved|being added|newly added|beneficiary)\b/) && !has(/\bminutes?\b/);
  if (has(/\b(?:payee|counterparty|recipient|beneficiary)\b/)) {
    const pre = benef ? 'event.beneficiary' : 'event.counterparty';
    if (has(/\bname\b/)) return num(`${pre}.name`);
    if (has(/\bbank\b/)) return num(`${pre}.bank`);
    if (has(/\baccount\b/)) return num(`${pre}.account_id`);
  }
  if (has(/\bmerchant\b/)) {
    if (has(/\bcountry\b/)) return num('event.merchant.country');
    if (has(/\bcategory\b|\bsells\b|\bkind of\b/)) return num('event.merchant.category');
    return num('event.merchant.id');
  }
  if (has(/\bbill\b.*\b(?:kind|category|type)\b|\b(?:kind|category|type) of bill\b|\bbiller\b/)) return num('event.biller_category');
  if (has(/\bremittance\b.*\b(?:from|country|came)\b|\bsource country\b|\bcame from\b/)) return num('event.source_country');
  if (has(/\bsalary\b.*\b(?:paid by|source|from)\b|\bsource\b|\bemployer\b/)) return num('event.source');
  if (has(/\bagent\b/)) return num('event.agent_id');
  if (has(/\bcard\b/) && !findTypes(t).includes('CARD_TXN')) return num('event.card_id');
  if (has(/\bcard\b/) && has(/\b(?:identifier|id)\b/)) return num('event.card_id');
  if (has(/\bmemo\b|\bnote\b|\bdescription\b/)) return num('event.memo');
  if (has(/\bdevice\b/) && !has(/\bdevice change/)) return num('event.device_id');
  if (has(/\bcustomer\b.*\b(?:id|identifier)\b/)) return num('event.customer.id');
  if (has(/\b(?:place|location|geo|city|district|where)\b/)) return num('event.geo');
  if (has(/\baccount\b.*\b(?:id|identifier|number)\b|\baccount\b.*QV|\bQV.*\baccount\b/)) return num('event.account_id');
  if (has(/\bamount\b|\bworth\b|\bhow much\b/)) return num('event.amount');
  if (/^\s*(?:the\s+)?customer\s+(?:is|equals?|is not|is not equal to)\s+(?:the string\s+)?QV[A-Z]+\s*$/.test(t)) return num('event.customer.id');
  return null;
}

function recEventType(st) {
  const t = st.t;
  const types = findTypes(t);
  const isTypeTalk = /\b(?:kind|type) of (?:event|transaction|activity)\b|\bevent type\b|\bevent kind\b|\bit is (?:a|an)\b|\bthis is (?:a|an)\b|\bthe event is\b|\bevent is (?:a|an)\b/.test(t);
  const typeWords = /\b(?:kind|type) of (?:event|transaction)\b|\bevent type\b/.test(t) || (/emptylist/.test(t) && /\bevent\b/.test(t));
  if (!types.length && !typeWords) return null;
  if (!isTypeTalk && !(types.length && st.t.replace(/[^a-z ]/g, '').trim().split(/\s+/).length <= 12)) return null;
  const empty = /emptylist/.test(t);
  const setM = /\b(?:one|none) of\b/.test(t);
  const neg = /\bnot\b|\bother than\b|\bnone of\b/.test(t);
  if (empty) {
    return { fact: 'event.type', op: /\bnone of\b/.test(t) ? 'not_in' : 'in', value: [] };
  }
  if (!types.length) return null;
  const stripped = new RegExp(`\\b(?:${OUTGOING_SRC}|${TYPE_NOUNS.map(([, s]) => s).join('|')})\\b`, 'g');
  st.t = st.t.replace(stripped, ' ').replace(/\b(?:one|none) of\b|\bnot\b/g, ' ');
  if (types.length > 1 || setM) return { fact: 'event.type', op: neg ? 'not_in' : 'in', value: types };
  return { fact: 'event.type', op: neg ? 'neq' : 'eq', value: types[0] };
}

// ---------- the leaf reader ----------

const UNDEFINED_HINTS = /\b(?:score|rating|rank|ranking|tier|percentile|probability|confidence|voiceprint|risk|colour|color|label)\b/;

function unexplained(t) {
  const words = t.match(/[a-z]+/g) || [];
  return words.filter((w) => !KNOWN_WORDS.has(w));
}

function readOnce(raw, quotes) {
  const st = {
    t: ' ' + raw.replace(/[,:;.()]/g, ' ').replace(/\s+/g, ' ') + ' ',
    quotes,
    window: null,
    inc: null,
    incExplicit: false,
  };
  const incInfo = takeInclusion(st);
  st.inc = incInfo.inc;
  st.incExplicit = incInfo.explicit;
  st.window = takeWindow(st);

  const order = [recCounterparty, recFeature, recCounterpartyFlags, recBuiltinsAndFields, recEventType];
  let result = null;
  let incomplete = false;
  for (const rec of order) {
    const saved = { ...st };
    const r = rec(st);
    if (r && r.incomplete) {
      incomplete = true;
      Object.assign(st, saved);
      continue;
    }
    if (r) {
      result = r;
      break;
    }
    Object.assign(st, saved);
  }
  if (result && incomplete && !/^(?:f\.|UNDEFINED)/.test(result.fact)) {
    result.unsure = true;
    result.why = 'a measurement was meant but its subject is missing';
  }
  if (!result) {
    // nothing in the table: a missing fact
    const cmp = takeComparison(st);
    if (!cmp) return { cond: null, incomplete, rest: st.t };
    result = { fact: 'UNDEFINED', ...cmp, undefinedByNoun: true };
  }
  const left = st.t;
  const problems = [];
  if (/QV[A-Z]|\d/.test(left.replace(/\bQV[A-Z]+\b/g, 'QV'))) problems.push(`value left over: ${left.trim()}`);
  const words = unexplained(left);
  if (words.length) problems.push(`unexplained words: ${words.join(' ')}`);
  if (result.unsure) problems.push(result.why);
  const cond = { fact: result.fact, op: result.op };
  cond.value = result.op === 'is_missing' ? null : result.value;
  return { cond, problems, incomplete, rest: left, undefinedFact: result.fact === 'UNDEFINED' };
}

export function stripValues(text) {
  return text
    .replace(/\b(?:in|within|over|during|for)?\s*(?:the\s+)?(?:last|past|previous|preceding)?\s*\d+\s*(?:minutes?|mins?|hours?)\b/g, ' ')
    .replace(/\b(?:at least|at most|no more than|more than|less than|fewer than|exactly)\b/g, ' ')
    .replace(/QV[A-Z]+|-?\d+|ormore|orless|ismissing/g, ' ');
}

// env: { quotes, ctx: [group intros, outermost first], sentenceCtx: [..], prevText }
export function readLeaf(text, env) {
  const first = readOnce(text, env.quotes);
  const good = (r) => r.cond && r.cond.fact !== 'UNDEFINED' && !(r.problems && r.problems.length);
  if (good(first)) return { cond: first.cond, problems: [], text };
  const all = [...(env.ctx || []).slice().reverse(), ...(env.sentenceCtx || [])].filter(Boolean);
  const ctxs = all.length > 1 ? [all.join(' '), ...all] : all;
  if (env.prevText) ctxs.push(stripValues(env.prevText));
  const known = (c) => c.split(/\s+/).filter((w) => !/^[a-z]+$/.test(w) || KNOWN_WORDS.has(w)).join(' ');
  for (const c0 of ctxs) {
    const c = known(c0 || '');
    if (!c) continue;
    const merged = readOnce(`${text} ${c}`, env.quotes);
    if (good(merged)) return { cond: merged.cond, problems: [], text: `${text} ${c}` };
  }
  if (!first.cond) {
    return { cond: { fact: 'UNDEFINED', op: 'is_missing', value: null }, problems: [`could not read: ${text}`], text };
  }
  const problems = first.problems || [];
  if (first.undefinedFact && problems.length && !unexplained(first.rest).length && !/\d|QV/.test(first.rest)) {
    return { cond: first.cond, problems: [], text };
  }
  return { cond: first.cond, problems, text };
}
