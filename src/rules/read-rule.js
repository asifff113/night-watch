// Reading one rule: prepare -> outcome -> logic -> leaves -> accounting.

import { prepare } from './prepare.js';
import { extractOutcome, cleanGlue } from './outcome.js';
import { parseLogic, protectText } from './logic.js';
import { readLeaf } from './leaf.js';

const CONTEXT_SENTENCE = /^(?:count|look at|consider|take|measure|compute|think about|looking at|check|start with|begin with|using)\b/;

// "When they are," / "If all three hold," / "Both parts have to hold." only repeat the condition
const RECAP_WORDS = new Set(
  'when if once they that it all both three two four five six these those parts things of have has to hold holds are is true met so match matches apply applies the conditions whole together and then in case do does be being must every each one them this'.split(' '),
);
function isRecap(s) {
  if (/[0-9]|QV/.test(s)) return false;
  const words = s.match(/[a-z]+/g) || [];
  return words.length > 0 && words.every((w) => RECAP_WORDS.has(w));
}

function splitSentences(rest) {
  return rest
    .split(/\s*\.\s+|\s*\.$/)
    .map((s) => cleanGlue(s))
    .filter((s) => s && !isRecap(s));
}

function buildCondition(node, env, state) {
  if (node.leaf !== undefined) {
    const r = readLeaf(node.leaf, {
      quotes: env.quotes,
      ctx: node.ctx,
      sentenceCtx: env.sentenceCtx,
      prevText: state.prevText,
    });
    state.prevText = node.leaf;
    for (const p of r.problems) state.problems.push(`${node.leaf} -> ${p}`);
    return r.cond;
  }
  if (node.not) return { not: buildCondition(node.not, env, state) };
  if (node.all) return { all: node.all.map((n) => buildCondition(n, env, state)) };
  return { any: node.any.map((n) => buildCondition(n, env, state)) };
}

export function readRule(text) {
  const problems = [];
  const prepared = prepare(text);
  const outcome = extractOutcome(prepared.text);
  if (!outcome.decision) problems.push('no decision found');

  const sentences = splitSentences(outcome.rest);
  const sentenceCtx = [];
  const condSentences = [];
  for (const s of sentences) {
    if (CONTEXT_SENTENCE.test(s) && sentences.length > 1) sentenceCtx.push(protectText(s.replace(CONTEXT_SENTENCE, '')));
    else condSentences.push(s);
  }
  const condText = condSentences.join(' . ');
  const { tree, leftovers } = parseLogic(condText);
  if (leftovers.length) problems.push(`unread tokens: ${leftovers.join(' ')}`);

  const state = { problems, prevText: null };
  const when = condText ? buildCondition(tree, { quotes: prepared.quotes, sentenceCtx }, state) : { all: [] };
  if (!condText) problems.push('no condition found');

  const decision = outcome.decision || 'HOLD';
  const then = { decision, reason: outcome.reason || 'NONE', freeze: Boolean(outcome.freeze) };
  return { when, then, stop: Boolean(outcome.stop), unsure: problems.length > 0, problems };
}
