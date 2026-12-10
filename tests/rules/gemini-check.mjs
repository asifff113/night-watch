// Live accuracy and speed check for the Gemini rule reader. Not part of `npm test`: it calls the real API.
//   node tests/rules/gemini-check.mjs [model ...]     (needs GEMINI_API_KEY in the environment)
// For each model it runs two setups: one request per rule, and one request per ruleset.
// 13 rules: the 3 published ones plus 10 of ours. Costs 2 calls per model; PER_RULE=1 adds 5 more.
// The free tier allows 5 requests per minute per model, so per-rule requests only fit for 5 rules.
import { readRulesWithGemini } from '../../src/rules/gemini.js';

const MODELS = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite'];

const leaf = (fact, op, value) => ({ fact, op, value });
const out = (decision, reason, freeze, stop) => ({ then: { decision, reason, freeze }, stop });

const ATO_02 = {
  when: { all: [
    leaf('f.mins_since_sim_swap', 'lte', 60),
    leaf('counterparty.is_new', 'eq', true),
    { any: [leaf('event.amount', 'gte', 50000), leaf('f.out_count_10m', 'gte', 1)] },
  ] },
  ...out('DECLINE', 'ACCOUNT_TAKEOVER', true, true),
};

const CASES = [
  { id: 'P1', text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.", expected: ATO_02 },
  { id: 'P2', text: "Decline it as an account takeover and freeze the account when three things come together: the customer's latest SIM swap was 60 minutes ago or less, it's a transfer to a payee this customer has never paid before, and either the amount is at least 50000 Taka or this account already made at least 1 outgoing payment (a transfer, MFS cash-out, card payment or bill payment) in the 10 minutes before this one. Once that matches, don't check any further rules.", expected: ATO_02 },
  { id: 'P3', text: 'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.', expected: {
    when: { all: [leaf('f.failed_logins_45m', 'gte', 2), leaf('f.mins_since_sim_swap', 'lte', 60)] },
    ...out('HOLD', 'ACCOUNT_TAKEOVER', false, false) } },

  { id: 'C1', text: 'Hold it as card testing and keep checking the rest when this card made 4 or more card payments in the 10 minutes before this one.', expected: {
    when: leaf('f.card_count_10m', 'gte', 4), ...out('HOLD', 'CARD_TESTING', false, false) } },
  { id: 'C2', text: 'Either of these two things makes it mule activity, so decline it, freeze the account, and don\'t check any further rules: at least 3 different accounts sent transfers to this payee account in the 30 minutes before this event, this one included, or at least 4 different accounts sent transfers to this payee account in the 60 minutes before this event, not counting this one.', expected: {
    when: { any: [leaf('f.cp_senders_30m', 'gte', 3), leaf('f.payers_60m', 'gte', 4)] },
    ...out('DECLINE', 'MULE_ACTIVITY', true, true) } },
  { id: 'C3', text: 'When the transfer is sent by RTGS and the payee\'s bank is one of these: "Eastern Bank", "City Bank", approve it with no fraud reason and don\'t check any further rules.', expected: {
    when: { all: [leaf('event.rail', 'eq', 'RTGS'), leaf('event.counterparty.bank', 'in', ['Eastern Bank', 'City Bank'])] },
    ...out('APPROVE', 'NONE', false, true) } },
  { id: 'C4', text: 'Hold it for the analysts as a social engineering scam, and keep checking the rest, when both of these hold: the amount is more than 20000 Taka, and it is not the case that the memo contains any of these, ignoring case: "rent", "school fee".', expected: {
    when: { all: [leaf('event.amount', 'gt', 20000), { not: leaf('event.memo', 'contains_any', ['rent', 'school fee']) }] },
    ...out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false) } },
  { id: 'C5', text: 'If the device used has 3 or more failed logins in the 30 minutes before this event, decline it as an account takeover, freeze the account, and don\'t check any further rules.', expected: {
    when: leaf('f.dev_fail_30m', 'gte', 3), ...out('DECLINE', 'ACCOUNT_TAKEOVER', true, true) } },
  { id: 'C6', text: 'Hold it as mule activity and keep checking the rest when the account\'s outgoing payments (transfers, MFS cash-outs, card payments or bill payments) add up to more than 90000 Taka over the 30 minutes before this event, this event included.', expected: {
    when: leaf('f.out_sum_30m_inc', 'gt', 90000), ...out('HOLD', 'MULE_ACTIVITY', false, false) } },
  { id: 'C7', text: 'Decline it as an account takeover and don\'t check any further rules when the customer failed to log in 3 or more times in the 40 minutes before this event.', expected: {
    when: leaf('UNDEFINED', 'gte', 3), ...out('DECLINE', 'ACCOUNT_TAKEOVER', false, true) } },
  { id: 'C8', text: 'Keep checking the rest after you hold it with no fraud reason, when all of these hold: the customer\'s risk score is at least 80, this event is a card payment, and it was made online.', expected: {
    when: { all: [leaf('UNDEFINED', 'gte', 80), leaf('event.type', 'eq', 'CARD_TXN'), leaf('event.entry_mode', 'eq', 'ONLINE')] },
    ...out('HOLD', 'NONE', false, false) } },
  { id: 'C9', text: 'Decline it as a dormant reactivation, freeze the account, and keep checking the rest when the customer was last active more than 90 days ago and either the payee is one this customer has never paid before or the event\'s place is not exactly the customer\'s home place.', expected: {
    when: { all: [leaf('event.customer.last_active_days', 'gt', 90), { any: [leaf('counterparty.is_new', 'eq', true), leaf('txn.geo_is_home', 'eq', false)] }] },
    ...out('DECLINE', 'DORMANT_REACTIVATION', true, false) } },
  { id: 'C10', text: 'Hold it for the analysts as an account takeover, and don\'t check any further rules, if all of these hold: the customer\'s latest password reset was 30 minutes ago or less, the reset method is one of these: "CALL_CENTER", "SMS_OTP", and either the balance just before this event is at least 100000 Taka or both of these: the amount is at least 25000 Taka and the payee has been confirmed as a fraudster.', expected: {
    when: { all: [
      leaf('f.mins_since_reset', 'lte', 30),
      leaf('f.last_reset_method', 'in', ['CALL_CENTER', 'SMS_OTP']),
      { any: [leaf('account.balance', 'gte', 100000), { all: [leaf('event.amount', 'gte', 25000), leaf('counterparty.confirmed_fraud', 'eq', true)] }] },
    ] },
    ...out('HOLD', 'ACCOUNT_TAKEOVER', false, true) } },
];

// Same meaning, written one way: children of all/any and list values sorted.
function canonical(node) {
  if (node.all || node.any) {
    const key = node.all ? 'all' : 'any';
    return { [key]: node[key].map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) };
  }
  if (node.not) return { not: canonical(node.not) };
  // "equals false" and "is not equal to true" mean the same on a boolean fact.
  if (node.op === 'eq' && node.value === false) return { fact: node.fact, op: 'neq', value: true };
  const sortable = (node.op === 'in' || node.op === 'not_in' || node.op === 'contains_any');
  return { fact: node.fact, op: node.op, value: sortable ? [...node.value].sort() : node.value };
}
const same = (a, b) => JSON.stringify({ ...a, when: canonical(a.when) }) === JSON.stringify({ ...b, when: canonical(b.when) });

const toRules = (cases) => cases.map((c, i) => ({ id: c.id, priority: 10 * (i + 1), enabled: true, text: c.text }));
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function runSetup(model, cases, perRule) {
  const calls = [];
  const started = Date.now();
  const result = await readRulesWithGemini(toRules(cases), {
    model, perRule, timeoutMs: 20000, onCall: (c) => calls.push(c),
  });
  const wallMs = Date.now() - started;
  const wrong = cases.filter((c) => result.has(c.id) && !same(result.get(c.id), c.expected)).map((c) => c.id);
  const missing = cases.filter((c) => !result.has(c.id)).map((c) => c.id);
  const correct = cases.length - wrong.length - missing.length;
  const statuses = {};
  for (const c of calls) statuses[c.status] = (statuses[c.status] ?? 0) + 1;
  return { model, mode: perRule ? 'per-rule' : 'per-ruleset', rules: cases.length, correct, wrong, missing, wallMs, calls, statuses };
}

function show(r) {
  const ms = r.calls.map((c) => c.ms);
  console.log(`${r.model.padEnd(22)} ${r.mode.padEnd(12)} rules=${String(r.rules).padStart(2)} correct=${r.correct}/${r.rules}`
    + ` wall=${r.wallMs}ms call median=${median(ms)}ms max=${Math.max(...ms)}ms`
    + ` http=${JSON.stringify(r.statuses)}`);
  for (const c of r.calls.filter((k) => k.status !== 200)) console.log(`   http ${c.status} ${c.error ?? ''} ${(c.detail ?? '').replace(/\s+/g, ' ').slice(0, 160)}`);
  if (r.wrong.length) console.log(`   wrong:   ${r.wrong.join(', ')}`);
  if (r.missing.length) console.log(`   missing: ${r.missing.join(', ')}`);
  return r;
}

const models = process.argv.length > 2 ? process.argv.slice(2) : MODELS;
if (!process.env.GEMINI_API_KEY) { console.log('GEMINI_API_KEY is not set.'); process.exit(1); }
let totalCalls = 0;
let rateLimited = 0;
for (const model of models) {
  const runs = process.env.PER_RULE === 'only' ? [] : [
    await runSetup(model, CASES, false),
    await runSetup(model, CASES.slice(0, 5), false),
  ];
  // 5 calls at once: the whole free-tier minute for one model.
  if (process.env.PER_RULE) runs.push(await runSetup(model, CASES.slice(0, 5), true));
  for (const r of runs) {
    show(r);
    totalCalls += r.calls.length;
    rateLimited += r.calls.filter((c) => c.status === 429).length;
  }
}
console.log(`total calls=${totalCalls} http429=${rateLimited}`);
