// Checks that a compiled condition or outcome has the right shape (used for the backup reader's answers).

import { isEchoedFact, EVENT_FIELDS } from '../shared/keywords.js';

const OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any', 'is_missing'];
const DECISIONS = ['APPROVE', 'HOLD', 'DECLINE'];
const REASONS = ['ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING', 'DORMANT_REACTIVATION', 'NONE'];

export function isFactName(name) {
  return name === 'UNDEFINED' || isEchoedFact(name) || EVENT_FIELDS.includes(name);
}

export function isCondition(c, depth = 0) {
  if (!c || typeof c !== 'object' || depth > 8) return false;
  if (Array.isArray(c.all)) return c.all.every((x) => isCondition(x, depth + 1));
  if (Array.isArray(c.any)) return c.any.every((x) => isCondition(x, depth + 1));
  if (c.not !== undefined) return isCondition(c.not, depth + 1);
  return typeof c.fact === 'string' && isFactName(c.fact) && OPS.includes(c.op);
}

export function isThen(t) {
  return Boolean(t) && DECISIONS.includes(t.decision) && REASONS.includes(t.reason);
}

// Make a backup answer look exactly like ours: { when, then: {decision, reason, freeze}, stop }
export function cleanAnswer(a) {
  if (!a || !isCondition(a.when) || !isThen(a.then)) return null;
  return {
    when: a.when,
    then: { decision: a.then.decision, reason: a.then.reason, freeze: Boolean(a.then.freeze) },
    stop: Boolean(a.stop),
  };
}
