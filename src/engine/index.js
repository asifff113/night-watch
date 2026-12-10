// The bank engine for one night: balances, holds, freezes, history, facts, and running the rules.
// Everything is synchronous. process() is called once per valid event, in seq order.

import { MONEY_IN, MONEY_OUT } from '../shared/keywords.js';
import { evaluateCondition, factNamesIn } from './conditions.js';
import { dhakaHourKey, getPath, isEchoedFactName, readFact } from './facts.js';
import { chooseOutcome } from './outcome.js';

const NO_RULES = { default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] };

// Compares strings by code point, not by UTF-16 unit.
function compareCodePoints(a, b) {
  const left = Array.from(a);
  const right = Array.from(b);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const difference = left[i].codePointAt(0) - right[i].codePointAt(0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

// Enabled rules only, lowest priority number first, ties broken by id.
function orderedEnabledRules(ruleset) {
  return ruleset.rules
    .filter((rule) => rule.enabled)
    .sort((a, b) => a.priority - b.priority || compareCodePoints(a.id, b.id));
}

// Names of the built-in facts and features read anywhere in the enabled rules, in rule order.
function echoedFactNames(rules) {
  const names = [];
  for (const rule of rules) {
    for (const name of factNamesIn(rule.when)) {
      if (isEchoedFactName(name) && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

function describeFacts(facts) {
  const names = Object.keys(facts);
  if (names.length === 0) return 'no facts were read';
  return `facts: ${names.map((name) => `${name}=${facts[name]}`).join(', ')}`;
}

function ackReply() {
  return { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] };
}

export function createNight(config) {
  const balances = new Map(config.accounts.map((account) => [account.account_id, account.balance]));
  const holdCapacity = config.hold_capacity_per_hour;
  const frozen = new Set();
  const history = [];              // { event, ts } for every event given to process(), in seq order
  const records = new Map();       // seq -> { event, decision, holdOpen }
  const fraudPayees = new Set();   // payees with a FRAUD verdict
  const holdsPerHour = new Map();  // Dhaka hour -> number of final HOLDs
  let rules = NO_RULES;
  let ordered = [];
  let factNames = [];

  function setRules(compiled) {
    rules = compiled;
    ordered = orderedEnabledRules(compiled);
    factNames = echoedFactNames(ordered);
  }

  function hasAccount(accountId) {
    return balances.has(accountId);
  }

  function credit(accountId, amount) {
    if (balances.has(accountId)) balances.set(accountId, balances.get(accountId) + amount);
  }

  function remember(event, ts, decision) {
    history.push({ event, ts });
    records.set(event.seq, { event, decision, holdOpen: decision === 'HOLD' });
  }

  function isInternalTransfer(event) {
    return event.type === 'TRANSFER' && event.rail === 'INTERNAL';
  }

  // ---------- money in ----------

  function processMoneyIn(event, ts) {
    credit(event.account_id, event.amount);
    remember(event, ts, 'APPROVE');
    return {
      ...ackReply(),
      decision: 'APPROVE',
      balance_after: balances.get(event.account_id),
      explanation: `APPROVE: ${event.type} of ${event.amount} credited to ${event.account_id}; no rules apply to money coming in.`,
    };
  }

  // ---------- money out ----------

  function refuse(event, ts, code, explanation) {
    remember(event, ts, 'DECLINE');
    return {
      decision: 'DECLINE',
      reason_codes: [code],
      matched_rules: [],
      actions: [],
      balance_after: balances.get(event.account_id),
      explanation,
    };
  }

  function readFacts(context) {
    const facts = {};
    for (const name of factNames) facts[name] = readFact(name, context);
    return facts;
  }

  // Runs the enabled rules in order. A matching rule with stop ends the evaluation.
  function matchingRules(context) {
    const matched = [];
    for (const rule of ordered) {
      if (!evaluateCondition(rule.when, (name) => readFact(name, context))) continue;
      matched.push(rule);
      if (rule.stop) break;
    }
    return matched;
  }

  function holdCapacityUsed(hourKey) {
    return (holdsPerHour.get(hourKey) || 0) >= holdCapacity;
  }

  function applyMoneyEffect(event, decision) {
    if (decision === 'DECLINE') return;
    balances.set(event.account_id, balances.get(event.account_id) - event.amount);
    if (decision === 'APPROVE' && isInternalTransfer(event)) {
      credit(getPath(event, 'counterparty.account_id'), event.amount);
    }
  }

  function explainRules(outcome, matched, facts, capacityExceeded) {
    const who = matched.length > 0 ? matched.map((rule) => rule.id).join(', ') : 'the default';
    const reasons = outcome.reason_codes.join(', ');
    if (capacityExceeded) {
      return `APPROVE instead of HOLD by ${who} (${reasons}): the analysts' hold capacity for this hour is used up; ${describeFacts(facts)}.`;
    }
    return `${outcome.decision} by ${who} (${reasons}); ${describeFacts(facts)}.`;
  }

  function processMoneyOut(event, ts) {
    const accountId = event.account_id;
    const balance = balances.get(accountId);
    if (frozen.has(accountId)) {
      return refuse(event, ts, 'ACCOUNT_FROZEN', `DECLINE: account ${accountId} is frozen (ACCOUNT_FROZEN).`);
    }
    if (balance < event.amount) {
      return refuse(event, ts, 'INSUFFICIENT_FUNDS',
        `DECLINE: available balance ${balance} is lower than the amount ${event.amount} (INSUFFICIENT_FUNDS).`);
    }

    const context = { event, ts, history, balance, fraudPayees };
    const facts = readFacts(context);
    const matched = matchingRules(context);
    const outcome = chooseOutcome(matched, rules.default);

    const hourKey = dhakaHourKey(ts);
    const capacityExceeded = outcome.decision === 'HOLD' && holdCapacityUsed(hourKey);
    if (capacityExceeded) {
      outcome.decision = 'APPROVE';
      outcome.reason_codes = ['HOLD_CAPACITY_EXCEEDED'];
    }
    if (outcome.decision === 'HOLD') holdsPerHour.set(hourKey, (holdsPerHour.get(hourKey) || 0) + 1);

    const actions = outcome.freeze ? [{ type: 'FREEZE', account_id: accountId }] : [];
    if (outcome.freeze) frozen.add(accountId);
    applyMoneyEffect(event, outcome.decision);
    remember(event, ts, outcome.decision);

    return {
      decision: outcome.decision,
      reason_codes: outcome.reason_codes,
      matched_rules: matched.map((rule) => rule.id),
      actions,
      balance_after: balances.get(accountId),
      facts,
      explanation: explainRules(outcome, matched, facts, capacityExceeded),
    };
  }

  // ---------- analyst verdicts ----------

  // Money effect of a verdict on a hold that is still open.
  function settleHold(record, verdict) {
    record.holdOpen = false;
    const { event } = record;
    if (verdict === 'FRAUD') credit(event.account_id, event.amount);
    if (verdict === 'LEGIT' && isInternalTransfer(event)) {
      credit(getPath(event, 'counterparty.account_id'), event.amount);
    }
  }

  function processVerdict(event, ts) {
    const record = records.get(event.ref_seq);
    if (record && record.holdOpen) settleHold(record, event.verdict);
    if (record && event.verdict === 'FRAUD' && record.event.type === 'TRANSFER') {
      const payee = getPath(record.event, 'counterparty.account_id');
      if (payee !== null) fraudPayees.add(payee);
    }
    remember(event, ts, 'ACK');
    return ackReply();
  }

  // ---------- the one entry point ----------

  function process(event) {
    const ts = Date.parse(event.ts);
    if (MONEY_IN.includes(event.type)) return processMoneyIn(event, ts);
    if (MONEY_OUT.includes(event.type)) return processMoneyOut(event, ts);
    if (event.type === 'ANALYST_VERDICT') return processVerdict(event, ts);
    remember(event, ts, 'ACK');
    return ackReply();
  }

  return { setRules, hasAccount, process };
}
