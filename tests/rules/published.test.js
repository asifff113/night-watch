import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileRuleset, readRule } from '../../src/rules/index.js';

const night0 = JSON.parse(readFileSync(new URL('../fixtures/night_0.json', import.meta.url), 'utf8').replace(/^﻿/, ''));

// The three published rule texts and what page 8 of the Rule Language says they mean.
const ATO_02 = {
  id: 'R-ATO-02',
  when: { all: [
    { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
    { fact: 'counterparty.is_new', op: 'eq', value: true },
    { any: [{ fact: 'event.amount', op: 'gte', value: 50000 }, { fact: 'f.out_count_10m', op: 'gte', value: 1 }] },
  ] },
  then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true },
  stop: true,
};
const ATO_03 = {
  id: 'R-ATO-03',
  when: { all: [
    { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
    { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
  ] },
  then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false },
  stop: false,
};

function rulesetsOf(node, found = []) {
  if (node && typeof node === 'object') {
    if (node.rules && Array.isArray(node.rules.rules)) found.push(node.rules);
    for (const key of Object.keys(node)) rulesetsOf(node[key], found);
  }
  return found;
}

test('the published rule texts compile exactly as on page 8', async () => {
  const [r1, r2] = rulesetsOf(night0);
  const compiled1 = await compileRuleset(r1);
  const compiled2 = await compileRuleset(r2);
  const strip = (r) => ({ id: r.id, when: r.when, then: r.then, stop: r.stop });
  assert.deepEqual(strip(compiled1.rules[0]), ATO_02);
  assert.deepEqual(strip(compiled2.rules[0]), ATO_02);
  assert.deepEqual(strip(compiled2.rules[1]), ATO_03);
});

test('odd wording never throws', () => {
  for (const text of ['', null, undefined, 'banana', '"""', 'decline it']) {
    const rule = readRule(text);
    assert.ok(rule.when && rule.then);
  }
});

test('parentheses keep nested conditions together and a historical success filter stays inside the feature', () => {
  const { when, sure } = readRule(
    'When either (both the amount is 50000 or more and the place where this event was made is exactly the customer\'s usual city or district is equal to false) '
    + 'or (the number of earlier logins whose success equals false of the same customer in the 20 minutes before this one is at least 3), hold it as an account takeover and keep checking the rest.',
  );
  assert.equal(sure, true);
  assert.deepEqual(when, { any: [
    { all: [
      { fact: 'event.amount', op: 'gte', value: 50000 },
      { fact: 'txn.geo_is_home', op: 'eq', value: false },
    ] },
    { fact: 'f.failed_logins_20m', op: 'gte', value: 3 },
  ] });
});

test('a window that counts the current transfer uses the inclusive sender feature', () => {
  const { when, sure } = readRule(
    'When the number of different sending accounts among earlier transfers of the same payee account during the 30 minutes before this event '
    + '(both ends of the window included, with this event counting too if it qualifies) is at least 4, decline it as mule activity and keep checking the rest.',
  );
  assert.equal(sure, true);
  assert.deepEqual(when, { fact: 'f.cp_senders_30m', op: 'gte', value: 4 });
});
