// Evaluates one rule condition against facts.
// A condition is { fact, op, value } | { all: [...] } | { any: [...] } | { not: c }.
// getFact(name) returns the fact's value, or undefined / null when it is missing.
// The answer is always exactly true or false and nothing here ever throws.

// The JSON type of a value as the rule language sees it. Arrays, objects, null and
// undefined are all 'other', so they never match a string, number or boolean.
function jsonType(value) {
  if (typeof value === 'string') return 'string';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number' && Number.isFinite(value)) return 'number';
  return 'other';
}

function isMissing(fact) {
  return fact === undefined || fact === null;
}

// Same JSON type and same value. Strings are compared exactly (case-sensitive, no trimming).
function sameValue(fact, value) {
  const type = jsonType(fact);
  return type !== 'other' && type === jsonType(value) && fact === value;
}

function isNumber(x) {
  return jsonType(x) === 'number';
}

// The fact must be a string, a number or a boolean for eq, neq, in and not_in to accept it.
function isComparable(fact) {
  return jsonType(fact) !== 'other';
}

function normalise(text) {
  return text.normalize('NFC').toLowerCase();
}

function containsAny(fact, words) {
  if (typeof fact !== 'string' || !Array.isArray(words)) return false;
  const text = normalise(fact);
  return words.some((word) => typeof word === 'string' && text.includes(normalise(word)));
}

function compareOperator(op, fact, value) {
  if (!isNumber(fact) || !isNumber(value)) return false;
  if (op === 'gt') return fact > value;
  if (op === 'gte') return fact >= value;
  if (op === 'lt') return fact < value;
  return fact <= value;
}

export function evaluateLeaf(op, fact, value) {
  if (op === 'is_missing') return isMissing(fact);
  if (isMissing(fact)) return false;
  if (op === 'eq') return sameValue(fact, value);
  if (op === 'neq') return isComparable(fact) && jsonType(fact) === jsonType(value) && fact !== value;
  if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') return compareOperator(op, fact, value);
  if (op === 'in') return isComparable(fact) && Array.isArray(value) && value.some((item) => sameValue(fact, item));
  if (op === 'not_in') return isComparable(fact) && Array.isArray(value) && !value.some((item) => sameValue(fact, item));
  if (op === 'contains_any') return containsAny(fact, value);
  return false;
}

export function evaluateCondition(condition, getFact) {
  if (condition === null || typeof condition !== 'object') return false;
  if (Array.isArray(condition.all)) return condition.all.every((child) => evaluateCondition(child, getFact));
  if (Array.isArray(condition.any)) return condition.any.some((child) => evaluateCondition(child, getFact));
  if (condition.not !== undefined) return !evaluateCondition(condition.not, getFact);
  return evaluateLeaf(condition.op, getFact(condition.fact), condition.value);
}

// Every fact name a condition reads, in the order it first appears.
export function factNamesIn(condition, found = []) {
  if (condition === null || typeof condition !== 'object') return found;
  const children = condition.all || condition.any || (condition.not !== undefined ? [condition.not] : null);
  if (children) {
    children.forEach((child) => factNamesIn(child, found));
  } else if (typeof condition.fact === 'string' && !found.includes(condition.fact)) {
    found.push(condition.fact);
  }
  return found;
}
