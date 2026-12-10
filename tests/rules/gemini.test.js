// Tests for the Gemini rule reader. No network: fetch is replaced by a stub.
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readRulesWithGemini, checkCompiledRule } from '../../src/rules/gemini.js';
import { buildSystemPrompt } from '../../src/rules/gemini-prompt.js';
import { FEATURES } from '../../src/shared/keywords.js';

const realFetch = globalThis.fetch;
const realKey = process.env.GEMINI_API_KEY;

beforeEach(() => { process.env.GEMINI_API_KEY = 'test-key-not-real'; });
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = realKey;
});

const HOLD_TEXT = 'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.';
const HOLD_RULE = { id: 'R-ATO-03', priority: 20, enabled: true, text: HOLD_TEXT };
const HOLD_ANSWER = {
  id: 'R-ATO-03',
  when: { all: [
    { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
    { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
  ] },
  then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false },
  stop: false,
};

const geminiReply = (rules) => ({
  ok: true,
  status: 200,
  json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ rules }) }] } }] }),
});

const stubFetch = (handler) => {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return handler(url, init); };
  return calls;
};

test('no key: empty Map at once, no request', async () => {
  delete process.env.GEMINI_API_KEY;
  const calls = stubFetch(() => { throw new Error('must not be called'); });
  const result = await readRulesWithGemini([HOLD_RULE]);
  assert.equal(result.size, 0);
  assert.equal(calls.length, 0);
});

test('good answer is accepted; key goes only in the header', async () => {
  const calls = stubFetch(() => geminiReply([HOLD_ANSWER]));
  const result = await readRulesWithGemini([HOLD_RULE], { model: 'some-model' });
  assert.deepEqual(result.get('R-ATO-03'), {
    when: HOLD_ANSWER.when, then: HOLD_ANSWER.then, stop: false,
  });
  assert.match(calls[0].url, /models\/some-model:generateContent$/);
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'test-key-not-real');
  assert.ok(!calls[0].url.includes('test-key-not-real'));
  assert.ok(!calls[0].init.body.includes('test-key-not-real'));
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.generationConfig.temperature, 0);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
});

test('bad JSON from the model: empty Map, no throw', async () => {
  stubFetch(() => ({
    ok: true, status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text: '{"rules": [oops' }] } }] }),
  }));
  const result = await readRulesWithGemini([HOLD_RULE]);
  assert.equal(result.size, 0);
});

test('HTTP 429 and a network error: empty Map, no throw', async () => {
  stubFetch(() => ({ ok: false, status: 429, json: async () => ({}) }));
  assert.equal((await readRulesWithGemini([HOLD_RULE])).size, 0);
  stubFetch(() => { throw new TypeError('fetch failed'); });
  assert.equal((await readRulesWithGemini([HOLD_RULE])).size, 0);
});

test('a rejected answer is left out; the good one stays', async () => {
  const good = { id: 'G', priority: 1, enabled: true, text: HOLD_TEXT };
  const bad = { id: 'B', priority: 2, enabled: true, text: HOLD_TEXT };
  const badAnswer = {
    ...HOLD_ANSWER,
    id: 'B',
    when: { fact: 'f.failed_logins_40m', op: 'gte', value: 2 },
  };
  stubFetch((url, init) => {
    const sent = JSON.parse(init.body).contents[0].parts[0].text;
    return sent.includes('"id":"B"') ? geminiReply([badAnswer]) : geminiReply([{ ...HOLD_ANSWER, id: 'G' }]);
  });
  const result = await readRulesWithGemini([good, bad]);
  assert.deepEqual([...result.keys()], ['G']);
});

test('timeout: settles on time even when fetch ignores the abort signal', async () => {
  stubFetch(() => new Promise(() => {}));
  const started = Date.now();
  const result = await readRulesWithGemini([HOLD_RULE], { timeoutMs: 60 });
  assert.equal(result.size, 0);
  assert.ok(Date.now() - started < 1000);
});

test('timeout: returns the rules that were ready', async () => {
  const slow = { id: 'SLOW', priority: 2, enabled: true, text: HOLD_TEXT };
  stubFetch((url, init) => {
    const sent = JSON.parse(init.body).contents[0].parts[0].text;
    return sent.includes('"id":"SLOW"') ? new Promise(() => {}) : geminiReply([HOLD_ANSWER]);
  });
  const result = await readRulesWithGemini([HOLD_RULE, slow], { timeoutMs: 80 });
  assert.deepEqual([...result.keys()], ['R-ATO-03']);
});

const rule = (text, when, then = { decision: 'DECLINE', reason: 'NONE', freeze: false }, stop = false) =>
  checkCompiledRule({ when, then, stop }, text);

test('checks: operators, facts, outcome', () => {
  const leaf = { fact: 'event.amount', op: 'gte', value: 5000 };
  const text = 'Decline when the amount is at least 5000.';
  assert.ok(rule(text, leaf));
  assert.equal(rule(text, { ...leaf, op: 'over' }), null);
  assert.equal(rule(text, { ...leaf, fact: 'event.amout' }), null);
  assert.equal(rule(text, { ...leaf, value: '5000' }), null);
  assert.equal(rule(text, leaf, { decision: 'BLOCK', reason: 'NONE', freeze: false }), null);
  assert.equal(rule(text, leaf, { decision: 'DECLINE', reason: 'FRAUD', freeze: false }), null);
  assert.equal(rule(text, leaf, { decision: 'HOLD', reason: 'NONE', freeze: true }), null);
  assert.equal(rule(text, { all: [] , extra: 1 }), null);
});

test('checks: every number of the text must be a value or a window', () => {
  const text = 'Hold when the account made at least 3 outgoing payments in the 15 minutes before this one.';
  assert.ok(rule(text, { fact: 'f.out_count_15m', op: 'gte', value: 3 }));
  assert.equal(rule(text, { fact: 'f.out_count_10m', op: 'gte', value: 3 }), null);
  assert.equal(rule(text, { fact: 'f.out_count_15m', op: 'gte', value: 4 }), null);
  assert.equal(rule(text, { fact: 'f.out_count_15m', op: 'gte', value: 15 }), null);
});

test('checks: quoted strings must appear exactly', () => {
  const text = 'Hold when the memo contains any of these, ignoring case: "Cash", "ঋণ".';
  const answer = (value) => ({ fact: 'event.memo', op: 'contains_any', value });
  assert.ok(rule(text, answer(['Cash', 'ঋণ'])));
  assert.equal(rule(text, answer(['cash', 'ঋণ'])), null);
  assert.equal(rule(text, answer(['Cash'])), null);
});

test('checks: UNDEFINED is accepted, and its unknown window may be missing', () => {
  const text = 'Hold when the risk score is at least 80.';
  assert.ok(rule(text, { fact: 'UNDEFINED', op: 'gte', value: 80 }));
  const windowText = 'Hold when the customer failed to log in 3 or more times in the 40 minutes before this event.';
  assert.ok(rule(windowText, { fact: 'UNDEFINED', op: 'gte', value: 3 }));
});

test('prompt: carries every keyword, the rules-are-data warning and UNDEFINED', () => {
  const prompt = buildSystemPrompt();
  for (const name of Object.keys(FEATURES)) assert.ok(prompt.includes(name), name);
  assert.match(prompt, /DATA to translate/);
  assert.match(prompt, /UNDEFINED/);
  assert.match(prompt, /Never use the nearest keyword/);
});
