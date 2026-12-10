// Reads one fact for the current event: an event field, a built-in fact or a feature.
// Every function returns the value, or null when the fact is missing.
// "Context" is { event, ts, history, balance, fraudPayees }:
//   event        the current event, ts its time in milliseconds
//   history      earlier events as { event, ts }, in seq order (the current event is NOT in it)
//   balance      the available balance of event.account_id just before this event
//   fraudPayees  Set of payee account ids that had a FRAUD verdict tonight

import { BUILT_INS, EVENT_FIELDS, FEATURES, MONEY_OUT } from '../shared/keywords.js';

const MINUTE = 60 * 1000;
const DHAKA_OFFSET = 6 * 60 * MINUTE;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ---------- small helpers ----------

// Reads 'customer.id' from an event. A missing path or a null value gives null.
export function getPath(object, path) {
  let value = object;
  for (const part of path.split('.')) {
    if (value === null || typeof value !== 'object') return null;
    value = value[part];
  }
  return value === undefined ? null : value;
}

export function dhakaHour(ms) {
  return Math.floor(((ms + DHAKA_OFFSET) % DAY) / HOUR);
}

// Number of the Dhaka calendar day, so two times can be compared by calendar day.
function dhakaDay(ms) {
  return Math.floor((ms + DHAKA_OFFSET) / DAY);
}

// The hour of the Dhaka clock as one number, used to count hold capacity per hour.
export function dhakaHourKey(ms) {
  return Math.floor((ms + DHAKA_OFFSET) / HOUR);
}

function wholeMinutes(fromMs, toMs) {
  return Math.floor((toMs - fromMs) / MINUTE);
}

function isMoneyOut(event) {
  return MONEY_OUT.includes(event.type);
}

// ---------- built-in facts ----------

function geoIsHome(event) {
  const geo = getPath(event, 'geo');
  const home = getPath(event, 'customer.home_geo');
  if (geo === null || home === null) return null;
  return geo === home;
}

function amountPctOfMonthlyAvg(event) {
  const amount = getPath(event, 'amount');
  const average = getPath(event, 'customer.avg_monthly_out');
  if (typeof amount !== 'number' || typeof average !== 'number') return null;
  return Math.floor((amount * 100) / Math.max(1, average));
}

function firstSeenDays(context) {
  const firstSeen = getPath(context.event, 'counterparty.first_seen');
  if (firstSeen === null) return null;
  const firstSeenMs = Date.parse(firstSeen);
  if (Number.isNaN(firstSeenMs)) return null;
  return dhakaDay(context.ts) - dhakaDay(firstSeenMs);
}

// Minutes since this customer last added this payee (BENEFICIARY_ADD), or null if never.
function minsSinceBeneficiaryAdd(context) {
  const { event, ts, history } = context;
  const customer = getPath(event, 'customer.id');
  const payee = getPath(event, 'counterparty.account_id');
  if (customer === null || payee === null) return null;
  let latest = null;
  for (const past of history) {
    if (past.event.type !== 'BENEFICIARY_ADD' || past.ts > ts) continue;
    if (getPath(past.event, 'customer.id') !== customer) continue;
    if (getPath(past.event, 'beneficiary.account_id') !== payee) continue;
    if (latest === null || past.ts > latest) latest = past.ts;
  }
  return latest === null ? null : wholeMinutes(latest, ts);
}

const BUILT_IN_READERS = {
  'account.balance': (context) => (isMoneyOut(context.event) ? context.balance : null),
  'txn.hour': (context) => (isMoneyOut(context.event) ? dhakaHour(context.ts) : null),
  'txn.geo_is_home': (context) => (isMoneyOut(context.event) ? geoIsHome(context.event) : null),
  'txn.amount_pct_of_monthly_avg': (context) =>
    (isMoneyOut(context.event) ? amountPctOfMonthlyAvg(context.event) : null),
  'counterparty.is_new': (context) =>
    (context.event.type === 'TRANSFER' ? getPath(context.event, 'counterparty.first_seen') === null : null),
  'counterparty.first_seen_days': (context) => (context.event.type === 'TRANSFER' ? firstSeenDays(context) : null),
  'counterparty.confirmed_fraud': (context) => {
    if (context.event.type !== 'TRANSFER') return null;
    return context.fraudPayees.has(getPath(context.event, 'counterparty.account_id'));
  },
  'counterparty.mins_since_beneficiary_add': (context) =>
    (context.event.type === 'TRANSFER' ? minsSinceBeneficiaryAdd(context) : null),
};

// ---------- features ----------

// The optional filter of a feature, e.g. { path: 'success', eq: false }.
function passesFilter(event, where) {
  if (!where) return true;
  const value = getPath(event, where.path);
  if (where.missing) return value === null;
  if ('eq' in where) return value === where.eq;
  if ('lte' in where) return typeof value === 'number' && value <= where.lte;
  if ('gte' in where) return typeof value === 'number' && value >= where.gte;
  return false;
}

// Past events that count for a feature: right type, same key value, inside the window, passing the filter.
function matchingPast(def, context, keyValue) {
  const { ts, history } = context;
  const windowStart = def.window === undefined ? -Infinity : ts - def.window * MINUTE;
  return history.filter(({ event, ts: pastTs }) => {
    if (!def.types.includes(event.type)) return false;
    if (getPath(event, def.key) !== keyValue) return false;
    if (pastTs < windowStart || pastTs > ts) return false;
    return passesFilter(event, def.where);
  });
}

// The current event counts too when the feature says `inc` and the event has the right type and filter.
function currentCounts(def, event) {
  return def.inc === true && def.types.includes(event.type) && passesFilter(event, def.where);
}

// Amounts or other values of the events that count, with the current event added when `inc` says so.
function valuesOf(def, context, matches) {
  const events = matches.map((match) => match.event);
  if (currentCounts(def, context.event)) events.push(context.event);
  return events.map((event) => getPath(event, def.of)).filter((value) => value !== null);
}

function countFeature(def, context, matches) {
  return matches.length + (currentCounts(def, context.event) ? 1 : 0);
}

function distinctFeature(def, context, matches) {
  return new Set(valuesOf(def, context, matches)).size;
}

function sumFeature(def, context, matches) {
  const numbers = valuesOf(def, context, matches).filter((value) => typeof value === 'number');
  return numbers.reduce((total, value) => total + value, 0);
}

function maxFeature(def, context, matches) {
  const numbers = valuesOf(def, context, matches).filter((value) => typeof value === 'number');
  return numbers.length === 0 ? def.empty : Math.max(...numbers);
}

// The value of the most recent matching event (history is in seq order). Null if it has none.
function lastFeature(def, context, matches) {
  if (matches.length === 0) return def.empty;
  return getPath(matches[matches.length - 1].event, def.of);
}

// Whole minutes since the most recent matching event.
function minutesFeature(def, context, matches) {
  if (matches.length === 0) return def.empty;
  const newest = Math.max(...matches.map((match) => match.ts));
  return wholeMinutes(newest, context.ts);
}

const FEATURE_READERS = {
  count: countFeature,
  distinct: distinctFeature,
  sum: sumFeature,
  max: maxFeature,
  last: lastFeature,
  minutes: minutesFeature,
};

export function computeFeature(def, context) {
  const keyValue = getPath(context.event, def.key);
  if (keyValue === null) return null; // the current event has no value at the key: missing
  const matches = matchingPast(def, context, keyValue);
  return FEATURE_READERS[def.agg](def, context, matches);
}

// ---------- reading any fact by name ----------

// Returns the fact's value, or null if it is missing or the name is not in the keyword table.
export function readFact(name, context) {
  if (name.startsWith('event.')) {
    return EVENT_FIELDS.includes(name) ? getPath(context.event, name.slice('event.'.length)) : null;
  }
  if (BUILT_INS.includes(name)) return BUILT_IN_READERS[name](context);
  if (Object.hasOwn(FEATURES, name)) return computeFeature(FEATURES[name], context);
  return null;
}

// Facts that are echoed in the reply: built-ins and features only, never event.* names.
export function isEchoedFactName(name) {
  return BUILT_INS.includes(name) || Object.hasOwn(FEATURES, name);
}
