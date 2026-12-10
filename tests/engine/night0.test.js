// The full practice night (tests/fixtures/night_0.json) with the hand-compiled rules from
// the Rule Language PDF, page 8. Every reply must equal the expected one except the explanation text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNight } from '../../src/engine/index.js';
import { leaf, rule, ruleset } from './helpers.js';

const night0 = JSON.parse(readFileSync(new URL('../fixtures/night_0.json', import.meta.url), 'utf8'));

const atoDecline = rule('R-ATO-02', 10, {
  all: [
    leaf('f.mins_since_sim_swap', 'lte', 60),
    leaf('counterparty.is_new', 'eq', true),
    { any: [leaf('event.amount', 'gte', 50000), leaf('f.out_count_10m', 'gte', 1)] },
  ],
}, 'DECLINE', 'ACCOUNT_TAKEOVER', { freeze: true, stop: true });

const atoHold = rule('R-ATO-03', 20, {
  all: [leaf('f.failed_logins_45m', 'gte', 2), leaf('f.mins_since_sim_swap', 'lte', 60)],
}, 'HOLD', 'ACCOUNT_TAKEOVER');

const R1 = ruleset([atoDecline]);
const R2 = ruleset([atoDecline, atoHold]);

test('practice night: every reply matches except the explanation text', () => {
  let night = null;
  const deliveries = [...night0.deliveries].sort((a, b) => a.event.seq - b.event.seq);
  for (const { event, body } of deliveries) {
    if (event.type === 'SESSION_START') {
      night = createNight(event.config);
      night.setRules(R1);
      continue;
    }
    if (event.type === 'RULES_UPDATE') {
      night.setRules(R2);
      continue;
    }
    const reply = night.process(event);
    const { explanation: expectedExplanation, ...expected } = body;
    const { explanation, ...actual } = reply;
    assert.deepEqual(actual, expected, `seq ${event.seq}`);
    assert.equal(typeof explanation === 'string', typeof expectedExplanation === 'string', `explanation, seq ${event.seq}`);
    if (expectedExplanation !== undefined) assert.ok(explanation.length > 0);
  }
});

test('practice night: the held transfer explains itself', () => {
  const night = createNight(night0.deliveries[0].event.config);
  night.setRules(R2);
  const events = night0.deliveries.map((d) => d.event).filter((e) => e.seq >= 2 && e.seq <= 6)
    .sort((a, b) => a.seq - b.seq).filter((e) => e.type !== 'RULES_UPDATE');
  const replies = events.map((e) => night.process(e));
  const last = replies[replies.length - 1];
  assert.match(last.explanation, /^HOLD by R-ATO-03 \(ACCOUNT_TAKEOVER\); facts: f\.mins_since_sim_swap=15/);
});
