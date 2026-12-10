// compileRuleset: shape, order, never throwing, speed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileRuleset } from '../../src/rules/index.js';
import { cases } from './own-cases.js';

process.env.NW_RULES_QUIET = '1';

test('rules come out sorted by priority then id, with the default kept', async () => {
  const out = await compileRuleset({
    version: 'V',
    default: { decision: 'HOLD', reason: 'NONE' },
    rules: [
      { id: 'B', priority: 5, enabled: true, text: 'If the amount is at least 5 Taka, approve it with no fraud reason and keep checking the rest.' },
      { id: 'A', priority: 5, enabled: false, text: 'If the amount is at least 6 Taka, decline it as card testing and don\'t check any further rules.' },
      { id: 'C', priority: 1, enabled: true, text: 'If the amount is at least 7 Taka, hold it as mule activity and keep checking the rest.' },
    ],
  });
  assert.deepEqual(out.default, { decision: 'HOLD', reason: 'NONE' });
  assert.deepEqual(out.rules.map((r) => r.id), ['C', 'A', 'B']);
  assert.equal(out.rules[1].enabled, false);
  assert.deepEqual(out.rules[1].then, { decision: 'DECLINE', reason: 'CARD_TESTING', freeze: false });
  assert.equal(out.rules[1].stop, true);
});

test('odd wording never throws', async () => {
  const weird = ['', 'banana', '"""', 'If if if and or both either', '(((', 'decline decline hold approve', null, 12345, 'ꦲꦤꦕꦫꦏ'];
  const out = await compileRuleset({ rules: weird.map((text, i) => ({ id: `W${i}`, priority: i, enabled: true, text })) });
  assert.equal(out.rules.length, weird.length);
  for (const r of out.rules) assert.ok(r.when && r.then && typeof r.stop === 'boolean');
});

test('a ruleset of 40 clear rules compiles in under 50 ms', async () => {
  const rules = cases.slice(0, 40).map((c, i) => ({ id: `R${i}`, priority: i, enabled: true, text: c.text }));
  const started = performance.now();
  await compileRuleset({ default: { decision: 'APPROVE', reason: 'NONE' }, rules });
  const ms = performance.now() - started;
  assert.ok(ms < 50, `took ${ms.toFixed(1)} ms`);
});
