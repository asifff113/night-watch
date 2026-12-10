// Hostile-judge tests: the real server with the real engine. "Rules" here are already compiled JSON,
// so the stand-in rule reader just hands them over (and can be slow or fail on purpose).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../../src/server/app.js';
import { createNight } from '../../src/engine/index.js';
import { sessionStart, rulesUpdate, transfer, login, sleep } from './helpers.js';

async function compileRuleset(rules) {
  if (rules.delay_ms) await sleep(rules.delay_ms);
  if (rules.bad) throw new Error('cannot read these rules');
  return { default: rules.default, rules: rules.rules || [] };
}

async function startServer() {
  const server = createApp({ compileRuleset, createNight });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (event) => {
    const started = Date.now();
    const res = await fetch(`${base}/decide`, { method: 'POST', body: JSON.stringify(event) });
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text), text, ms: Date.now() - started };
  };
  const close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return { post, close };
}

const accounts = (balance) => [
  { account_id: 'A-113', customer_id: 'C-113', balance },
  { account_id: 'A-114', customer_id: 'C-114', balance: 0 },
];
const start = (session, extra = {}, balance = 80000) =>
  sessionStart(session, { accounts: accounts(balance), gap_timeout_ms: 1500, ...extra });
const NO_RULES = { default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] };
const HOLD_ALL = { default: { decision: 'HOLD', reason: 'NONE' }, rules: [] };

function shuffled(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

test('30 shuffled requests at once on one account that cannot pay them all: answered in seq order, balance never negative', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-rush', { rules: NO_RULES }, 100000))).status, 200);
    const seqs = Array.from({ length: 30 }, (_, i) => i + 2);
    const replies = await Promise.all(shuffled(seqs).map(async (seq) => [seq, await server.post(transfer('S-rush', seq, { amount: 5000 }))]));
    const bySeq = new Map(replies);
    let balance = 100000;
    for (const seq of seqs) {
      const { status, body } = bySeq.get(seq);
      assert.equal(status, 200);
      if (balance >= 5000) {
        balance -= 5000;
        assert.equal(body.decision, 'APPROVE', `seq ${seq}`);
      } else {
        assert.deepEqual(body.reason_codes, ['INSUFFICIENT_FUNDS'], `seq ${seq}`);
      }
      assert.equal(body.balance_after, balance, `seq ${seq}`);
    }
    assert.equal(balance, 0); // exactly 20 approved
  } finally { await server.close(); }
});

test('three lost events, some next to each other: every later event is answered in under 3 seconds', async () => {
  const server = await startServer();
  const lost = new Set([5, 6, 10]);
  try {
    assert.equal((await server.post(start('S-lost', { rules: NO_RULES }))).status, 200);
    let slowest = 0;
    for (let seq = 2; seq <= 13; seq++) {
      if (lost.has(seq)) continue;
      const reply = await server.post(transfer('S-lost', seq, { amount: 100 }));
      assert.equal(reply.status, 200, `seq ${seq}`);
      assert.equal(reply.body.balance_after, 80000 - 100 * (seq - 1 - [...lost].filter((l) => l < seq).length), `seq ${seq}`);
      slowest = Math.max(slowest, reply.ms);
      assert.ok(reply.ms < 3000, `seq ${seq} took ${reply.ms} ms`);
    }
    // a late copy of a given-up event is stale, and so is its duplicate
    assert.deepEqual((await server.post(transfer('S-lost', 5, { amount: 100 }))).body, { error: 'STALE_SEQ' });
    assert.deepEqual((await server.post(transfer('S-lost', 5, { amount: 100 }))).body, { error: 'STALE_SEQ' });
    assert.ok(slowest > 1000, 'the gap was really waited for');
  } finally { await server.close(); }
});

test('lost events in a wave: events sent together while two seqs are missing all get answered in time', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-wave', { rules: NO_RULES }))).status, 200);
    assert.equal((await server.post(transfer('S-wave', 2, { amount: 100 }))).status, 200);
    // seqs 3 and 4 never come; 5..9 arrive at once
    const replies = await Promise.all([5, 6, 7, 8, 9].map((seq) => server.post(transfer('S-wave', seq, { amount: 100 }))));
    for (const reply of replies) assert.ok(reply.ms < 3000, `took ${reply.ms} ms`);
    assert.deepEqual(replies.map((r) => r.body.balance_after), [79800, 79700, 79600, 79500, 79400]);
  } finally { await server.close(); }
});

test('duplicates of a 409, of a 422 and of an event that is still waiting', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-dup', { rules: NO_RULES }))).status, 200);

    // a 422 takes its seq's turn and its duplicate gets the same 422
    const bad = rulesUpdate('S-dup', 2, { bad: true });
    const first422 = await server.post(bad);
    assert.equal(first422.status, 422);
    assert.deepEqual(first422.body, { error: 'COMPILATION_FAILED' });
    assert.equal((await server.post(bad)).text, first422.text);
    assert.equal((await server.post(transfer('S-dup', 3))).status, 200); // seq 3 was not blocked by the 422

    // a duplicate of an event still waiting (seq 5 waits for seq 4) gets the one reply, once
    const waiting = transfer('S-dup', 5, { amount: 1000 });
    const copies = Promise.all([server.post(waiting), server.post(waiting)]);
    await sleep(100);
    const four = await server.post(transfer('S-dup', 4, { amount: 1000 }));
    const [a, b] = await copies;
    assert.equal(a.status, 200);
    assert.equal(a.text, b.text);
    assert.equal(a.body.balance_after, four.body.balance_after - 1000);

    // PAYLOAD_MISMATCH, twice
    const changed = transfer('S-dup', 5, { amount: 1001 });
    assert.deepEqual((await server.post(changed)).body, { error: 'PAYLOAD_MISMATCH' });
    assert.deepEqual((await server.post(changed)).body, { error: 'PAYLOAD_MISMATCH' });

    // STALE_SEQ, twice: seq 7 is waiting, seq 6 never comes, the gap is given up, then 6 is late
    const seven = server.post(transfer('S-dup', 7));
    assert.equal((await seven).status, 200);
    const late = transfer('S-dup', 6);
    assert.deepEqual((await server.post(late)).body, { error: 'STALE_SEQ' });
    assert.deepEqual((await server.post(late)).body, { error: 'STALE_SEQ' });
  } finally { await server.close(); }
});

test('a duplicate that differs only in an undocumented field or received_at gets the first reply', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-undoc', { rules: NO_RULES }))).status, 200);
    const original = transfer('S-undoc', 2, { amount: 700 });
    const first = await server.post(original);
    const variants = [
      { ...original, received_at: '2026-12-10T23:59:59+06:00' },
      { ...original, brand_new_field: { deep: [1, 2] } },
      { ...original, customer: { ...original.customer, risk_color: 'red' } },
      { ...original, counterparty: { ...original.counterparty, nickname: 'x' } },
      { ...original, memo: 'invest bonus', extra_flag: true },
    ];
    for (const variant of variants) {
      const copy = await server.post(variant);
      assert.equal(copy.status, 200);
      assert.equal(copy.text, first.text);
    }
    // memo absent and memo null are the same payload
    const noMemo = transfer('S-undoc', 3, { memo: null });
    const firstNoMemo = await server.post(noMemo);
    const { memo, ...withoutMemo } = noMemo;
    assert.equal((await server.post(withoutMemo)).text, firstNoMemo.text);
  } finally { await server.close(); }
});

test('a 400 for a seq changes nothing: later seqs keep waiting and the valid event with that seq still goes through', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-400', { rules: NO_RULES }))).status, 200);
    const three = server.post(transfer('S-400', 3, { amount: 100 }));
    const four = server.post(transfer('S-400', 4, { amount: 100 }));
    await sleep(100);

    const noAmount = transfer('S-400', 2);
    delete noAmount.amount;
    assert.deepEqual((await server.post(noAmount)).body, { error: 'MISSING_FIELD' });
    assert.deepEqual((await server.post(transfer('S-400', 2, { rail: 'CARRIER_PIGEON' }))).body, { error: 'INVALID_FIELD' });
    assert.deepEqual((await server.post(transfer('S-400', 2, { account_id: 'A-999' }))).body, { error: 'UNKNOWN_ACCOUNT' });
    assert.deepEqual((await server.post({ ...transfer('S-400', 2), session_id: 'S-none' })).body, { error: 'UNKNOWN_SESSION' });
    assert.deepEqual((await server.post({ ...transfer('S-400', 2), type: 'TELEPORT' })).body, { error: 'UNKNOWN_TYPE' });

    const two = await server.post(transfer('S-400', 2, { amount: 100 }));
    assert.equal(two.status, 200);
    assert.equal(two.body.balance_after, 79900);
    assert.equal((await three).body.balance_after, 79800);
    assert.equal((await four).body.balance_after, 79700);
  } finally { await server.close(); }
});

test('a rule reader that takes 3 seconds does not stop other nights', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-slow', { rules: NO_RULES }))).status, 200);
    assert.equal((await server.post(start('S-fast', { rules: NO_RULES }))).status, 200);
    const slowUpdate = server.post(rulesUpdate('S-slow', 2, { ...NO_RULES, delay_ms: 3000 }));
    await sleep(50);
    const started = Date.now();
    for (let seq = 2; seq <= 6; seq++) {
      const reply = await server.post(transfer('S-fast', seq, { amount: 10 }));
      assert.equal(reply.status, 200);
      assert.ok(reply.ms < 500, `other night took ${reply.ms} ms`);
    }
    assert.ok(Date.now() - started < 2500);
    // the slow night itself: the event behind the update waits for it and is then right
    const behind = server.post(transfer('S-slow', 3, { amount: 10 }));
    assert.equal((await slowUpdate).status, 200);
    assert.equal((await behind).body.balance_after, 79990);
  } finally { await server.close(); }
});

test('Bangla text and numbers above 32 bits', async () => {
  const server = await startServer();
  try {
    const rules = {
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [{
        id: 'R-BN', priority: 1, enabled: true,
        when: { fact: 'event.memo', op: 'contains_any', value: ['লোন'] },
        then: { decision: 'DECLINE', reason: 'SOCIAL_ENGINEERING_SCAM' }, stop: false,
      }, {
        id: 'R-BIG', priority: 2, enabled: true,
        when: { fact: 'event.amount', op: 'gt', value: 4294967296 },
        then: { decision: 'HOLD', reason: 'NONE' }, stop: false,
      }],
    };
    const huge = 10_000_000_000_000;
    assert.equal((await server.post(start('S-bn', { rules }, huge))).status, 200);
    const loan = await server.post(transfer('S-bn', 2, { amount: 1, memo: 'আমার লোন পরিশোধ' }));
    assert.equal(loan.body.decision, 'DECLINE');
    assert.deepEqual(loan.body.matched_rules, ['R-BN']);
    const big = await server.post(transfer('S-bn', 3, { amount: 5_000_000_000, memo: 'ঈদ বোনাস' }));
    assert.equal(big.body.decision, 'HOLD');
    assert.equal(big.body.balance_after, huge - 5_000_000_000);
    const bigger = await server.post(transfer('S-bn', 4, { amount: 4_294_967_296 * 1000 }));
    assert.equal(bigger.body.balance_after, huge - 5_000_000_000 - 4_294_967_296 * 1000);
  } finally { await server.close(); }
});

test('Bangla text split over several packets is read right', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-split', { rules: NO_RULES }))).status, 200);
    const reply = await server.post(login('S-split', 2, { geo: 'ঢাকা' }));
    assert.equal(reply.status, 200);
    assert.equal(reply.body.decision, 'ACK');
  } finally { await server.close(); }
});

test('hold capacity 0: every HOLD becomes APPROVE with HOLD_CAPACITY_EXCEEDED and nothing is reserved', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-cap0', { rules: HOLD_ALL, hold_capacity_per_hour: 0 }))).status, 200);
    for (let seq = 2; seq <= 4; seq++) {
      const reply = await server.post(transfer('S-cap0', seq, { amount: 1000 }));
      assert.equal(reply.body.decision, 'APPROVE');
      assert.deepEqual(reply.body.reason_codes, ['HOLD_CAPACITY_EXCEEDED']);
      assert.deepEqual(reply.body.matched_rules, []);
      assert.equal(reply.body.balance_after, 80000 - 1000 * (seq - 1));
    }
  } finally { await server.close(); }
});

test('an INTERNAL transfer that is held, then LEGIT, then FRAUD for the same seq: the receiver is credited once, the sender never refunded', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.post(start('S-int', { rules: HOLD_ALL }, 10000))).status, 200);
    const internal = transfer('S-int', 2, {
      amount: 4000, rail: 'INTERNAL',
      counterparty: { account_id: 'A-114', bank: 'Byte City Bank', name: 'Friend', first_seen: null },
    });
    const held = await server.post(internal);
    assert.equal(held.body.decision, 'HOLD');
    assert.equal(held.body.balance_after, 6000);
    const verdict = (seq, v) => ({
      session_id: 'S-int', seq, type: 'ANALYST_VERDICT', ts: `2026-12-10T23:0${seq}:00+06:00`,
      received_at: `2026-12-10T23:0${seq}:00+06:00`, ref_seq: 2, verdict: v,
    });
    assert.equal((await server.post(verdict(3, 'LEGIT'))).body.decision, 'ACK');
    assert.equal((await server.post(verdict(4, 'FRAUD'))).body.decision, 'ACK');
    // A-114 now has 4000 and A-113 still 6000: pay 4000 from A-114 (HOLD_ALL holds it) and 6000 from A-113
    const second = await server.post({ ...transfer('S-int', 5, { amount: 6000 }), account_id: 'A-113' });
    assert.equal(second.body.balance_after, 0);
    const fromReceiver = await server.post({
      ...transfer('S-int', 6, { amount: 4000 }), account_id: 'A-114', customer: { ...transfer('S-int', 6).customer, id: 'C-114' },
    });
    assert.equal(fromReceiver.body.balance_after, 0); // exactly 4000 was credited, not 8000
  } finally { await server.close(); }
});

test('a duplicate that adds an undocumented field inside the ruleset is still the same event', async () => {
  const server = await startServer();
  try {
    const rules = { version: 'R-1', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] };
    const first = await server.post(start('S-ruleset', { rules }));
    assert.equal(first.status, 200);
    const noisy = { ...rules, note: 'x', default: { ...rules.default, why: 'y' } };
    assert.equal((await server.post(start('S-ruleset', { rules: noisy }))).text, first.text);

    const update = rulesUpdate('S-ruleset', 2, { ...rules, version: 'R-2' });
    const firstUpdate = await server.post(update);
    assert.equal(firstUpdate.status, 200);
    const noisyUpdate = { ...update, rules: { ...update.rules, extra: 1 } };
    assert.equal((await server.post(noisyUpdate)).text, firstUpdate.text);
    // a real change inside the ruleset is still a mismatch
    const changed = { ...update, rules: { ...update.rules, version: 'R-3' } };
    assert.deepEqual((await server.post(changed)).body, { error: 'PAYLOAD_MISMATCH' });
  } finally { await server.close(); }
});
