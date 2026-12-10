import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestServer, openNight, sessionStart, rulesUpdate, login, transfer, sessionEnd, sleep, processLog,
} from './helpers.js';

const seqsProcessed = (log) => processLog(log).map((line) => Number(line.split(':')[2]));
const goodRules = (tag) => ({ default: { decision: 'APPROVE', reason: 'NONE' }, tag, rules: [] });

// Runs a test body with its own fresh server.
function serverTest(name, body) {
  test(name, async () => {
    const server = await startTestServer();
    try { await body(server); } finally { await server.close(); }
  });
}

serverTest('SESSION_START is answered with ACK', async (server) => {
  const reply = await server.post(sessionStart('S-1'));
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body, { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] });
});

serverTest('events 4 then 3: both answered, processed as 3 then 4', async (server) => {
  await openNight(server);
  await server.post(login('S-1', 2));
  const four = server.post(login('S-1', 4));
  await sleep(50);
  const three = await server.post(login('S-1', 3));
  const fourReply = await four;
  assert.equal(three.status, 200);
  assert.equal(fourReply.status, 200);
  assert.deepEqual(seqsProcessed(server.log), [2, 3, 4]);
});

serverTest('a lost event: the later one is answered after the gap timeout (1.5 s plus the 300 ms grace), then the late copy is 409 STALE_SEQ', async (server) => {
  await openNight(server, 'S-1', { gap_timeout_ms: 1500 });
  const started = Date.now();
  const five = await server.post(login('S-1', 5)); // seq 2, 3, 4 never arrive
  const waited = Date.now() - started;
  assert.equal(five.status, 200);
  assert.ok(waited >= 1700 && waited < 2500, `waited ${waited} ms`);
  assert.deepEqual(seqsProcessed(server.log), [5]);

  for (const lateSeq of [2, 3, 4]) {
    const late = await server.post(login('S-1', lateSeq));
    assert.equal(late.status, 409);
    assert.deepEqual(late.body, { error: 'STALE_SEQ' });
  }
  const six = await server.post(login('S-1', 6)); // the night went on from 5
  assert.equal(six.status, 200);
  assert.deepEqual(seqsProcessed(server.log), [5, 6]);
});

serverTest('gaps do not add up: two lost events cost one timeout, not two', async (server) => {
  await openNight(server, 'S-1', { gap_timeout_ms: 400 });
  const started = Date.now();
  // seq 2 and seq 5 are lost. 3 and 4 wait for 2; 6 waits for 5.
  const replies = await Promise.all([login('S-1', 3), login('S-1', 4), login('S-1', 6)].map((e) => server.post(e)));
  const waited = Date.now() - started;
  assert.deepEqual(replies.map((r) => r.status), [200, 200, 200]);
  assert.ok(waited < 1100, `three events took ${waited} ms (two timeouts would be 1400 ms)`);
  assert.deepEqual(seqsProcessed(server.log), [3, 4, 6]);
});

serverTest('each waiting event has its own clock, started when it arrived', async (server) => {
  await openNight(server, 'S-1', { gap_timeout_ms: 600 });
  const startedFive = Date.now();
  const five = server.post(login('S-1', 5)).then(() => Date.now() - startedFive); // waits for 2, 3, 4
  await sleep(500);
  const startedNine = Date.now();
  const nine = server.post(login('S-1', 9)).then(() => Date.now() - startedNine); // waits for 6, 7, 8
  const [fiveWaited, nineWaited] = await Promise.all([five, nine]);
  assert.ok(fiveWaited >= 850 && fiveWaited < 1000, `five waited ${fiveWaited}`);
  // Each wait is 600 + 300 grace = 900 ms. Five is processed at 900 ms. Nine's wait started at 500 ms, so it is
  // answered at 1400 ms (waited 900), not at 1800 ms (a new wait that starts only after five).
  assert.ok(nineWaited >= 850 && nineWaited < 1100, `nine waited ${nineWaited}`);
  assert.deepEqual(seqsProcessed(server.log), [5, 9]);
});

serverTest('a duplicate of a processed event gets exactly the first reply', async (server) => {
  await openNight(server);
  const first = await server.post(transfer('S-1', 2));
  const again = await server.post({ ...transfer('S-1', 2), received_at: '2026-12-10T23:59:00+06:00' });
  assert.equal(again.status, 200);
  assert.equal(again.text, first.text);
  assert.deepEqual(seqsProcessed(server.log), [2]); // the engine saw it once
});

serverTest('a duplicate after a RULES_UPDATE still gets the first reply', async (server) => {
  await openNight(server);
  const before = await server.post(transfer('S-1', 2));
  assert.equal(before.body.rules_tag, 'one');
  const update = await server.post(rulesUpdate('S-1', 3, goodRules('two')));
  assert.equal(update.status, 200);
  const after = await server.post(transfer('S-1', 4));
  assert.equal(after.body.rules_tag, 'two');

  const duplicate = await server.post(transfer('S-1', 2));
  assert.equal(duplicate.text, before.text);
  const updateAgain = await server.post(rulesUpdate('S-1', 3, goodRules('two')));
  assert.equal(updateAgain.status, 200);
  assert.deepEqual(seqsProcessed(server.log), [2, 4]);
});

serverTest('the same payload with other key order, undocumented fields, memo absent vs null, is a duplicate', async (server) => {
  await openNight(server);
  const original = transfer('S-1', 2, { memo: null });
  const first = await server.post(original);

  const noMemo = { ...original };
  delete noMemo.memo;
  const shuffled = Object.fromEntries(Object.entries({ ...noMemo, extra: 'ignored', note: { a: 1 } }).reverse());
  shuffled.customer = { ...shuffled.customer, nickname: 'ignored too' };
  shuffled.counterparty = Object.fromEntries(Object.entries(shuffled.counterparty).reverse());
  const again = await server.post(shuffled);
  assert.equal(again.status, 200);
  assert.equal(again.text, first.text);
});

serverTest('the engine gets documented fields only', async (server) => {
  await openNight(server);
  const sent = { ...transfer('S-1', 2), secret_extra: 'x' };
  sent.customer = { ...sent.customer, extra_inside: 1 };
  const reply = await server.post(sent);
  assert.equal('secret_extra' in reply.body.seen, false);
  assert.equal('extra_inside' in reply.body.seen.customer, false);
  assert.equal(reply.body.seen.amount, 15000);
});

serverTest('PAYLOAD_MISMATCH: same seq, different payload (processed, and waiting)', async (server) => {
  await openNight(server);
  await server.post(transfer('S-1', 2));
  const changed = await server.post(transfer('S-1', 2, { amount: 15001 }));
  assert.equal(changed.status, 409);
  assert.deepEqual(changed.body, { error: 'PAYLOAD_MISMATCH' });
  const otherType = await server.post(login('S-1', 2));
  assert.deepEqual(otherType.body, { error: 'PAYLOAD_MISMATCH' });
  const startAgain = await server.post(sessionStart('S-1', { hold_capacity_per_hour: 6 }));
  assert.equal(startAgain.status, 409);

  const waiting = server.post(login('S-1', 4));
  await sleep(30);
  const waitingChanged = await server.post(login('S-1', 4, { geo: 'Sylhet' }));
  assert.equal(waitingChanged.status, 409);
  assert.deepEqual(waitingChanged.body, { error: 'PAYLOAD_MISMATCH' });
  await server.post(login('S-1', 3));
  assert.equal((await waiting).status, 200);
});

serverTest('a copy of a waiting event waits too and gets the same reply', async (server) => {
  await openNight(server);
  const original = server.post(transfer('S-1', 4));
  await sleep(30);
  const copy = server.post({ ...transfer('S-1', 4), received_at: '2026-12-10T23:59:00+06:00' });
  await sleep(30);
  assert.equal((await server.post(login('S-1', 2))).status, 200);
  assert.equal((await server.post(login('S-1', 3))).status, 200); // now 4 is next, for both copies
  const [a, b] = await Promise.all([original, copy]);
  assert.equal(a.status, 200);
  assert.equal(a.text, b.text);
  assert.deepEqual(seqsProcessed(server.log).filter((n) => n === 4), [4]); // processed once
});

serverTest('a 400 uses no seq: a valid event with that seq is accepted afterwards', async (server) => {
  await openNight(server);
  const bad = await server.post(transfer('S-1', 2, { amount: -5 }));
  assert.equal(bad.status, 400);
  const badAccount = await server.post(transfer('S-1', 2, { account_id: 'A-999' }));
  assert.equal(badAccount.status, 400);
  const good = await server.post(transfer('S-1', 2));
  assert.equal(good.status, 200);
  assert.deepEqual(seqsProcessed(server.log), [2]);
});

serverTest('a 400 for a future seq does not block or skip anything', async (server) => {
  await openNight(server);
  assert.equal((await server.post(transfer('S-1', 3, { rail: 'SWIFT' }))).status, 400);
  const three = server.post(login('S-1', 3));
  await sleep(30);
  assert.equal((await server.post(login('S-1', 2))).status, 200);
  assert.equal((await three).status, 200);
  assert.deepEqual(seqsProcessed(server.log), [2, 3]);
});

serverTest('422 on SESSION_START: rules stay empty, the night goes on, a duplicate gets the same 422', async (server) => {
  const bad = sessionStart('S-1');
  bad.config.rules = { default: { decision: 'HOLD', reason: 'NONE' }, tag: 'bad', bad: true };
  const first = await server.post(bad);
  assert.equal(first.status, 422);
  assert.deepEqual(first.body, { error: 'COMPILATION_FAILED' });
  assert.ok(server.log.includes('rules:undefined'), 'default-only rules were installed');

  const again = await server.post(bad);
  assert.equal(again.status, 422);
  assert.equal(again.text, first.text);

  const next = await server.post(login('S-1', 2)); // seq 1 was used up
  assert.equal(next.status, 200);
});

serverTest('422 on RULES_UPDATE keeps the old rules, uses up the seq, and its duplicate gets 422', async (server) => {
  await openNight(server);
  const bad = rulesUpdate('S-1', 2, { ...goodRules('broken'), bad: true });
  const first = await server.post(bad);
  assert.equal(first.status, 422);
  assert.deepEqual(first.body, { error: 'COMPILATION_FAILED' });
  assert.equal((await server.post(bad)).text, first.text);

  const after = await server.post(transfer('S-1', 3));
  assert.equal(after.body.rules_tag, 'one'); // old rules still in force
  const late = await server.post(login('S-1', 2));
  assert.equal(late.status, 409);
});

serverTest('events after a RULES_UPDATE wait while it compiles, and use the new rules', async (server) => {
  await openNight(server);
  const update = server.post(rulesUpdate('S-1', 2, { ...goodRules('slow'), delay_ms: 200 }));
  await sleep(20);
  const started = Date.now();
  const after = await server.post(transfer('S-1', 3));
  assert.ok(Date.now() - started >= 120, 'waited for the compile');
  assert.equal(after.body.rules_tag, 'slow');
  assert.equal((await update).status, 200);
});

serverTest('30 shuffled simultaneous events on one night are processed in order', async (server) => {
  await openNight(server, 'S-1', { gap_timeout_ms: 1500 });
  const seqs = Array.from({ length: 30 }, (_, i) => i + 2);
  for (let i = seqs.length - 1; i > 0; i -= 1) { // Fisher-Yates shuffle
    const j = Math.floor(Math.random() * (i + 1));
    [seqs[i], seqs[j]] = [seqs[j], seqs[i]];
  }
  const started = Date.now();
  const replies = await Promise.all(seqs.map((seq) => (
    seq % 3 === 0 ? server.post(transfer('S-1', seq)) : server.post(login('S-1', seq))
  )));
  assert.ok(replies.every((r) => r.status === 200));
  assert.ok(Date.now() - started < 1000, 'no gap timeout was needed');
  assert.deepEqual(seqsProcessed(server.log), Array.from({ length: 30 }, (_, i) => i + 2));
  replies.forEach((reply, i) => assert.equal(reply.body.seen.seq, seqs[i]));
});

serverTest('two nights at once, same seqs and account ids, stay independent', async (server) => {
  await Promise.all([openNight(server, 'S-A'), openNight(server, 'S-B')]);
  const jobs = [];
  for (const session of ['S-A', 'S-B']) {
    for (const seq of [4, 3, 2]) {
      jobs.push(server.post(transfer(session, seq, { amount: seq * 100 + (session === 'S-A' ? 1 : 2) })));
    }
  }
  const replies = await Promise.all(jobs);
  assert.ok(replies.every((r) => r.status === 200));
  replies.forEach((reply, i) => {
    const session = i < 3 ? 'S-A' : 'S-B';
    assert.equal(reply.body.seen.session_id, session);
  });
  // Seqs 2, 3, 4 each ran once per night.
  assert.deepEqual([...seqsProcessed(server.log)].sort(), [2, 2, 3, 3, 4, 4]);
  // A duplicate in one night is not confused with the other night's event of the same seq.
  const dupA = await server.post(transfer('S-A', 3, { amount: 301 }));
  assert.equal(dupA.body.seen.amount, 301);
  const mismatchB = await server.post(transfer('S-B', 3, { amount: 301 }));
  assert.equal(mismatchB.status, 409);
});

serverTest('a slow rule compile in one night does not delay another night', async (server) => {
  await openNight(server, 'S-slow');
  await openNight(server, 'S-fast');
  const slow = server.post(rulesUpdate('S-slow', 2, { ...goodRules('slow'), delay_ms: 500 }));
  await sleep(20);
  const started = Date.now();
  const fast = await server.post(transfer('S-fast', 2));
  assert.equal(fast.status, 200);
  assert.ok(Date.now() - started < 250, 'the other night was not held up');
  assert.equal((await slow).status, 200);
});

serverTest('SESSION_END is processed in order like any other event', async (server) => {
  await openNight(server);
  const end = server.post(sessionEnd('S-1', 3));
  await sleep(20);
  await server.post(login('S-1', 2));
  assert.equal((await end).status, 200);
  assert.deepEqual(seqsProcessed(server.log), [2, 3]);
});
