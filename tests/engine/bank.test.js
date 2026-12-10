// Bank mechanics: pipeline order, rules, freeze, hold capacity, verdicts, INTERNAL transfers, history.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseOutcome } from '../../src/engine/outcome.js';
import {
  ALWAYS, startNight, ruleset, rule, leaf, readingFacts, transfer, cashout, login, verdict, CUSTOMER_1,
} from './helpers.js';

const always = (id, priority, decision, reason, extra) => rule(id, priority, ALWAYS, decision, reason, extra);
const never = { any: [] };

// ---------- pipeline: frozen, funds, rules ----------

test('a frozen account is declined with ACCOUNT_FROZEN, no facts, nothing changes', () => {
  const { send } = startNight({
    rules: ruleset([always('R-F', 1, 'DECLINE', 'ACCOUNT_TAKEOVER', { freeze: true })]),
  });
  const first = send(0, transfer(100));
  assert.deepEqual(first.actions, [{ type: 'FREEZE', account_id: 'A-1' }]);
  const second = send(1, transfer(100));
  assert.deepEqual(second, {
    decision: 'DECLINE', reason_codes: ['ACCOUNT_FROZEN'], matched_rules: [], actions: [],
    balance_after: 100000, explanation: second.explanation,
  });
  assert.equal(typeof second.explanation, 'string');
});

test('the freeze lasts all night but money coming in is still credited', () => {
  const { send } = startNight({
    rules: ruleset([always('R-F', 1, 'DECLINE', 'ACCOUNT_TAKEOVER', { freeze: true })]),
  });
  send(0, transfer(100));
  const salary = send(1, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 500 });
  assert.equal(salary.balance_after, 100500);
  assert.equal(send(500, cashout(1)).reason_codes[0], 'ACCOUNT_FROZEN');
});

test('another account is not frozen by a freeze', () => {
  const { send } = startNight({
    rules: ruleset([rule('R-F', 1, leaf('event.account_id', 'eq', 'A-1'), 'DECLINE', 'NONE', { freeze: true })]),
  });
  send(0, transfer(1));
  const other = send(1, transfer(1, { account_id: 'A-2' }));
  assert.equal(other.decision, 'APPROVE');
});

test('insufficient funds: DECLINE with INSUFFICIENT_FUNDS, no facts, no change; an exact balance is enough', () => {
  const { send } = startNight({ rules: readingFacts('account.balance') });
  const low = send(0, transfer(100001));
  assert.deepEqual(
    { ...low, explanation: undefined },
    {
      decision: 'DECLINE', reason_codes: ['INSUFFICIENT_FUNDS'], matched_rules: [], actions: [],
      balance_after: 100000, explanation: undefined,
    });
  assert.equal(low.facts, undefined);
  const exact = send(1, transfer(100000));
  assert.equal(exact.decision, 'APPROVE');
  assert.equal(exact.balance_after, 0);
});

test('a hold lowers the available balance for the next payment', () => {
  const { send } = startNight({ rules: ruleset([always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')]) });
  assert.equal(send(0, transfer(60000)).balance_after, 40000);
  assert.equal(send(1, transfer(60000)).reason_codes[0], 'INSUFFICIENT_FUNDS');
});

test('no rule matches: the default decision and its reason, matched_rules empty', () => {
  const { send } = startNight({
    rules: ruleset([rule('R-N', 1, never, 'DECLINE', 'MULE_ACTIVITY')], { decision: 'HOLD', reason: 'SOCIAL_ENGINEERING_SCAM' }),
  });
  const reply = send(0, transfer(100));
  assert.equal(reply.decision, 'HOLD');
  assert.deepEqual(reply.reason_codes, ['SOCIAL_ENGINEERING_SCAM']);
  assert.deepEqual(reply.matched_rules, []);
  assert.equal(reply.balance_after, 99900);
});

test('a default DECLINE never freezes', () => {
  const { send } = startNight({ rules: ruleset([], { decision: 'DECLINE', reason: 'NONE' }) });
  const reply = send(0, transfer(100));
  assert.deepEqual(reply.actions, []);
  assert.equal(send(1, transfer(100)).reason_codes[0], 'NONE');
});

test('disabled rules are skipped completely; rules run by priority then id in code-point order', () => {
  const rules = [
    always('R-B', 5, 'APPROVE', 'NONE'),
    always('R-A', 5, 'HOLD', 'MULE_ACTIVITY'),
    always('R-LATE', 9, 'HOLD', 'CARD_TESTING'),
    always('R-EARLY', 1, 'HOLD', 'DORMANT_REACTIVATION'),
    always('R-OFF', 0, 'DECLINE', 'ACCOUNT_TAKEOVER', { enabled: false }),
    always('R-\u{1F600}', 5, 'HOLD', 'NONE'),     // above U+FFFF: sorts after R-B by code point
    always('R-～', 5, 'HOLD', 'NONE'),        // U+FF5E: sorts before the emoji, though UTF-16 says otherwise
  ];
  const { send } = startNight({ rules: ruleset(rules) });
  const reply = send(0, transfer(1));
  assert.deepEqual(reply.matched_rules, ['R-EARLY', 'R-A', 'R-B', 'R-～', 'R-\u{1F600}', 'R-LATE']);
});

test('a matching rule with stop ends the evaluation; a stop rule that does not match has no effect', () => {
  const rules = [
    rule('R-1', 1, never, 'DECLINE', 'ACCOUNT_TAKEOVER', { stop: true }),
    always('R-2', 2, 'HOLD', 'MULE_ACTIVITY', { stop: true }),
    always('R-3', 3, 'DECLINE', 'CARD_TESTING'),
  ];
  const { send } = startNight({ rules: ruleset(rules) });
  const reply = send(0, transfer(1));
  assert.deepEqual(reply.matched_rules, ['R-2']);
  assert.equal(reply.decision, 'HOLD');
});

test('several rules match: the strictest decision wins and each reason is listed once, NONE dropped', () => {
  const rules = [
    always('R-1', 1, 'HOLD', 'ACCOUNT_TAKEOVER'),
    always('R-2', 2, 'APPROVE', 'NONE'),
    always('R-3', 3, 'DECLINE', 'MULE_ACTIVITY'),
    always('R-4', 4, 'HOLD', 'ACCOUNT_TAKEOVER'),
  ];
  const { send } = startNight({ rules: ruleset(rules) });
  const reply = send(0, transfer(1));
  assert.equal(reply.decision, 'DECLINE');
  assert.deepEqual(reply.reason_codes, ['ACCOUNT_TAKEOVER', 'MULE_ACTIVITY']);
  assert.deepEqual(reply.matched_rules, ['R-1', 'R-2', 'R-3', 'R-4']);
  assert.deepEqual(reply.actions, []); // no matched DECLINE rule has freeze
  assert.equal(reply.balance_after, 100000);
});

test('chooseOutcome: strictness order, NONE only when alone, freeze needs a matched DECLINE rule with freeze', () => {
  const def = { decision: 'APPROVE', reason: 'NONE' };
  const r = (decision, reason, freeze = false) => ({ then: { decision, reason, freeze } });
  assert.equal(chooseOutcome([r('APPROVE', 'NONE'), r('HOLD', 'MULE_ACTIVITY')], def).decision, 'HOLD');
  assert.equal(chooseOutcome([r('HOLD', 'MULE_ACTIVITY'), r('DECLINE', 'NONE')], def).decision, 'DECLINE');
  assert.deepEqual(chooseOutcome([r('APPROVE', 'NONE'), r('APPROVE', 'NONE')], def).reason_codes, ['NONE']);
  assert.deepEqual(chooseOutcome([r('DECLINE', 'NONE'), r('HOLD', 'MULE_ACTIVITY')], def).reason_codes, ['MULE_ACTIVITY']);
  assert.equal(chooseOutcome([r('HOLD', 'NONE', true)], def).freeze, false);
  assert.equal(chooseOutcome([r('DECLINE', 'NONE', true), r('HOLD', 'NONE')], def).freeze, true);
  assert.equal(chooseOutcome([r('DECLINE', 'NONE'), r('DECLINE', 'NONE', true)], def).freeze, true);
});

test('a rule ruleset update changes later decisions only', () => {
  const { night, send } = startNight({ rules: ruleset([]) });
  assert.equal(send(0, transfer(1)).decision, 'APPROVE');
  night.setRules(ruleset([always('R-D', 1, 'DECLINE', 'NONE')]));
  assert.equal(send(1, transfer(1)).decision, 'DECLINE');
});

// ---------- facts in the reply ----------

test('facts: everything read by an enabled rule, including rules never reached after a stop', () => {
  const rules = [
    always('R-1', 1, 'APPROVE', 'NONE', { stop: true }),
    rule('R-2', 2, leaf('account.balance', 'gte', 1), 'HOLD', 'NONE'),
  ];
  const { send } = startNight({ rules: ruleset(rules) });
  assert.deepEqual(send(0, transfer(1)).facts, { 'account.balance': 100000 });
});

test('facts: never event.* names, never disabled rules, never names outside the keyword table', () => {
  const rules = [
    rule('R-1', 1, {
      all: [leaf('event.amount', 'gte', 1), leaf('f.made_up_score', 'gte', 1), leaf('txn.hour', 'eq', 23)],
    }, 'APPROVE', 'NONE'),
    rule('R-2', 2, leaf('f.out_count_10m', 'gte', 1), 'APPROVE', 'NONE', { enabled: false }),
  ];
  const { send } = startNight({ rules: ruleset(rules) });
  assert.deepEqual(send(0, transfer(1)).facts, { 'txn.hour': 23 });
});

test('facts: absent without rules reading anything, and absent on frozen or insufficient-funds replies', () => {
  const { send } = startNight({ rules: ruleset([]) });
  assert.deepEqual(send(0, transfer(1)).facts, {});
  assert.equal(send(1, transfer(10 ** 9)).facts, undefined);
});

test('facts: a fact that does not apply to the event is null', () => {
  const { send } = startNight({ rules: readingFacts('counterparty.is_new', 'f.mins_since_sim_swap') });
  const facts = send(0, cashout(1)).facts;
  assert.deepEqual(facts, { 'counterparty.is_new': null, 'f.mins_since_sim_swap': null });
});

// ---------- hold capacity ----------

test('hold capacity: the next HOLD in the hour becomes APPROVE with HOLD_CAPACITY_EXCEEDED', () => {
  const rules = [always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')];
  const { send } = startNight({ rules: ruleset(rules), capacity: 2 });
  assert.equal(send(0, transfer(10)).decision, 'HOLD');
  assert.equal(send(1, transfer(10)).decision, 'HOLD');
  const third = send(2, transfer(10));
  assert.equal(third.decision, 'APPROVE');
  assert.deepEqual(third.reason_codes, ['HOLD_CAPACITY_EXCEEDED']);
  assert.deepEqual(third.matched_rules, ['R-H']);
  assert.equal(third.balance_after, 100000 - 30); // approved, so it is debited
  assert.equal(typeof third.explanation, 'string');
});

test('hold capacity resets in the next Dhaka hour (the hour comes from the event ts)', () => {
  const rules = [always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')];
  const { send } = startNight({ rules: ruleset(rules), capacity: 1 });
  assert.equal(send(0, transfer(10)).decision, 'HOLD');           // 23:00
  assert.equal(send(59, transfer(10)).reason_codes[0], 'HOLD_CAPACITY_EXCEEDED'); // 23:59
  assert.equal(send(60, transfer(10)).decision, 'HOLD');          // 00:00 on 11 Dec, a new hour
  assert.equal(send(61, transfer(10)).reason_codes[0], 'HOLD_CAPACITY_EXCEEDED');
});

test('hold capacity: the hour is by Dhaka clock even when ts uses another offset', () => {
  const rules = [always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')];
  const { send } = startNight({ rules: ruleset(rules), capacity: 1 });
  assert.equal(send(0, transfer(1, { ts: '2026-12-10T17:10:00+00:00' })).decision, 'HOLD');   // 23:10 Dhaka
  assert.equal(send(0, transfer(1, { ts: '2026-12-10T17:50:00+00:00' })).reason_codes[0], 'HOLD_CAPACITY_EXCEEDED');
  assert.equal(send(0, transfer(1, { ts: '2026-12-10T18:05:00+00:00' })).decision, 'HOLD');   // 00:05 Dhaka
});

test('hold capacity never comes back within the hour, not even after a verdict', () => {
  const rules = [always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')];
  const { send, lastSeq } = startNight({ rules: ruleset(rules), capacity: 1 });
  send(0, transfer(10));
  const heldSeq = lastSeq();
  send(1, verdict(heldSeq, 'FRAUD'));
  assert.equal(send(2, transfer(10)).reason_codes[0], 'HOLD_CAPACITY_EXCEEDED');
});

test('a HOLD turned into APPROVE by capacity does not use capacity; only final HOLDs do', () => {
  const rules = [rule('R-H', 1, leaf('event.amount', 'gte', 1), 'HOLD', 'MULE_ACTIVITY')];
  const { send } = startNight({ rules: ruleset(rules), capacity: 1 });
  send(0, transfer(1));
  send(1, transfer(1));   // capacity exceeded, approved
  assert.equal(send(2, cashout(1)).reason_codes[0], 'HOLD_CAPACITY_EXCEEDED');
});

test('declines and approves do not use hold capacity', () => {
  const rules = [rule('R-H', 1, leaf('event.amount', 'eq', 7), 'HOLD', 'MULE_ACTIVITY')];
  const { send } = startNight({ rules: ruleset(rules), capacity: 1 });
  send(0, transfer(1));
  send(1, transfer(10 ** 9));
  assert.equal(send(2, transfer(7)).decision, 'HOLD');
});

// ---------- freeze details ----------

test('freeze only when the final decision is DECLINE and a matched DECLINE rule has freeze', () => {
  const rules = [
    always('R-1', 1, 'HOLD', 'ACCOUNT_TAKEOVER', { freeze: true }),    // freeze on a HOLD rule means nothing
    rule('R-2', 2, leaf('event.amount', 'gte', 500), 'DECLINE', 'MULE_ACTIVITY', { freeze: true }),
  ];
  const { send } = startNight({ rules: ruleset(rules) });
  const held = send(0, transfer(100));
  assert.equal(held.decision, 'HOLD');
  assert.deepEqual(held.actions, []);
  assert.equal(send(1, transfer(100)).reason_codes[0], 'ACCOUNT_TAKEOVER'); // still not frozen
  const declined = send(2, transfer(600));
  assert.deepEqual(declined.actions, [{ type: 'FREEZE', account_id: 'A-1' }]);
  assert.equal(declined.balance_after, 100000 - 200);
});

test('a freeze by capacity-converted APPROVE cannot happen: APPROVE has no actions', () => {
  const rules = [always('R-H', 1, 'HOLD', 'MULE_ACTIVITY', { freeze: true })];
  const { send } = startNight({ rules: ruleset(rules), capacity: 0 });
  const reply = send(0, transfer(1));
  assert.equal(reply.decision, 'APPROVE');
  assert.deepEqual(reply.actions, []);
});

// ---------- money in ----------

test('SALARY_CREDIT and REMITTANCE_IN: credit, APPROVE NONE, no rules, no facts', () => {
  const { send } = startNight({ rules: ruleset([always('R-D', 1, 'DECLINE', 'NONE', { freeze: true })]) });
  for (const [kind, expected] of [['SALARY_CREDIT', 100250], ['REMITTANCE_IN', 100500]]) {
    const reply = send(0, { type: kind, account_id: 'A-1', customer: CUSTOMER_1, amount: 250 });
    assert.deepEqual(
      { ...reply, explanation: undefined },
      {
        decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [], actions: [],
        balance_after: expected, explanation: undefined,
      });
    assert.equal(typeof reply.explanation, 'string');
    assert.equal('facts' in reply, false);
  }
});

// ---------- verdicts ----------

test('FRAUD on an open HOLD returns the reserved money; the reply is ACK', () => {
  const { send, lastSeq } = startNight({ rules: ruleset([always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')]) });
  assert.equal(send(0, transfer(30000)).balance_after, 70000);
  const reply = send(1, verdict(lastSeq(), 'FRAUD'));
  assert.deepEqual(reply, { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] });
  const next = send(2, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 1 });
  assert.equal(next.balance_after, 100001);
});

test('LEGIT on an open HOLD makes the debit final: balance unchanged', () => {
  const { send, lastSeq } = startNight({ rules: ruleset([always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')]) });
  send(0, transfer(30000));
  const heldSeq = lastSeq();
  send(1, verdict(heldSeq, 'LEGIT'));
  const next = send(2, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 1 });
  assert.equal(next.balance_after, 70001);
});

test('a second verdict on the same hold changes nothing (FRAUD then LEGIT, LEGIT then FRAUD)', () => {
  for (const [first, second] of [['FRAUD', 'LEGIT'], ['LEGIT', 'FRAUD'], ['FRAUD', 'FRAUD']]) {
    const { send, lastSeq } = startNight({ rules: ruleset([always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')]) });
    send(0, transfer(1000));
    const heldSeq = lastSeq();
    send(1, verdict(heldSeq, first));
    const after = send(2, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 1 });
    send(3, verdict(heldSeq, second));
    const later = send(4, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 1 });
    assert.equal(later.balance_after, after.balance_after + 1, `${first} then ${second}`);
  }
});

test('a verdict on anything but an open HOLD has no money effect', () => {
  const rules = [
    rule('R-H', 1, leaf('event.amount', 'eq', 7), 'HOLD', 'MULE_ACTIVITY'),
    rule('R-D', 2, leaf('event.amount', 'eq', 8), 'DECLINE', 'MULE_ACTIVITY'),
  ];
  const { send, lastSeq } = startNight({ rules: ruleset(rules) });
  send(0, transfer(5)); const approvedSeq = lastSeq();
  send(1, transfer(8)); const declinedSeq = lastSeq();
  send(2, login(true));  const loginSeq = lastSeq();
  send(3, transfer(10 ** 9)); const brokeSeq = lastSeq();
  const salary = () => send(10, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 1 }).balance_after;
  const before = salary();
  for (const ref of [approvedSeq, declinedSeq, loginSeq, brokeSeq, 9999]) {
    assert.equal(send(5, verdict(ref, 'FRAUD')).decision, 'ACK');
    assert.equal(send(6, verdict(ref, 'LEGIT')).decision, 'ACK');
  }
  assert.equal(salary(), before + 1);
});

test('a verdict about an event in the future has no effect, even if that event is later held', () => {
  const { send, lastSeq } = startNight({ rules: ruleset([always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')]) });
  const futureSeq = lastSeq() + 2; // the verdict takes seq+1, the transfer after it takes seq+2
  send(0, verdict(futureSeq, 'FRAUD'));
  assert.equal(send(1, transfer(1000)).balance_after, 99000);
  const next = send(2, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 1 });
  assert.equal(next.balance_after, 99001);
});

// ---------- INTERNAL transfers ----------

const internal = (amount, extra = {}) => transfer(amount, {
  rail: 'INTERNAL',
  counterparty: { account_id: 'A-2', bank: 'Own Bank', name: 'Friend', first_seen: null },
  ...extra,
});
const balanceOfA2 = (send) => send(90, { type: 'SALARY_CREDIT', account_id: 'A-2', customer: CUSTOMER_1, amount: 0 }).balance_after;

test('an approved INTERNAL transfer credits the receiver at once', () => {
  const { send } = startNight();
  const reply = send(0, internal(1000));
  assert.equal(reply.balance_after, 99000);
  assert.equal(balanceOfA2(send), 51000);
});

test('an INTERNAL transfer that is held credits the receiver only after LEGIT', () => {
  const { send, lastSeq } = startNight({ rules: ruleset([always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')]) });
  send(0, internal(1000));
  const heldSeq = lastSeq();
  assert.equal(balanceOfA2(send), 50000);
  send(1, verdict(heldSeq, 'LEGIT'));
  assert.equal(balanceOfA2(send), 51000);
});

test('an INTERNAL transfer that is held and then FRAUD credits nobody and refunds the sender', () => {
  const { send, lastSeq } = startNight({ rules: ruleset([always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')]) });
  send(0, internal(1000));
  const heldSeq = lastSeq();
  send(1, verdict(heldSeq, 'FRAUD'));
  assert.equal(balanceOfA2(send), 50000);
  const sender = send(2, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 0 });
  assert.equal(sender.balance_after, 100000);
});

test('a declined INTERNAL transfer credits nobody; an external transfer never credits an A- account', () => {
  const { send } = startNight({ rules: ruleset([always('R-D', 1, 'DECLINE', 'NONE')]) });
  send(0, internal(1000));
  assert.equal(balanceOfA2(send), 50000);
  const { send: send2 } = startNight();
  send2(0, transfer(1000, { counterparty: { account_id: 'A-2', first_seen: null } })); // rail NPSB
  assert.equal(balanceOfA2(send2), 50000);
});

// ---------- confirmed_fraud ----------

test('FRAUD verdict on a TRANSFER marks its payee for every later transfer, whatever its decision', () => {
  const rules = [rule('R-D', 1, leaf('event.amount', 'eq', 8), 'DECLINE', 'MULE_ACTIVITY')];
  const night = startNight({ rules: { ...ruleset(rules), rules: [...rules, rule('R-R', 2, leaf('counterparty.confirmed_fraud', 'eq', true), 'DECLINE', 'MULE_ACTIVITY')] } });
  const { send, lastSeq } = night;
  assert.equal(send(0, transfer(1)).facts['counterparty.confirmed_fraud'], false);
  send(1, transfer(8));                       // declined by the rules
  const declinedSeq = lastSeq();
  send(2, verdict(declinedSeq, 'FRAUD'));     // FRAUD on a declined transfer still counts
  const later = send(3, transfer(1));
  assert.equal(later.facts['counterparty.confirmed_fraud'], true);
  assert.equal(later.decision, 'DECLINE');
  // another payee is not affected
  const other = send(4, transfer(1, { counterparty: { account_id: 'X-OTHER', first_seen: null } }));
  assert.equal(other.facts['counterparty.confirmed_fraud'], false);
  // a repeated verdict changes nothing more
  send(5, verdict(declinedSeq, 'FRAUD'));
  assert.equal(send(6, transfer(1)).facts['counterparty.confirmed_fraud'], true);
});

test('LEGIT verdicts and FRAUD verdicts on non-transfers do not mark a payee', () => {
  const rules = readingFacts('counterparty.confirmed_fraud');
  const { send, lastSeq } = startNight({ rules });
  send(0, transfer(1));
  const transferSeq = lastSeq();
  send(1, verdict(transferSeq, 'LEGIT'));
  send(2, cashout(1, { counterparty: { account_id: 'X-1' } }));
  send(3, verdict(lastSeq(), 'FRAUD'));
  assert.equal(send(4, transfer(1)).facts['counterparty.confirmed_fraud'], false);
});

test('confirmed_fraud is true on a transfer even when no hold was open (approved transfer, FRAUD later)', () => {
  const { send, lastSeq } = startNight({ rules: readingFacts('counterparty.confirmed_fraud') });
  send(0, transfer(1));
  send(1, verdict(lastSeq(), 'FRAUD'));
  assert.equal(send(2, transfer(1)).facts['counterparty.confirmed_fraud'], true);
});

// ---------- history ----------

test('history: payments declined by a rule count for later features', () => {
  const rules = [
    rule('R-D', 1, leaf('event.amount', 'eq', 8), 'DECLINE', 'NONE'),
    rule('R-C', 2, leaf('f.out_count_10m', 'gte', 1), 'HOLD', 'MULE_ACTIVITY'),
  ];
  const { send } = startNight({ rules: ruleset(rules) });
  assert.equal(send(0, transfer(8)).decision, 'DECLINE');
  const next = send(1, transfer(1));
  assert.equal(next.decision, 'HOLD');
  assert.equal(next.facts['f.out_count_10m'], 1);
});

test('history: frozen-account declines count too (seen through the customer-wide f.cust_amt_60m)', () => {
  const accounts = [
    { account_id: 'A-1', customer_id: 'C-1', balance: 100000 },
    { account_id: 'A-3', customer_id: 'C-1', balance: 100000 },
  ];
  const rules = ruleset([
    rule('R-F', 1, leaf('event.amount', 'eq', 1), 'DECLINE', 'ACCOUNT_TAKEOVER', { freeze: true }),
    rule('R-X', 2, leaf('f.cust_amt_60m', 'gte', 0), 'APPROVE', 'NONE'),
  ]);
  const { send } = startNight({ rules, accounts });
  send(0, transfer(1));                 // declined, freezes A-1
  assert.equal(send(1, transfer(5)).reason_codes[0], 'ACCOUNT_FROZEN');
  const reply = send(2, transfer(7, { account_id: 'A-3' }));
  assert.equal(reply.facts['f.cust_amt_60m'], 6);   // 1 + 5, both declined
});

test('history: insufficient-funds declines count too', () => {
  const { send } = startNight({ rules: readingFacts('f.out_sum_15m') });
  assert.equal(send(0, transfer(10 ** 9)).reason_codes[0], 'INSUFFICIENT_FUNDS');
  assert.equal(send(1, transfer(5)).facts['f.out_sum_15m'], 10 ** 9);
});

test('non-money events are recorded and answered with ACK', () => {
  const { send } = startNight({ rules: readingFacts('f.mins_since_sim_swap') });
  for (const type of ['SESSION_END', 'DEVICE_CHANGE', 'SIM_SWAP', 'PASSWORD_RESET', 'BENEFICIARY_ADD', 'LOGIN']) {
    const reply = send(0, { type, customer: CUSTOMER_1 });
    assert.deepEqual(reply, { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] }, type);
  }
});

test('hasAccount knows the accounts of the night', () => {
  const { night } = startNight();
  assert.equal(night.hasAccount('A-1'), true);
  assert.equal(night.hasAccount('A-9'), false);
});

test('every money event reply has a non-empty explanation string', () => {
  const rules = [always('R-H', 1, 'HOLD', 'MULE_ACTIVITY')];
  const { send } = startNight({ rules: ruleset(rules), capacity: 1 });
  const replies = [
    send(0, transfer(1)), send(1, transfer(1)), send(2, transfer(10 ** 9)),
    send(3, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 1 }),
  ];
  for (const reply of replies) assert.ok(typeof reply.explanation === 'string' && reply.explanation.length > 0);
});
