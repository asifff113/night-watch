// What the rules decided: picks the final outcome from the rules that matched.
// ASSUMPTION (the documents do not say what happens when several rules match, and this may
// change): the strictest decision wins, in the order DECLINE, then HOLD, then APPROVE.

const STRICTNESS = ['APPROVE', 'HOLD', 'DECLINE'];

function strictest(decisions) {
  return decisions.reduce((best, next) => (STRICTNESS.indexOf(next) > STRICTNESS.indexOf(best) ? next : best));
}

// Each matched rule's reason once, in evaluation order. NONE is dropped unless it is the only reason.
function listReasons(matched) {
  const reasons = [];
  for (const rule of matched) {
    if (!reasons.includes(rule.then.reason)) reasons.push(rule.then.reason);
  }
  const real = reasons.filter((reason) => reason !== 'NONE');
  return real.length > 0 ? real : ['NONE'];
}

// `matched` are the rules that matched, in evaluation order. `defaultRule` is { decision, reason }.
// Returns { decision, reason_codes, freeze }.
export function chooseOutcome(matched, defaultRule) {
  if (matched.length === 0) {
    return { decision: defaultRule.decision, reason_codes: [defaultRule.reason], freeze: false };
  }
  const decision = strictest(matched.map((rule) => rule.then.decision));
  const freeze = decision === 'DECLINE'
    && matched.some((rule) => rule.then.decision === 'DECLINE' && rule.then.freeze === true);
  return { decision, reason_codes: listReasons(matched), freeze };
}
