// Checks one event against Problem Statement sections 7 and 8.4. No state, no I/O.
// validateEvent(raw)  -> null if fine, otherwise { status: 400, error: 'CODE' }
// normalizeEvent(raw) -> a copy with only the documented fields (undocumented ones are ignored, 7.2)
// payloadKey(event)   -> a string; two deliveries are "the same payload" when their keys are equal
// accountsToCheck(e)  -> the account ids that must exist in the night (8.4 UNKNOWN_ACCOUNT)

import { EVENT_TYPES, MONEY_IN, MONEY_OUT } from '../shared/keywords.js';

// ---- Field kinds -------------------------------------------------------------------------

const text = { kind: 'string' };
const wholeNumber = { kind: 'nat' }; // integer >= 0
const amount = { kind: 'amount' }; // integer >= 1
const seqNumber = { kind: 'seq' }; // integer >= 1
const timestamp = { kind: 'timestamp' };
const flag = { kind: 'boolean' };
const anyObject = { kind: 'object' }; // a ruleset: we only check that it is an object
const optionalText = { kind: 'string', optional: true }; // memo: may be absent or null
const nullableDate = { kind: 'date', nullable: true }; // first_seen: key required, value may be null
const oneOf = (...values) => ({ kind: 'enum', values });
const block = (fields) => ({ kind: 'block', fields });
const listOf = (fields) => ({ kind: 'list', fields });

const ENVELOPE = {
  session_id: text, seq: seqNumber, type: text, ts: timestamp, received_at: timestamp,
};

const CUSTOMER = block({
  id: text,
  segment: oneOf('STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'),
  age_band: oneOf('18-25', '26-35', '36-45', '46-59', '60+'),
  account_age_days: wholeNumber,
  last_active_days: wholeNumber,
  avg_monthly_out: wholeNumber,
  home_geo: text,
});
const COUNTERPARTY = block({ account_id: text, bank: text, name: text, first_seen: nullableDate });
const BENEFICIARY = block({ account_id: text, bank: text, name: text });
const MERCHANT = block({ id: text, category: text, country: text });
const CONFIG = block({
  night_start: timestamp,
  night_end: timestamp,
  hold_capacity_per_hour: wholeNumber,
  gap_timeout_ms: wholeNumber,
  accounts: listOf({ account_id: text, customer_id: text, balance: wholeNumber }),
  rules: anyObject,
});

// The fields each event type carries besides the envelope (section 7.3).
const TYPE_FIELDS = {
  ANALYST_VERDICT: { ref_seq: seqNumber, verdict: oneOf('FRAUD', 'LEGIT') },
  BENEFICIARY_ADD: { customer: CUSTOMER, beneficiary: BENEFICIARY },
  BILL_PAY: { customer: CUSTOMER, account_id: text, amount, biller_category: text },
  CARD_TXN: {
    customer: CUSTOMER, account_id: text, amount, card_id: text,
    merchant: MERCHANT, entry_mode: oneOf('ONLINE', 'POS'),
  },
  DEVICE_CHANGE: { customer: CUSTOMER, old_device_id: text, new_device_id: text },
  LOGIN: { customer: CUSTOMER, device_id: text, geo: text, success: flag },
  MFS_CASHOUT: {
    customer: CUSTOMER, account_id: text, amount, agent_id: text, geo: text, memo: optionalText,
  },
  PASSWORD_RESET: { customer: CUSTOMER, device_id: text, method: text },
  REMITTANCE_IN: { customer: CUSTOMER, account_id: text, amount, source_country: text },
  RULES_UPDATE: { rules: anyObject },
  SALARY_CREDIT: { customer: CUSTOMER, account_id: text, amount, source: text },
  SESSION_END: {},
  SESSION_START: { config: CONFIG },
  SIM_SWAP: { customer: CUSTOMER },
  TRANSFER: {
    customer: CUSTOMER, account_id: text, amount, rail: oneOf('NPSB', 'BEFTN', 'RTGS', 'INTERNAL'),
    device_id: text, geo: text, counterparty: COUNTERPARTY, memo: optionalText,
  },
};

// ---- Small helpers -----------------------------------------------------------------------

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasKey = (object, name) => Object.hasOwn(object, name);
const isAbsent = (value) => value === undefined || value === null;
const fieldsOf = (spec) => (spec.kind === 'block' || spec.kind === 'list' ? spec.fields : null);

function daysInMonth(year, month) {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function isRealDate(year, month, day) {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

function isDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return Boolean(match) && isRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function isTimestamp(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/.exec(value);
  if (!match) return false;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return isRealDate(year, month, day) && hour <= 23 && minute <= 59 && second <= 59;
}

// Is this value acceptable for a field of this kind? (Blocks and lists are checked separately.)
function hasRightType(spec, value) {
  switch (spec.kind) {
    case 'string': return typeof value === 'string';
    case 'nat': return Number.isInteger(value) && value >= 0;
    case 'amount':
    case 'seq': return Number.isInteger(value) && value >= 1;
    case 'boolean': return typeof value === 'boolean';
    case 'timestamp': return typeof value === 'string' && isTimestamp(value);
    case 'date': return typeof value === 'string' && isDate(value);
    case 'enum': return spec.values.includes(value);
    case 'object': return isObject(value);
    case 'block': return isObject(value);
    case 'list': return Array.isArray(value) && value.every(isObject);
    default: return false;
  }
}

// The objects found inside a block or list value (a list holds many, a block holds one).
function innerObjects(spec, value) {
  if (spec.kind === 'block' && isObject(value)) return [value];
  if (spec.kind === 'list' && Array.isArray(value)) return value.filter(isObject);
  return [];
}

// ---- The two passes: missing, then invalid -----------------------------------------------

function hasMissingField(fields, object) {
  return Object.entries(fields).some(([name, spec]) => {
    const value = hasKey(object, name) ? object[name] : undefined;
    if (spec.optional) return false;
    if (spec.nullable ? value === undefined : isAbsent(value)) return true;
    const inner = fieldsOf(spec);
    return inner !== null && innerObjects(spec, value).some((item) => hasMissingField(inner, item));
  });
}

function hasInvalidField(fields, object) {
  return Object.entries(fields).some(([name, spec]) => {
    const value = hasKey(object, name) ? object[name] : undefined;
    if (isAbsent(value) && (spec.optional || spec.nullable)) return false;
    if (!hasRightType(spec, value)) return true;
    const inner = fieldsOf(spec);
    return inner !== null && innerObjects(spec, value).some((item) => hasInvalidField(inner, item));
  });
}

const fail = (error) => ({ status: 400, error });

export function validateEvent(raw) {
  if (!isObject(raw)) return fail('MALFORMED_JSON');
  if (hasMissingField(ENVELOPE, raw)) return fail('MISSING_FIELD');
  if (typeof raw.type !== 'string') return fail('INVALID_FIELD');
  if (!EVENT_TYPES.includes(raw.type)) return fail('UNKNOWN_TYPE');
  const fields = TYPE_FIELDS[raw.type];
  if (hasMissingField(fields, raw)) return fail('MISSING_FIELD');
  if (hasInvalidField(ENVELOPE, raw) || hasInvalidField(fields, raw)) return fail('INVALID_FIELD');
  if (raw.type === 'SESSION_START' && raw.seq !== 1) return fail('INVALID_FIELD'); // it is always seq 1
  return null;
}

// ---- Documented fields only --------------------------------------------------------------

function pickFields(fields, object) {
  const picked = {};
  for (const [name, spec] of Object.entries(fields)) {
    const value = hasKey(object, name) ? object[name] : undefined;
    const inner = fieldsOf(spec);
    if (spec.optional) picked[name] = isAbsent(value) ? null : value; // memo absent = memo null
    else if (spec.kind === 'block') picked[name] = pickFields(inner, value);
    else if (spec.kind === 'list') picked[name] = value.map((item) => pickFields(inner, item));
    else picked[name] = value;
  }
  return picked;
}

// Call only on an event that passed validateEvent.
export function normalizeEvent(raw) {
  return { ...pickFields(ENVELOPE, raw), ...pickFields(TYPE_FIELDS[raw.type], raw) };
}

// ---- Same payload? -----------------------------------------------------------------------

function withSortedKeys(value) {
  if (Array.isArray(value)) return value.map(withSortedKeys);
  if (!isObject(value)) return value;
  const entries = Object.keys(value).sort().map((key) => [key, withSortedKeys(value[key])]);
  return Object.fromEntries(entries);
}

// A ruleset keeps only its documented fields (9): version, default, and each rule's id, priority, enabled, text.
function documentedRuleset(ruleset) {
  if (!isObject(ruleset)) return ruleset;
  const pickRule = (rule) => (isObject(rule)
    ? { id: rule.id, priority: rule.priority, enabled: rule.enabled, text: rule.text } : rule);
  const pickDefault = (rule) => (isObject(rule) ? { decision: rule.decision, reason: rule.reason } : rule);
  return {
    version: ruleset.version,
    default: pickDefault(ruleset.default),
    rules: Array.isArray(ruleset.rules) ? ruleset.rules.map(pickRule) : ruleset.rules,
  };
}

// received_at is left out: it differs between deliveries of the same event (7.2).
// Undocumented fields are ignored here too, also inside a ruleset.
export function payloadKey(event) {
  const { received_at: ignored, ...rest } = event;
  if (rest.rules) rest.rules = documentedRuleset(rest.rules);
  if (rest.config) rest.config = { ...rest.config, rules: documentedRuleset(rest.config.rules) };
  return JSON.stringify(withSortedKeys(rest));
}

// ---- Accounts that must exist in the night -----------------------------------------------

export function accountsToCheck(event) {
  const ids = [];
  if (MONEY_IN.includes(event.type) || MONEY_OUT.includes(event.type)) ids.push(event.account_id);
  if (event.type === 'TRANSFER' && event.rail === 'INTERNAL') ids.push(event.counterparty.account_id);
  return ids;
}
