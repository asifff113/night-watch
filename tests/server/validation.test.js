import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestServer, openNight, sessionStart, rulesUpdate, login, transfer, processLog,
} from './helpers.js';

let server;
before(async () => { server = await startTestServer(); await openNight(server, 'S-1'); });
after(() => server.close());

const expectError = (reply, status, code) => {
  assert.equal(reply.status, status, reply.text);
  assert.deepEqual(reply.body, { error: code });
};

// Copies an event and changes one field, given as a path such as 'customer.segment'.
function changed(event, path, value) {
  const copy = structuredClone(event);
  const names = path.split('.');
  const last = names.pop();
  const holder = names.reduce((object, name) => object[name], copy);
  if (value === undefined) delete holder[last];
  else holder[last] = value;
  return copy;
}

test('GET /health answers ok, other routes answer 404 JSON', async () => {
  const health = await server.get('/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });

  const missing = await server.get('/nothing');
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: 'NOT_FOUND' });

  const wrongMethod = await fetch(`${server.base}/decide`);
  assert.equal(wrongMethod.status, 404);
  const wrongPost = await fetch(`${server.base}/health`, { method: 'POST' });
  assert.equal(wrongPost.status, 404);
});

test('any content-type is accepted', async () => {
  const reply = await server.postRaw(JSON.stringify(login('S-1', 2)), { 'content-type': 'text/plain' });
  assert.equal(reply.status, 200);
  const noType = await server.postRaw(JSON.stringify(login('S-1', 3)));
  assert.equal(noType.status, 200);
});

test('MALFORMED_JSON: not JSON, or not an object', async () => {
  for (const body of ['', '{"session_id":', 'hello', '[]', '[{"seq":1}]', 'null', '42', '"text"', 'true']) {
    expectError(await server.postRaw(body), 400, 'MALFORMED_JSON');
  }
});

test('MISSING_FIELD: envelope fields absent or null', async () => {
  const event = login('S-1', 50);
  for (const name of ['session_id', 'seq', 'type', 'ts', 'received_at']) {
    expectError(await server.post(changed(event, name, undefined)), 400, 'MISSING_FIELD');
    expectError(await server.post(changed(event, name, null)), 400, 'MISSING_FIELD');
  }
});

test('MISSING_FIELD: every required field of every event type', async () => {
  const baseCustomer = login('S-1', 50).customer;
  const samples = {
    ANALYST_VERDICT: { ref_seq: 2, verdict: 'FRAUD' },
    BENEFICIARY_ADD: { customer: baseCustomer, beneficiary: { account_id: 'X-1', bank: 'B', name: 'N' } },
    BILL_PAY: { customer: baseCustomer, account_id: 'A-113', amount: 100, biller_category: 'ELECTRICITY' },
    CARD_TXN: {
      customer: baseCustomer, account_id: 'A-113', amount: 100, card_id: 'K-1',
      merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' }, entry_mode: 'POS',
    },
    DEVICE_CHANGE: { customer: baseCustomer, old_device_id: 'D-1', new_device_id: 'D-2' },
    LOGIN: { customer: baseCustomer, device_id: 'D-1', geo: 'Dhaka', success: true },
    MFS_CASHOUT: { customer: baseCustomer, account_id: 'A-113', amount: 100, agent_id: 'AG-1', geo: 'Dhaka' },
    PASSWORD_RESET: { customer: baseCustomer, device_id: 'D-1', method: 'SMS_OTP' },
    REMITTANCE_IN: { customer: baseCustomer, account_id: 'A-113', amount: 100, source_country: 'UAE' },
    RULES_UPDATE: { rules: { default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] } },
    SALARY_CREDIT: { customer: baseCustomer, account_id: 'A-113', amount: 100, source: 'ACME' },
    SIM_SWAP: { customer: baseCustomer },
    TRANSFER: transfer('S-1', 50),
  };
  for (const [type, fields] of Object.entries(samples)) {
    const event = { session_id: 'S-1', seq: 50, type, ts: login('S-1', 50).ts, received_at: login('S-1', 50).ts, ...fields };
    const required = Object.keys(fields).filter((name) => name !== 'memo');
    for (const name of required) {
      expectError(await server.post(changed(event, name, undefined)), 400, 'MISSING_FIELD');
      expectError(await server.post(changed(event, name, null)), 400, 'MISSING_FIELD');
    }
  }
});

test('MISSING_FIELD: every field inside customer, counterparty, beneficiary, merchant', async () => {
  const customer = login('S-1', 50).customer;
  for (const name of Object.keys(customer)) {
    expectError(await server.post(changed(login('S-1', 50), `customer.${name}`, undefined)), 400, 'MISSING_FIELD');
    expectError(await server.post(changed(login('S-1', 50), `customer.${name}`, null)), 400, 'MISSING_FIELD');
  }
  for (const name of ['account_id', 'bank', 'name', 'first_seen']) {
    expectError(await server.post(changed(transfer('S-1', 50), `counterparty.${name}`, undefined)), 400, 'MISSING_FIELD');
  }
  for (const name of ['account_id', 'bank', 'name']) {
    expectError(await server.post(changed(transfer('S-1', 50), `counterparty.${name}`, null)), 400, 'MISSING_FIELD');
  }
  const beneficiary = { ...login('S-1', 50), type: 'BENEFICIARY_ADD', beneficiary: { account_id: 'X-1', bank: 'B', name: 'N' } };
  delete beneficiary.device_id; delete beneficiary.geo; delete beneficiary.success;
  for (const name of ['account_id', 'bank', 'name']) {
    expectError(await server.post(changed(beneficiary, `beneficiary.${name}`, undefined)), 400, 'MISSING_FIELD');
  }
  const card = {
    ...login('S-1', 50), type: 'CARD_TXN', account_id: 'A-113', amount: 100, card_id: 'K-1', entry_mode: 'POS',
    merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
  };
  delete card.device_id; delete card.geo; delete card.success;
  for (const name of ['id', 'category', 'country']) {
    expectError(await server.post(changed(card, `merchant.${name}`, undefined)), 400, 'MISSING_FIELD');
  }
});

test('MISSING_FIELD: config, and every config.accounts entry', async () => {
  const start = sessionStart('S-new');
  for (const name of Object.keys(start.config)) {
    expectError(await server.post(changed(start, `config.${name}`, undefined)), 400, 'MISSING_FIELD');
    expectError(await server.post(changed(start, `config.${name}`, null)), 400, 'MISSING_FIELD');
  }
  expectError(await server.post(changed(start, 'config', undefined)), 400, 'MISSING_FIELD');
  for (const name of ['account_id', 'customer_id', 'balance']) {
    expectError(await server.post(changed(start, `config.accounts.1.${name}`, undefined)), 400, 'MISSING_FIELD');
    expectError(await server.post(changed(start, `config.accounts.0.${name}`, null)), 400, 'MISSING_FIELD');
  }
  expectError(await server.post({ ...login('S-1', 50), type: 'RULES_UPDATE' }), 400, 'MISSING_FIELD');
});

test('memo may be absent or null, and first_seen may be null', async () => {
  const noMemo = changed(transfer('S-1', 60), 'memo', undefined);
  assert.equal((await server.post(noMemo)).status, 200);
  assert.equal((await server.post(changed(transfer('S-1', 61), 'memo', null))).status, 200);
  assert.equal((await server.post(changed(transfer('S-1', 62), 'counterparty.first_seen', '2026-11-30'))).status, 200);
});

test('UNKNOWN_TYPE', async () => {
  expectError(await server.post({ ...login('S-1', 50), type: 'LOG_IN' }), 400, 'UNKNOWN_TYPE');
  expectError(await server.post({ ...login('S-1', 50), type: 'login' }), 400, 'UNKNOWN_TYPE');
  expectError(await server.post({ ...login('S-1', 50), type: '' }), 400, 'UNKNOWN_TYPE');
});

test('INVALID_FIELD: wrong type or impossible value', async () => {
  const base = transfer('S-1', 50);
  const cases = [
    ['amount', 0], ['amount', -5], ['amount', 12.5], ['amount', '500'], ['amount', true], ['amount', [1]],
    ['seq', 0], ['seq', -1], ['seq', 1.5], ['seq', '5'], ['seq', true],
    ['rail', 'SWIFT'], ['rail', 'npsb'], ['rail', 5],
    ['ts', '2026-12-10T23:00:00Z'], ['ts', '2026-12-10T23:00:00+05:00'], ['ts', '2026-12-10 23:00:00+06:00'],
    ['ts', '2026-12-10T23:00:00.5+06:00'], ['ts', '2026-02-30T23:00:00+06:00'], ['ts', '2026-12-10T24:00:00+06:00'],
    ['ts', '2026-12-10T23:60:00+06:00'], ['ts', '2026-13-10T23:00:00+06:00'], ['ts', 1765380000],
    ['received_at', 'yesterday'], ['received_at', '2026-12-10T23:00:61+06:00'],
    ['session_id', 5], ['type', 5], ['account_id', 113], ['device_id', false], ['geo', ['Dhaka']], ['memo', 42],
    ['customer', 'C-113'], ['customer', [{}]], ['counterparty', 'X-771'], ['counterparty', false],
    ['customer.segment', 'VIP'], ['customer.age_band', '30-40'], ['customer.age_band', 26],
    ['customer.account_age_days', -1], ['customer.last_active_days', 1.5], ['customer.avg_monthly_out', '30000'],
    ['customer.id', 7], ['customer.home_geo', false],
    ['counterparty.first_seen', '2026-02-30'], ['counterparty.first_seen', '30-11-2026'], ['counterparty.first_seen', 20261130],
    ['counterparty.name', 5],
  ];
  for (const [path, value] of cases) {
    expectError(await server.post(changed(base, path, value)), 400, 'INVALID_FIELD');
  }
  expectError(await server.post(changed(login('S-1', 50), 'success', 'yes')), 400, 'INVALID_FIELD');
  expectError(await server.post(changed(login('S-1', 50), 'success', 1)), 400, 'INVALID_FIELD');
});

test('INVALID_FIELD: zero values that are allowed stay valid', async () => {
  const event = changed(changed(login('S-1', 70), 'customer.avg_monthly_out', 0), 'customer.last_active_days', 0);
  assert.equal((await server.post(event)).status, 200);
});

test('INVALID_FIELD: other event types and config', async () => {
  const verdict = { session_id: 'S-1', seq: 50, type: 'ANALYST_VERDICT', ts: login('S-1', 50).ts, received_at: login('S-1', 50).ts };
  expectError(await server.post({ ...verdict, ref_seq: 2, verdict: 'MAYBE' }), 400, 'INVALID_FIELD');
  expectError(await server.post({ ...verdict, ref_seq: 0, verdict: 'FRAUD' }), 400, 'INVALID_FIELD');
  expectError(await server.post({ ...verdict, ref_seq: '2', verdict: 'FRAUD' }), 400, 'INVALID_FIELD');

  const card = {
    ...login('S-1', 50), type: 'CARD_TXN', account_id: 'A-113', amount: 100, card_id: 'K-1', entry_mode: 'ATM',
    merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
  };
  expectError(await server.post(card), 400, 'INVALID_FIELD');

  const start = sessionStart('S-new');
  for (const [path, value] of [
    ['config.gap_timeout_ms', -1], ['config.gap_timeout_ms', 1.5], ['config.hold_capacity_per_hour', '5'],
    ['config.night_start', 'tonight'], ['config.night_end', '2026-12-11T04:00:00+07:00'],
    ['config.accounts', {}], ['config.accounts', 'A-113'], ['config.accounts.0', 'A-113'],
    ['config.accounts.0.balance', -1], ['config.accounts.0.balance', '80000'], ['config.accounts.0.account_id', 5],
    ['config.rules', 'rules'], ['config.rules', []], ['config', 'config'],
  ]) {
    expectError(await server.post(changed(start, path, value)), 400, 'INVALID_FIELD');
  }
  expectError(await server.post(rulesUpdate('S-1', 50, 'be stricter')), 400, 'INVALID_FIELD');
  expectError(await server.post(rulesUpdate('S-1', 50, [])), 400, 'INVALID_FIELD');
  expectError(await server.post({ ...sessionStart('S-new'), seq: 2 }), 400, 'INVALID_FIELD');
});

test('anything inside a ruleset is accepted', async () => {
  const strange = { whatever: [1, 'two', null], rules: 'not even a list', tag: 'odd', default: 7 };
  assert.equal((await server.post(rulesUpdate('S-1', 71, strange))).status, 200);
});

test('UNKNOWN_SESSION', async () => {
  expectError(await server.post(login('S-ghost', 1)), 400, 'UNKNOWN_SESSION');
  expectError(await server.post(login('S-ghost', 2)), 400, 'UNKNOWN_SESSION');
  expectError(await server.post(rulesUpdate('S-ghost', 3, { default: {}, rules: [] })), 400, 'UNKNOWN_SESSION');
});

test('UNKNOWN_ACCOUNT: money event, and the counterparty of an INTERNAL transfer', async () => {
  expectError(await server.post(transfer('S-1', 80, { account_id: 'A-999' })), 400, 'UNKNOWN_ACCOUNT');
  const internalUnknown = transfer('S-1', 80, {
    rail: 'INTERNAL', counterparty: { account_id: 'A-999', bank: 'Byte City Bank', name: 'Ghost', first_seen: null },
  });
  expectError(await server.post(internalUnknown), 400, 'UNKNOWN_ACCOUNT');
  const salary = { ...login('S-1', 80), type: 'SALARY_CREDIT', account_id: 'A-000', amount: 5, source: 'ACME' };
  delete salary.device_id; delete salary.geo; delete salary.success;
  expectError(await server.post(salary), 400, 'UNKNOWN_ACCOUNT');

  // An unknown payee on another rail is fine, and so is a known one on INTERNAL.
  assert.equal((await server.post(transfer('S-1', 80, { rail: 'BEFTN' }))).status, 200);
  const internalKnown = transfer('S-1', 81, {
    rail: 'INTERNAL', counterparty: { account_id: 'A-114', bank: 'Byte City Bank', name: 'Friend', first_seen: null },
  });
  assert.equal((await server.post(internalKnown)).status, 200);
});

test('errors change no state: nothing reached the engine', async () => {
  const processed = processLog(server.log).map((line) => Number(line.split(':')[2]));
  assert.ok(!processed.includes(50), 'seq 50 was only ever sent invalid');
});

test('an unexpected engine error gives 500 JSON and the server keeps working', async () => {
  const reply = await server.post(transfer('S-1', 90, { memo: 'boom' }));
  expectError(reply, 500, 'INTERNAL_ERROR');
  const next = await server.post(login('S-1', 91));
  assert.equal(next.status, 200);
  assert.equal((await server.get('/health')).status, 200);
});
