// Built-in facts and one test for each kind of feature: count, distinct, sum, max, last, minutes.
// Each test sends events through a real night and reads the "facts" of the last reply.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  at, startNight, readingFacts, transfer, cashout, cardTxn, billPay, login, CUSTOMER_1, CUSTOMER_2,
} from './helpers.js';

// Starts a night whose rule reads these facts.
function nightReading(...names) {
  return startNight({ rules: readingFacts(...names) });
}

// ---------- built-in facts ----------

test('account.balance is the available balance just before the event (a reserved hold lowers it)', () => {
  const { send } = nightReading('account.balance');
  assert.equal(send(0, transfer(1000)).facts['account.balance'], 100000);
  assert.equal(send(1, transfer(1000)).facts['account.balance'], 99000);
});

test('txn.hour is the Dhaka clock hour, whatever offset the timestamp is written in', () => {
  const { send } = nightReading('txn.hour');
  assert.equal(send(0, transfer(1)).facts['txn.hour'], 23);
  assert.equal(send(0, transfer(1, { ts: '2026-12-10T18:30:00+00:00' })).facts['txn.hour'], 0);
  assert.equal(send(0, transfer(1, { ts: '2026-12-10T17:59:59+00:00' })).facts['txn.hour'], 23);
});

test('txn.geo_is_home: true, false, and missing when the event has no geo', () => {
  const { send } = nightReading('txn.geo_is_home');
  assert.equal(send(0, transfer(1, { geo: 'Rajshahi' })).facts['txn.geo_is_home'], true);
  assert.equal(send(1, transfer(1, { geo: 'Dhaka' })).facts['txn.geo_is_home'], false);
  assert.equal(send(2, transfer(1)).facts['txn.geo_is_home'], null);
});

test('txn.amount_pct_of_monthly_avg rounds down and treats an average of 0 as 1', () => {
  const { send } = nightReading('txn.amount_pct_of_monthly_avg');
  assert.equal(send(0, transfer(10000)).facts['txn.amount_pct_of_monthly_avg'], 33); // 33.33
  const zero = { ...CUSTOMER_1, avg_monthly_out: 0 };
  assert.equal(send(1, transfer(7, { customer: zero })).facts['txn.amount_pct_of_monthly_avg'], 700);
});

test('counterparty.is_new and first_seen_days (Dhaka calendar days)', () => {
  const { send } = nightReading('counterparty.is_new', 'counterparty.first_seen_days');
  const fresh = send(0, transfer(1));
  assert.equal(fresh.facts['counterparty.is_new'], true);
  assert.equal(fresh.facts['counterparty.first_seen_days'], null);
  const known = send(1, transfer(1, {
    counterparty: { account_id: 'X-1', first_seen: '2026-12-09T23:30:00+06:00' },
  }));
  assert.equal(known.facts['counterparty.is_new'], false);
  assert.equal(known.facts['counterparty.first_seen_days'], 1); // 23:30 yesterday is one calendar day ago
  const longAgo = send(2, transfer(1, {
    counterparty: { account_id: 'X-1', first_seen: '2026-11-10T01:00:00+06:00' },
  }));
  assert.equal(longAgo.facts['counterparty.first_seen_days'], 30);
});

test('counterparty facts exist for TRANSFER only', () => {
  const { send } = nightReading(
    'counterparty.is_new', 'counterparty.confirmed_fraud',
    'counterparty.mins_since_beneficiary_add', 'counterparty.first_seen_days');
  const facts = send(0, cashout(100)).facts;
  assert.equal(facts['counterparty.is_new'], null);
  assert.equal(facts['counterparty.confirmed_fraud'], null);
  assert.equal(facts['counterparty.mins_since_beneficiary_add'], null);
  assert.equal(facts['counterparty.first_seen_days'], null);
});

test('counterparty.mins_since_beneficiary_add: last add of this payee by this customer, else missing', () => {
  const { send } = nightReading('counterparty.mins_since_beneficiary_add');
  const ben = (id) => ({ type: 'BENEFICIARY_ADD', customer: CUSTOMER_1, beneficiary: { account_id: id } });
  assert.equal(send(0, transfer(1)).facts['counterparty.mins_since_beneficiary_add'], null);
  send(1, ben('X-1'));
  send(2, ben('X-OTHER'));
  send(3, { ...ben('X-1'), customer: CUSTOMER_2 }); // another customer added it
  assert.equal(send(10, transfer(1)).facts['counterparty.mins_since_beneficiary_add'], 9);
  send(11, ben('X-1'));
  assert.equal(send(12, transfer(1, { ts: at(12, 59) })).facts['counterparty.mins_since_beneficiary_add'], 1);
});

// ---------- count ----------

test('count (f.out_count_10m): window edges are included, other accounts and types are not counted', () => {
  const { send } = nightReading('f.out_count_10m');
  send(0, transfer(1));                              // exactly 10 minutes before t=10: counts
  send(0, transfer(1, { account_id: 'A-2', customer: CUSTOMER_2 })); // another account
  send(1, { type: 'SALARY_CREDIT', account_id: 'A-1', customer: CUSTOMER_1, amount: 5 }); // not outgoing
  send(5, cashout(1));
  send(6, cardTxn(1));
  send(7, billPay(1));
  assert.equal(send(10, transfer(1)).facts['f.out_count_10m'], 4);
  // one second later the first transfer is outside the window
  assert.equal(send(10, transfer(1, { ts: at(10, 1) })).facts['f.out_count_10m'], 4);
});

test('count: a past event just outside the window does not count', () => {
  const { send } = nightReading('f.out_count_10m');
  send(0, transfer(1, { ts: at(0, -1) })); // 1 second before minute 0
  assert.equal(send(10, transfer(1)).facts['f.out_count_10m'], 0);
});

test('count with a filter (f.failed_logins_45m): only failed logins of the same customer', () => {
  const { send } = nightReading('f.failed_logins_45m');
  send(0, login(false));
  send(1, login(true));
  send(2, login(false, { customer: CUSTOMER_2 }));
  send(3, login(false));
  assert.equal(send(45, transfer(1)).facts['f.failed_logins_45m'], 2);
  assert.equal(send(48, transfer(1)).facts['f.failed_logins_45m'], 1);
});

test('count: payments declined by the rules, a freeze or insufficient funds still count as history', () => {
  const { send } = nightReading('f.out_count_10m');
  send(0, transfer(1000000));                        // insufficient funds
  send(1, cashout(1));
  assert.equal(send(2, transfer(1)).facts['f.out_count_10m'], 2);
});

test('count with an amount filter (f.small_card_10m): amount at most 100', () => {
  const { send } = nightReading('f.small_card_10m');
  send(0, cardTxn(100));
  send(1, cardTxn(101));
  send(2, cardTxn(50, { card_id: 'CARD-2' }));
  assert.equal(send(3, cardTxn(500)).facts['f.small_card_10m'], 1);
});

test('count with an amount filter (f.dev_big_60m): amount at least 10000, same device', () => {
  const { send } = nightReading('f.dev_big_60m');
  send(0, transfer(10000, { device_id: 'D-1' }));
  send(1, transfer(9999, { device_id: 'D-1' }));
  send(2, cashout(20000, { device_id: 'D-2' }));
  assert.equal(send(3, transfer(1, { device_id: 'D-1' })).facts['f.dev_big_60m'], 1);
});

// ---------- null keys ----------

test('a current event without a value at the key gives null', () => {
  const { send } = nightReading('f.card_cnt_5m', 'f.dev_fail_30m', 'f.out_count_10m');
  send(0, cardTxn(5));
  const facts = send(1, transfer(1)).facts; // no card_id and no device_id on this event
  assert.equal(facts['f.card_cnt_5m'], null);
  assert.equal(facts['f.dev_fail_30m'], null);
  assert.equal(facts['f.out_count_10m'], 1); // has an account_id, so it is a number
});

test('a past event without a value at the key never counts', () => {
  const { send } = nightReading('f.card_cnt_5m');
  send(0, cardTxn(5, { card_id: undefined }));
  send(1, cardTxn(5, { card_id: null }));
  send(2, cardTxn(5));
  assert.equal(send(3, cardTxn(5)).facts['f.card_cnt_5m'], 1);
});

// ---------- distinct ----------

test('distinct (f.senders_15m): different accounts sending to this payee, the current event counts (inc)', () => {
  const { send } = nightReading('f.senders_15m');
  send(0, transfer(1, { account_id: 'A-2', customer: CUSTOMER_2 }));
  send(1, transfer(1));                              // A-1 again below
  send(2, transfer(1, { counterparty: { account_id: 'X-9' }, account_id: 'A-2', customer: CUSTOMER_2 }));
  assert.equal(send(3, transfer(1)).facts['f.senders_15m'], 2); // A-2 and the current A-1
});

test('distinct without inc (f.payers_60m): the current event does not count', () => {
  const { send } = nightReading('f.payers_60m');
  send(0, transfer(1));
  assert.equal(send(1, transfer(1)).facts['f.payers_60m'], 1);
  assert.equal(send(2, transfer(1, { account_id: 'A-2', customer: CUSTOMER_2 })).facts['f.payers_60m'], 1);
});

test('distinct window edge (f.senders_15m): a sender exactly 15 minutes ago counts, 15:01 does not', () => {
  const { send } = nightReading('f.senders_15m');
  send(0, transfer(1, { account_id: 'A-2', customer: CUSTOMER_2 }));
  assert.equal(send(15, transfer(1)).facts['f.senders_15m'], 2);
  assert.equal(send(15, transfer(1, { ts: at(15, 1) })).facts['f.senders_15m'], 1);
});

test('distinct of another field (f.agents_90m): agents of cash-outs, inc counts the current agent', () => {
  const { send } = nightReading('f.agents_90m');
  send(0, cashout(1, { agent_id: 'AG-1' }));
  send(1, cashout(1, { agent_id: 'AG-2' }));
  send(2, cashout(1, { agent_id: 'AG-1' }));
  assert.equal(send(3, cashout(1, { agent_id: 'AG-3' })).facts['f.agents_90m'], 3);
});

test('distinct (f.devices_60m): devices of the same customer logins; devices missing are skipped', () => {
  const { send } = nightReading('f.devices_60m');
  send(0, login(true, { device_id: 'D-1' }));
  send(1, login(false, { device_id: 'D-2' }));
  send(2, login(true, { device_id: undefined }));
  assert.equal(send(3, transfer(1)).facts['f.devices_60m'], 2);
});

// ---------- sum ----------

test('sum (f.out_sum_30m): amounts of outgoing payments of the same account, window edges included', () => {
  const { send } = nightReading('f.out_sum_30m', 'f.out_sum_30m_inc');
  send(0, transfer(100));       // exactly 30 minutes before: counts
  send(10, cashout(200));
  send(20, cardTxn(300, { account_id: 'A-2', customer: CUSTOMER_2 })); // another account
  const facts = send(30, billPay(50)).facts;
  assert.equal(facts['f.out_sum_30m'], 300);
  assert.equal(facts['f.out_sum_30m_inc'], 350);   // inc: the current amount is added
  assert.equal(send(30, transfer(1, { ts: at(30, 1) })).facts['f.out_sum_30m'], 250); // 100 left the window
});

test('sum is 0 when nothing counts, and a null key gives null (f.cust_amt_60m mixes transfers and logins)', () => {
  const { send } = nightReading('f.out_sum_60m', 'f.cust_amt_60m');
  assert.equal(send(0, transfer(1)).facts['f.out_sum_60m'], 0);
  send(1, login(true));
  assert.equal(send(2, transfer(1)).facts['f.cust_amt_60m'], 1); // the login has no amount
});

test('sum with a filter (f.out_new_sum_90m): transfers to payees with no first_seen only', () => {
  const { send } = nightReading('f.out_new_sum_90m');
  send(0, transfer(100));
  send(1, transfer(200, { counterparty: { account_id: 'X-2', first_seen: '2026-12-01T10:00:00+06:00' } }));
  send(2, transfer(400));
  assert.equal(send(3, transfer(1)).facts['f.out_new_sum_90m'], 500);
});

// ---------- max ----------

test('max (f.tr_max_60m): null when nothing counts, else the biggest transfer', () => {
  const { send } = nightReading('f.tr_max_60m', 'f.card_max_120m', 'f.cash_max_45m');
  assert.equal(send(0, transfer(10)).facts['f.tr_max_60m'], null);
  send(1, transfer(700));
  send(2, transfer(300));
  send(3, cashout(9999));    // not a transfer
  assert.equal(send(4, transfer(1)).facts['f.tr_max_60m'], 700);
  assert.equal(send(70, transfer(1)).facts['f.tr_max_60m'], null); // 700 is now older than 60 minutes
});

test('max with inc (f.card_max_120m): the current amount counts; without inc (f.cash_max_45m) it does not', () => {
  const { send } = nightReading('f.card_max_120m', 'f.cash_max_45m');
  send(0, cardTxn(100));
  send(1, cashout(50));
  const facts = send(2, cardTxn(30)).facts;
  assert.equal(facts['f.card_max_120m'], 100);
  assert.equal(facts['f.cash_max_45m'], 50); // same account's cash-out; the card payment itself does not count
  const facts2 = send(3, cardTxn(500)).facts;
  assert.equal(facts2['f.card_max_120m'], 500);
});

// ---------- last ----------

test('last (f.last_memo): memo of the latest transfer of this account; null when none, or no memo', () => {
  const { send } = nightReading('f.last_memo', 'f.last_out_memo');
  assert.equal(send(0, transfer(1)).facts['f.last_memo'], null);
  send(1, transfer(1, { memo: 'rent' }));
  send(2, cashout(1, { memo: 'cash' }));
  const facts = send(3, transfer(1)).facts;
  assert.equal(facts['f.last_memo'], 'rent');         // cash-outs are not transfers
  assert.equal(facts['f.last_out_memo'], 'cash');     // but they count for the "out" version
  send(4, transfer(1)); // latest transfer has no memo
  assert.equal(send(5, transfer(1)).facts['f.last_memo'], null);
});

test('last has no window: an old reset method is still returned', () => {
  const { send } = nightReading('f.last_reset_method', 'f.new_device');
  send(0, { type: 'PASSWORD_RESET', customer: CUSTOMER_1, method: 'SMS' });
  send(1, { type: 'PASSWORD_RESET', customer: CUSTOMER_1, method: 'EMAIL' });
  send(2, { type: 'DEVICE_CHANGE', customer: CUSTOMER_1, old_device_id: 'D-1', new_device_id: 'D-9' });
  const facts = send(200, transfer(1)).facts;
  assert.equal(facts['f.last_reset_method'], 'EMAIL');
  assert.equal(facts['f.new_device'], 'D-9');
});

// ---------- minutes ----------

test('minutes (f.mins_since_sim_swap): whole minutes rounded down, the newest swap counts, other customers do not', () => {
  const { send } = nightReading('f.mins_since_sim_swap');
  assert.equal(send(0, transfer(1)).facts['f.mins_since_sim_swap'], null);
  send(1, { type: 'SIM_SWAP', customer: CUSTOMER_1 });
  send(5, { type: 'SIM_SWAP', customer: CUSTOMER_1 });
  send(6, { type: 'SIM_SWAP', customer: CUSTOMER_2 });
  assert.equal(send(20, transfer(1, { ts: at(20, 59) })).facts['f.mins_since_sim_swap'], 15);
  assert.equal(send(20, transfer(1, { ts: at(20, 0) })).facts['f.mins_since_sim_swap'], 15);
  assert.equal(send(20, transfer(1, { ts: at(5, 0) })).facts['f.mins_since_sim_swap'], 0);
});

test('minutes (f.mins_since_fail, f.mins_since_login, f.mins_since_out) follow their filters', () => {
  const { send } = nightReading('f.mins_since_fail', 'f.mins_since_login', 'f.mins_since_out');
  send(0, login(false));
  send(4, login(true));
  send(6, transfer(1));
  const facts = send(10, cashout(1)).facts;
  assert.equal(facts['f.mins_since_fail'], 10);
  assert.equal(facts['f.mins_since_login'], 6);
  assert.equal(facts['f.mins_since_out'], 4);
});

test('minutes: no matching event gives null', () => {
  const { send } = nightReading('f.mins_since_reset', 'f.mins_since_device_change', 'f.mins_since_out');
  const facts = send(0, transfer(1)).facts;
  assert.equal(facts['f.mins_since_reset'], null);
  assert.equal(facts['f.mins_since_device_change'], null);
  assert.equal(facts['f.mins_since_out'], null);
});
