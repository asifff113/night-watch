// Backup rule reader: asks Gemini to turn rule text into a compiled rule, then checks the answer.
// A rule whose answer fails any check is left out of the result. Nothing here ever throws.
import { BUILT_INS, EVENT_FIELDS, FEATURES } from '../shared/keywords.js';
import { buildSystemPrompt, buildUserPrompt, DECISIONS, REASONS } from './gemini-prompt.js';

const API_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
// Chosen by testing (tests/rules/gemini-check.mjs): the 3.7 and 3.8 flash models answered 503 "high demand" every time.
export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const MAX_PER_RULE_REQUESTS = 5;

const FACTS = new Set([...EVENT_FIELDS, ...BUILT_INS, ...Object.keys(FEATURES), 'UNDEFINED']);
const OPERATORS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any', 'is_missing']);
const MAX_DEPTH = 8;
// Thresholds that are part of a keyword's meaning, so the text may say them without a value.
const KEYWORD_NUMBERS = { 'f.dev_big_60m': [10000], 'f.small_card_10m': [100] };

// ---------- asking Gemini ----------

function thinkingConfigFor(model) {
  if (/^gemini-2\.5/.test(model)) return { thinkingBudget: 0 };
  // Found by testing: the flash models reject "minimal", the lite model accepts it.
  return { thinkingLevel: /lite/.test(model) ? 'minimal' : 'low' };
}

function buildRequestBody(rules, model) {
  return {
    systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
    contents: [{ role: 'user', parts: [{ text: buildUserPrompt(rules) }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      thinkingConfig: thinkingConfigFor(model),
    },
  };
}

function answerText(json) {
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  return parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
}

function listCompiledRules(answer) {
  if (Array.isArray(answer)) return answer;
  if (Array.isArray(answer?.rules)) return answer.rules;
  return answer && typeof answer === 'object' ? [answer] : [];
}

// One request for a group of rules. Returns the raw compiled rules the model wrote (unchecked).
async function askGemini(group, { apiKey, model, signal, onCall }) {
  const started = Date.now();
  const report = (status, extra = {}) =>
    onCall?.({ status, ms: Date.now() - started, ids: group.map((r) => r.id), ...extra });
  try {
    const response = await fetch(`${API_URL}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(buildRequestBody(group, model)),
      signal,
    });
    if (!response.ok) {
      report(response.status, { detail: String(await response.text?.() ?? '').slice(0, 300) });
      return [];
    }
    const compiled = listCompiledRules(JSON.parse(answerText(await response.json())));
    report(response.status);
    return compiled;
  } catch (error) {
    report(0, { error: error?.name ?? 'Error' });
    return [];
  }
}

// ---------- checking an answer ----------

const isScalar = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const isWholeNumber = (v) => typeof v === 'number' && Number.isInteger(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkValue(op, value) {
  if (op === 'is_missing') return true;
  if (['gt', 'gte', 'lt', 'lte'].includes(op)) return isWholeNumber(value);
  if (op === 'contains_any') return Array.isArray(value) && value.every((v) => typeof v === 'string');
  if (op === 'in' || op === 'not_in') return Array.isArray(value) && value.every(isScalar);
  return isScalar(value);
}

function hasOnlyWholeNumbers(value) {
  const items = Array.isArray(value) ? value : [value];
  return items.every((v) => typeof v !== 'number' || Number.isInteger(v));
}

// Walks a condition. Collects the facts and values it uses. Returns false when it is malformed.
function walkCondition(node, depth, found) {
  if (!isObject(node) || depth > MAX_DEPTH) return false;
  const keys = Object.keys(node);
  if (keys.length === 1 && (keys[0] === 'all' || keys[0] === 'any')) {
    return Array.isArray(node[keys[0]]) && node[keys[0]].every((c) => walkCondition(c, depth + 1, found));
  }
  if (keys.length === 1 && keys[0] === 'not') return walkCondition(node.not, depth + 1, found);
  return walkLeaf(node, found);
}

function walkLeaf(leaf, found) {
  const { fact, op } = leaf;
  if (!Object.keys(leaf).every((k) => k === 'fact' || k === 'op' || k === 'value')) return false;
  if (!FACTS.has(fact) || !OPERATORS.has(op)) return false;
  const value = op === 'is_missing' ? null : leaf.value;
  if (!checkValue(op, value) || !hasOnlyWholeNumbers(value)) return false;
  leaf.value = value;
  found.facts.push(fact);
  for (const v of Array.isArray(value) ? value : [value]) found.values.push(v);
  return true;
}

// Numbers as written in a text, ignoring quoted strings. "50,000" and "50000" are the same number.
function numbersIn(text) {
  const matches = text.match(/(?:(?<!\w)-)?(?:\d{1,3}(?:,\d{3})+|\d+)/g) ?? [];
  return matches.map((m) => Number(m.replaceAll(',', '')));
}

function quotedStringsIn(text) {
  const found = [];
  for (const m of text.matchAll(/"([^"]*)"|“([^”]*)”/g)) found.push(m[1] ?? m[2]);
  return found;
}

function withoutQuotes(text) {
  return text.replace(/"[^"]*"|“[^”]*”/g, ' ');
}

function windowOf(fact) {
  const m = /_(\d+)m(_inc)?$/.exec(fact);
  return m ? [Number(m[1])] : [];
}

function numbersOfferedByAnswer(found) {
  const offered = new Set();
  for (const v of found.values) {
    if (typeof v === 'number') offered.add(v);
    if (typeof v === 'string') numbersIn(v).forEach((n) => offered.add(n));
  }
  for (const fact of found.facts) {
    windowOf(fact).forEach((n) => offered.add(n));
    (KEYWORD_NUMBERS[fact] ?? []).forEach((n) => offered.add(n));
  }
  return offered;
}

function textMatchesAnswer(text, found) {
  const stringValues = new Set(found.values.filter((v) => typeof v === 'string'));
  if (!quotedStringsIn(text).every((s) => stringValues.has(s))) return false;
  if (found.facts.includes('UNDEFINED')) return true; // an undefined window has nowhere to be written
  const textNumbers = numbersIn(withoutQuotes(text));
  const offered = numbersOfferedByAnswer(found);
  const valueNumbers = found.values.filter((v) => typeof v === 'number');
  return textNumbers.every((n) => offered.has(n)) && valueNumbers.every((n) => textNumbers.includes(n));
}

function checkOutcome(then, stop) {
  if (!isObject(then) || typeof stop !== 'boolean') return false;
  if (!DECISIONS.includes(then.decision) || !REASONS.includes(then.reason)) return false;
  const freeze = then.freeze ?? false;
  return typeof freeze === 'boolean' && (!freeze || then.decision === 'DECLINE');
}

// Returns the accepted rule { when, then: { decision, reason, freeze }, stop }, or null.
export function checkCompiledRule(compiled, text) {
  if (!isObject(compiled) || typeof text !== 'string') return null;
  if (!checkOutcome(compiled.then, compiled.stop)) return null;
  const found = { facts: [], values: [] };
  if (!walkCondition(compiled.when, 1, found)) return null;
  if (!textMatchesAnswer(text, found)) return null;
  const { decision, reason } = compiled.then;
  return { when: compiled.when, then: { decision, reason, freeze: compiled.then.freeze ?? false }, stop: compiled.stop };
}

// ---------- the public function ----------

function acceptAnswers(group, compiledRules, result) {
  for (const compiled of compiledRules) {
    const rule = group.find((r) => r.id === compiled?.id);
    const accepted = rule && checkCompiledRule(compiled, rule.text);
    if (accepted) result.set(rule.id, accepted);
  }
}

// rules: [{ id, priority, enabled, text }]. Returns Map<ruleId, { when, then, stop }> of the rules it could read.
export async function readRulesWithGemini(rules, options = {}) {
  const result = new Map();
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || !Array.isArray(rules) || rules.length === 0) return result;
    // One request per rule is fastest, but the free tier allows only 5 requests a minute: bigger rulesets go in one.
    const { timeoutMs = 4500, perRule = rules.length <= MAX_PER_RULE_REQUESTS, onCall } = options;
    const model = options.model || process.env.GEMINI_MODEL || DEFAULT_MODEL;
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); });
    const groups = perRule ? rules.map((r) => [r]) : [rules];
    let open = true;
    const work = Promise.all(groups.map((group) => (async () => {
      const compiled = await askGemini(group, { apiKey, model, signal: controller.signal, onCall });
      if (open) acceptAnswers(group, compiled, result);
    })().catch(() => {})));
    await Promise.race([work, deadline]);
    open = false;
    clearTimeout(timer);
    controller.abort();
  } catch {
    // Return what is ready.
  }
  return new Map(result);
}
