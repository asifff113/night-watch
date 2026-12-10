// Reader B: reads a spoken fraud rule, one single condition at a time (leaf-first).
//   prepare -> cut out the outcome -> find each single condition -> parse the grouping words.

import { prepare } from './prepare.js';
import { cutOutcome } from './outcome.js';
import { readCondition } from './skeleton.js';

const NEVER_MATCHES = { fact: 'UNDEFINED', op: 'eq', value: null };

export function readRule(text) {
  try {
    const { text: tidy, quotes } = prepare(text);
    const { outcome, rest } = cutOutcome(tidy);
    const cond = readCondition(rest, quotes);
    const decision = outcome.decision ?? 'HOLD';
    const sure = cond.sure && outcome.decision !== null && outcome.reason !== null && outcome.stop !== null;
    return {
      when: cond.when,
      then: { decision, reason: outcome.reason ?? 'NONE', freeze: decision === 'DECLINE' && outcome.freeze },
      stop: outcome.stop === true,
      sure,
    };
  } catch {
    return { when: NEVER_MATCHES, then: { decision: 'HOLD', reason: 'NONE', freeze: false }, stop: false, sure: false };
  }
}

export async function compileRuleset(ruleset) {
  const def = ruleset?.default ?? { decision: 'APPROVE', reason: 'NONE' };
  const rules = (Array.isArray(ruleset?.rules) ? ruleset.rules : []).map((r) => {
    const read = readRule(r?.text);
    return { id: r?.id, priority: r?.priority, enabled: r?.enabled, when: read.when, then: read.then, stop: read.stop };
  });
  return { default: def, rules };
}
