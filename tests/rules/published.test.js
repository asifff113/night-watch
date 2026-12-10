// The rules printed in the Rule Language PDF (page 8) must compile to exactly the JSON printed there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileRuleset } from '../../src/rules/index.js';

process.env.NW_RULES_QUIET = '1';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/night_0.json', import.meta.url), 'utf8'));
const rulesetAt = (seq) => {
  const e = fixture.deliveries.map((d) => d.event).find((x) => x.seq === seq);
  return e.config ? e.config.rules : e.rules;
};

const ATO_02 = {
  id: 'R-ATO-02',
  priority: 10,
  enabled: true,
  when: {
    all: [
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
      { fact: 'counterparty.is_new', op: 'eq', value: true },
      { any: [{ fact: 'event.amount', op: 'gte', value: 50000 }, { fact: 'f.out_count_10m', op: 'gte', value: 1 }] },
    ],
  },
  then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true },
  stop: true,
};
const ATO_03 = {
  id: 'R-ATO-03',
  priority: 20,
  enabled: true,
  when: {
    all: [
      { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
    ],
  },
  then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false },
  stop: false,
};

test('seq 1 text compiles to the published R-ATO-02', async () => {
  const out = await compileRuleset(rulesetAt(1));
  assert.deepEqual(out.rules, [ATO_02]);
  assert.deepEqual(out.default, { decision: 'APPROVE', reason: 'NONE' });
});

test('seq 5 texts compile to the published R-ATO-02 and R-ATO-03', async () => {
  const out = await compileRuleset(rulesetAt(5));
  assert.deepEqual(out.rules, [ATO_02, ATO_03]);
});
