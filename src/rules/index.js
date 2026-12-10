// Reader B: reads a spoken fraud rule, one single condition at a time (leaf-first).
//   prepare -> cut out the outcome -> find each single condition -> parse the grouping words.

import { prepare } from './prepare.js';
import { cutOutcome } from './outcome.js';
import { readCondition } from './skeleton.js';
import { readRulesWithGemini } from './gemini.js';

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

// Rules our own reader is not sure about are sent to Gemini in one call (at most 4.5 seconds).
// Whatever Gemini returns replaces our guess; anything else keeps our guess.
async function askGeminiAbout(unsure) {
  if (unsure.length === 0) return new Map();
  try {
    const answers = await Promise.race([
      readRulesWithGemini(unsure, { timeoutMs: 4500 }),
      new Promise((resolve) => setTimeout(() => resolve(new Map()), 5000).unref?.()),
    ]);
    return answers instanceof Map ? answers : new Map();
  } catch {
    return new Map();
  }
}

export async function compileRuleset(ruleset) {
  const def = ruleset?.default ?? { decision: 'APPROVE', reason: 'NONE' };
  const raw = Array.isArray(ruleset?.rules) ? ruleset.rules : [];
  const reads = raw.map((r) => readRule(r?.text));
  const unsure = raw.filter((r, i) => !reads[i].sure && r?.enabled !== false);
  const answers = await askGeminiAbout(unsure);
  const rules = raw.map((r, i) => {
    const read = answers.get(r?.id) ?? reads[i];
    return { id: r?.id, priority: r?.priority, enabled: r?.enabled, when: read.when, then: read.then, stop: read.stop };
  });
  return { default: def, rules };
}
