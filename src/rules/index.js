// src/rules: English rule text -> exact compiled rule.
//   compileRuleset(ruleset) -> { default, rules: [ { id, priority, enabled, when, then, stop } ] }
// Never throws because of odd wording: a best-effort rule costs less than a 422.

import { readRule } from './read-rule.js';
import { cleanAnswer } from './validate.js';

const DEFAULT_DECISION = { decision: 'APPROVE', reason: 'NONE' };
const GEMINI_TIMEOUT_MS = 4500;

function log(message) {
  if (!process.env.NW_RULES_QUIET) console.warn(`[rules] ${message}`);
}

function safeRead(rule) {
  try {
    return readRule(String(rule.text ?? ''));
  } catch (err) {
    return {
      when: { all: [] },
      then: { decision: 'HOLD', reason: 'NONE', freeze: false },
      stop: false,
      unsure: true,
      problems: [`reader crashed: ${err.message}`],
    };
  }
}

// Ask the backup reader (src/rules/gemini.js, owned by someone else) about the unsure rules.
async function askBackup(unsure) {
  try {
    const mod = await import('./gemini.js');
    const reader = mod.readRulesWithGemini;
    if (typeof reader !== 'function') return new Map();
    const answers = await reader(
      unsure.map(({ rule, read }) => ({ id: rule.id, text: rule.text, draft: { when: read.when, then: read.then, stop: read.stop } })),
      { timeoutMs: GEMINI_TIMEOUT_MS },
    );
    return answers instanceof Map ? answers : new Map();
  } catch (err) {
    log(`backup reader not used: ${err?.message ?? err}`);
    return new Map();
  }
}

export async function compileRuleset(ruleset) {
  const source = Array.isArray(ruleset?.rules) ? ruleset.rules : [];
  const reads = source.map((rule) => ({ rule, read: safeRead(rule) }));

  const unsure = reads.filter((r) => r.read.unsure);
  for (const { rule, read } of unsure) log(`unsure about ${rule.id}: ${read.problems.join(' | ')}`);

  if (unsure.length > 0) {
    const answers = await askBackup(unsure);
    for (const item of unsure) {
      const better = cleanAnswer(answers.get(item.rule.id));
      if (better) item.read = { ...better, unsure: false, problems: [] };
    }
  }

  const rules = reads.map(({ rule, read }) => ({
    id: rule.id,
    priority: rule.priority,
    enabled: rule.enabled !== false,
    when: read.when,
    then: read.then,
    stop: read.stop,
  }));
  rules.sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const d = ruleset?.default;
  return {
    default: d && d.decision ? { decision: d.decision, reason: d.reason ?? 'NONE' } : DEFAULT_DECISION,
    rules,
  };
}
