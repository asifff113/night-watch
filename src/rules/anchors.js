// Step 3a: find every single condition's anchor in the text.
// An anchor is the comparison itself ("at least 5", "is one of these: ...", "is missing or null")
// or a plain yes/no statement ("never paid before", "sent by RTGS", "the login worked").
// Each anchor says what it compares with (op, value); the measured fact is read later.

// Plain-word values (published enum values), in the order they are tried.
const ENUM_WORDS = [
  [/NPSB\b/iy, 'NPSB'], [/BEFTN\b/iy, 'BEFTN'], [/RTGS\b/iy, 'RTGS'],
  [/internal(?: transfers?)?\b/iy, 'INTERNAL'],
  [/students?\b/iy, 'STUDENT'], [/salaried\b/iy, 'SALARIED'], [/business\b/iy, 'BUSINESS'],
  [/elderly\b/iy, 'ELDERLY'], [/expat[ -]family\b/iy, 'EXPAT_FAMILY'], [/general\b/iy, 'GENERAL'],
  [/online\b/iy, 'ONLINE'], [/(?:point[ -]of[ -]sale|POS|in[ -]person)\b/iy, 'POS'],
  [/legitimate\b|legit\b/iy, 'LEGIT'], [/fraudulent\b|fraud\b/iy, 'FRAUD'],
  [/MFS cash-?outs?/iy, 'MFS_CASHOUT'], [/card payments?/iy, 'CARD_TXN'], [/bill payments?/iy, 'BILL_PAY'],
  [/transfers?\b/iy, 'TRANSFER'], [/logins?\b/iy, 'LOGIN'], [/SIM swaps?/iy, 'SIM_SWAP'],
  [/password resets?/iy, 'PASSWORD_RESET'], [/device changes?/iy, 'DEVICE_CHANGE'],
  [/beneficiary adds?/iy, 'BENEFICIARY_ADD'], [/salary credits?/iy, 'SALARY_CREDIT'],
  [/incoming remittances?/iy, 'REMITTANCE_IN'], [/analyst verdicts?/iy, 'ANALYST_VERDICT'],
  [/\d\d-\d\d\b|60\+/y, null],
];

function enumWordAt(s, i) {
  for (const [re, value] of ENUM_WORDS) {
    re.lastIndex = i;
    const m = re.exec(s);
    if (m) return { value: value ?? m[0], end: i + m[0].length };
  }
  return null;
}

// A single value at position i: number, quoted value, true/false, or a plain enum word.
function valueAt(s, i, quotes, { bare = false, nullOk = false } = {}) {
  const rest = s.slice(i);
  let m = /^(?:the (?:number|string|value|boolean) )?(-?\d+)(?!\d)/.exec(rest);
  if (m) {
    if (bare && /^\s*(?:Taka|minutes?|days?|times?|percent|%)?\s*(?:ago\s+)?or\s/.test(rest.slice(m[0].length))) return null;
    return { value: Number(m[1]), end: i + m[0].length };
  }
  m = /^(?:the (?:number|string|value|boolean) )?<q(\d+)>/.exec(rest);
  if (m) return { value: quotes[Number(m[1])], end: i + m[0].length };
  m = /^(?:the (?:boolean|value) )?(true|false)\b(?! that)/i.exec(rest);
  if (m) return { value: m[1].toLowerCase() === 'true', end: i + m[0].length };
  if (nullOk && (m = /^null\b/i.exec(rest))) return { value: null, end: i + m[0].length };
  return enumWordAt(s, i);
}

const EMPTY_LIST = /^an empty list of \w+(?:\s*,?\s*which (?:is|are) (?:always|never) (?:true|false)(?: for a present \w+)?|\s*\(\s*(?:which )?(?:is|are) (?:always|never) (?:true|false)[^)]*\))?/i;

// A list: items separated by commas / "and" / "or" / ";". Returns { items, end }.
function listAt(s, i, quotes) {
  const skip = /^[\s:]*/.exec(s.slice(i))[0].length;
  let pos = i + skip;
  const empty = EMPTY_LIST.exec(s.slice(pos));
  if (empty) return { items: [], end: pos + empty[0].length };
  const itemAt = (position) => {
    const article = /^(?:a|an)\s+/i.exec(s.slice(position));
    return article ? enumWordAt(s, position + article[0].length) : valueAt(s, position, quotes);
  };
  const items = [];
  for (;;) {
    const item = itemAt(pos);
    if (!item) break;
    items.push(item.value);
    pos = item.end;
    const sep = /^\s*(?:;|,\s*(?:and |or )?|(?:and|or) )\s*/.exec(s.slice(pos));
    if (!sep) break;
    const next = itemAt(pos + sep[0].length);
    if (!next) break;
    pos += sep[0].length;
  }
  return items.length ? { items, end: pos } : null;
}

// ---- Compare anchors: a prefix words pattern, then a value or list. ----
const PREFIXES = [
  { op: 'gte', re: /\bat least\s+/gi, kind: 'value' },
  { op: 'gt', re: /\b(?:more|greater|larger|higher) than\s+/gi, kind: 'value' },
  { op: 'lt', re: /\b(?:less|fewer|lower|smaller) than\s+/gi, kind: 'value' },
  { op: 'lte', re: /\b(?:no more than|at most|not more than)\s+/gi, kind: 'value' },
  { op: 'eq', re: /(?:\b(?:is|are|was|were)\s+)?\b(?:exactly|equal to|equals?)\s+/gi, kind: 'value', nullOk: true },
  { op: 'eq', re: /\b(?:is|are|was|were)\s+(?!not\b)/gi, kind: 'value', bare: true },
  { op: 'neq', re: /(?:\b(?:is|are|was|were)\s+)?\b(?:not equal to|something other than|other than|different from)\s+/gi, kind: 'value', nullOk: true },
  { op: 'neq', re: /\b(?:does|do|did) not equal\s+/gi, kind: 'value', nullOk: true },
  { op: 'neq', re: /\b(?:is|are|was|were)\s+not\s+(?!the case)/gi, kind: 'value' },
  { op: 'in', re: /(?:\b(?:is|are|was)\s+)?\bone of\s+(?:(?:these|the following|the values|the words|the options)(?: segments)?\b)?\s*:?\s*/gi, kind: 'list' },
  { op: 'not_in', re: /(?:\b(?:is|are|was)\s+)?\bnone of\s+(?:these|the following|the values|the words|the options)?\s*:?\s*/gi, kind: 'list' },
  { op: 'contains_any', re: /\b(?:contains?|includes?)\s+any of\s+(?:these|the following|the words)?\s*,?\s*(?:ignoring case)?\s*:?\s*/gi, kind: 'list' },
];

const GROUP_TALK = /\b(?:these|those|all|both|they|them|that|it|things?|parts?|three|two|four|conditions?)\s+$/i;

function compareAnchors(s, quotes) {
  const found = [];
  for (const p of PREFIXES) {
    for (const m of s.matchAll(p.re)) {
      const at = m.index + m[0].length;
      if (p.kind === 'list') {
        const list = listAt(s, at, quotes);
        if (list) found.push({ start: m.index, end: list.end, op: p.op, value: list.items, kind: 'compare' });
      } else {
        const v = valueAt(s, at, quotes, p);
        // "both of these are true:" is grouping talk, not a comparison with true
        if (v && p.bare && typeof v.value === 'boolean' && GROUP_TALK.test(s.slice(0, m.index))) continue;
        if (v) found.push({ start: m.index, end: v.end, op: p.op, value: v.value, kind: 'compare' });
      }
    }
  }
  // "X or more" / "X or less": the number comes first
  const post = /(-?\d+)(?:\s*(Taka|minutes?|days?|times?|percent|%))?(?:\s+ago)?\s+or\s+(more|less|fewer)\b/gi;
  for (const m of s.matchAll(post)) {
    found.push({
      start: m.index, end: m.index + m[0].length, kind: 'compare',
      op: m[3].toLowerCase() === 'more' ? 'gte' : 'lte', value: Number(m[1]),
      cue: ` ${m[2] ?? ''}${/\sago\s/i.test(m[0]) ? ' ago' : ''} `,
    });
  }
  const missing = /(?:\b(?:is|are|was|were)\s+)?\b(?:missing(?:\s+or\s+null)?|null|absent)\b/gi;
  for (const m of s.matchAll(missing)) {
    found.push({ start: m.index, end: m.index + m[0].length, op: 'is_missing', value: null, kind: 'compare' });
  }
  return found;
}

// ---- Yes/no statements and plain-word enum statements: one leaf each. ----
const SEGMENT = '(student|salaried|business|elderly|expat[ -]family|general)';
const TYPE_WORD = '(transfer|MFS cash-?out|card payment|bill payment|login|SIM swap|password reset|device change|beneficiary add|salary credit|incoming remittance|analyst verdict)';
const TYPE_NAMES = {
  transfer: 'TRANSFER', 'mfs cashout': 'MFS_CASHOUT', 'mfs cash-out': 'MFS_CASHOUT', 'card payment': 'CARD_TXN',
  'bill payment': 'BILL_PAY', login: 'LOGIN', 'sim swap': 'SIM_SWAP', 'password reset': 'PASSWORD_RESET',
  'device change': 'DEVICE_CHANGE', 'beneficiary add': 'BENEFICIARY_ADD', 'salary credit': 'SALARY_CREDIT',
  'incoming remittance': 'REMITTANCE_IN', 'analyst verdict': 'ANALYST_VERDICT',
};
const upper = (w) => w.toUpperCase().replace(/[ -]/g, '_');

// make(m) -> { fact, value, yesNo } ; yesNo=true means a later "is true/false/equals X" may refine it
const STATEMENTS = [
  { re: /\bpayee (?:is not|isn't) new\b(?: to (?:the|this) customer)?/gi, make: () => ({ fact: 'counterparty.is_new', value: false, yesNo: true }) },
  { re: /\b(?:(?:a|the) )?(?:new payee|payee (?:is|being) new|payee (?:that )?is new|first-time payee)\b(?: to (?:the|this) customer)?/gi, make: () => ({ fact: 'counterparty.is_new', value: true, yesNo: true }) },
  { re: /\bnever paid\b(?: (?:this|that|the) (?:payee|beneficiary|account)| them| before)*/gi, make: () => ({ fact: 'counterparty.is_new', value: true, yesNo: true }) },
  { re: /\b(?:has|have) (?:already )?paid (?:this payee |them |the payee )?before\b/gi, make: () => ({ fact: 'counterparty.is_new', value: false, yesNo: true }) },
  { re: /\b(?:analysts|analyst team) (?:have |has )?confirmed (?:this|the) payee as a fraudster\b|\bconfirmed (?:as )?(?:a )?fraudster\b(?: by the analysts)?/gi, make: () => ({ fact: 'counterparty.confirmed_fraud', value: true, yesNo: true }) },
  { re: /\b(?:place|event|payment|transaction)? ?(?:took place|happened|was made|is made|occurred) in the customer's usual (?:city\/district|city|district|place)\b|\b(?:the )?place is (?:exactly )?the customer's usual (?:city\/district|city|district|place)\b/gi, make: () => ({ fact: 'txn.geo_is_home', value: true, yesNo: true }) },
  { re: /\blogin(?: attempt)? (?:succeeded|worked|was successful)\b/gi, make: () => ({ fact: 'event.success', value: true, yesNo: true }) },
  { re: /\blogin(?: attempt)? (?:failed|was unsuccessful|did not work)\b/gi, make: () => ({ fact: 'event.success', value: false, yesNo: true }) },
  { re: /\b(?:sent|made|going|carried)? ?(?:by|over|via|through|on) (?:the )?(NPSB|BEFTN|RTGS)(?: rail)?\b/gi, make: (m) => ({ fact: 'event.rail', value: m[1].toUpperCase() }) },
  { re: /\bthe (?:transfer )?rail is (NPSB|BEFTN|RTGS|internal)\b/gi, make: (m) => ({ fact: 'event.rail', value: upper(m[1]) }) },
  { re: /\ban internal transfer\b/gi, make: () => ({ fact: 'event.rail', value: 'INTERNAL' }) },
  { re: /\b(?:sent|made|carried) (?:by|via|over|through|on) the internal rail\b/gi, make: () => ({ fact: 'event.rail', value: 'INTERNAL' }) },
  { re: new RegExp(`\\bcustomer (?:is|was) (?:an? )?${SEGMENT}\\b`, 'gi'), make: (m) => ({ fact: 'event.customer.segment', value: upper(m[1]) }) },
  { re: new RegExp(`\\bsegment (?:is|was) (?:an? |the )?${SEGMENT}\\b`, 'gi'), make: (m) => ({ fact: 'event.customer.segment', value: upper(m[1]) }) },
  { re: new RegExp(`\\b(?:belongs to|is in|in) the ${SEGMENT}(?: customers?)?(?: segment)?\\b`, 'gi'), make: (m) => ({ fact: 'event.customer.segment', value: upper(m[1]) }) },
  { re: new RegExp(`\\b(?:is|are) (?:an? )?${SEGMENT} customers?\\b|\\b${SEGMENT} customers?\\b`, 'gi'), make: (m) => ({ fact: 'event.customer.segment', value: upper(m[1] ?? m[2]) }) },
  { re: /\baged (\d+)(?: or more|\+)/gi, make: (m) => ({ fact: 'event.customer.age_band', value: `${m[1]}+` }) },
  { re: /\baged (\d+)\s*(?:to|-)\s*(\d+)\b/gi, make: (m) => ({ fact: 'event.customer.age_band', value: `${m[1]}-${m[2]}` }) },
  { re: /\b(?:was )?used online\b|\b(?:an )?online card (?:payment|transaction)\b|\bonline card use\b/gi, make: () => ({ fact: 'event.entry_mode', value: 'ONLINE' }) },
  { re: /\b(?:was )?used (?:at a point[ -]of[ -]sale|in person|at a terminal)\b|\bpoint[ -]of[ -]sale (?:card )?(?:payment|transaction)\b/gi, make: () => ({ fact: 'event.entry_mode', value: 'POS' }) },
  { re: /\b(?:is|was) (legitimate|legit|fraudulent|fraud)\b(?! reason)/gi, make: (m) => ({ fact: 'event.verdict', value: /^fraud/i.test(m[1]) ? 'FRAUD' : 'LEGIT' }) },
  { re: new RegExp(`\\b(?:this|it|the event) (?:is|was) an? ${TYPE_WORD}\\b(?! to an? (?:payee|beneficiary))`, 'gi'), make: (m) => ({ fact: 'event.type', value: TYPE_NAMES[m[1].toLowerCase().replace('cash-out', 'cash-out')] ?? upper(m[1]) }) },
  { re: /\b(?:all|any one|any) of an empty list of conditions(?: (?:is|are) met)?(?:\s*,?\s*which (?:is|are) (?:always|never) (?:true|false))?(?:\s*\(\s*(?:which )?(?:is|are) (?:always|never) (?:true|false)[^)]*\))?/gi, make: (m) => ({ group: /^all/i.test(m[0]) ? 'all' : 'any' }) },
];

const NEGATION_BEFORE = /(?:\b(?:is|are|was|were|has|have|did|does|do)\s+not|\bnot|n't)\s+(?:an?\s+|the\s+|used\s+)?$/i;

function statementAnchors(s) {
  const found = [];
  for (const st of STATEMENTS) {
    for (const m of s.matchAll(st.re)) {
      const made = st.make(m);
      let negated = false;
      if (!made.group && NEGATION_BEFORE.test(s.slice(0, m.index))) negated = true;
      found.push({ start: m.index, end: m.index + m[0].length, kind: 'statement', ...made, negated });
    }
  }
  return found;
}

// Keep the earliest, then the longest; drop anything that overlaps one already kept.
function dropOverlaps(list) {
  list.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const a of list) {
    if (kept.length && a.start < kept[kept.length - 1].end) continue;
    kept.push(a);
  }
  return kept;
}

// An explicit comparison after a yes/no phrase applies to that fact.
function mergeYesNo(list, s) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const b = list[i + 1];
    if (a.kind === 'statement' && a.yesNo && b?.kind === 'compare'
      && /^[\s,]*$/.test(s.slice(a.end, b.start))) {
      out.push({ start: a.start, end: b.end, kind: 'statement', fact: a.fact, op: b.op, value: b.value });
      i++;
    } else out.push(a);
  }
  return out;
}

export function findAnchors(s, quotes) {
  const all = [...statementAnchors(s), ...compareAnchors(s, quotes)];
  const kept = dropOverlaps(all);
  // A quoted value no comparison claimed ("paid by "X"", "came from "AE"") is an equals.
  for (const m of s.matchAll(/<q(\d+)>/g)) {
    if (kept.some((a) => m.index >= a.start && m.index < a.end)) continue;
    kept.push({ start: m.index, end: m.index + m[0].length, op: 'eq', value: quotes[Number(m[1])], kind: 'compare' });
  }
  kept.sort((a, b) => a.start - b.start);
  const merged = mergeYesNo(kept, s);
  for (const a of merged) {
    if (a.kind !== 'statement' || a.group) continue;
    if (a.op) continue;
    if (!a.negated) a.op = 'eq';
    else if (typeof a.value === 'boolean') { a.op = 'eq'; a.value = !a.value; }
    else a.op = 'neq';
  }
  return merged;
}
