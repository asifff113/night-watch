// Shared helpers for the engine tests: build a night, send events, write small rulesets.

import { createNight } from '../../src/engine/index.js';

const BASE_MS = Date.parse('2026-12-10T23:00:00+06:00');

// An ISO time in Dhaka, `minutes` after 23:00 on 10 Dec (negative = before). Seconds are optional.
export function at(minutes, seconds = 0) {
  const ms = BASE_MS + minutes * 60000 + seconds * 1000;
  return new Date(ms + 6 * 3600000).toISOString().replace('.000Z', '+06:00');
}

export const CUSTOMER_1 = {
  id: 'C-1', segment: 'SALARIED', age_band: '26-35', avg_monthly_out: 30000,
  home_geo: 'Rajshahi', account_age_days: 1000, last_active_days: 1,
};
export const CUSTOMER_2 = { ...CUSTOMER_1, id: 'C-2' };

export const ACCOUNTS = [
  { account_id: 'A-1', customer_id: 'C-1', balance: 100000 },
  { account_id: 'A-2', customer_id: 'C-2', balance: 50000 },
];

// ---------- rules ----------

export const leaf = (fact, op, value) => ({ fact, op, value });

export function rule(id, priority, when, decision, reason, extra = {}) {
  return {
    id, priority, enabled: true, when,
    then: { decision, reason, freeze: extra.freeze === true },
    stop: extra.stop === true,
    ...(extra.enabled === false ? { enabled: false } : {}),
  };
}

export function ruleset(rules, defaultRule = { decision: 'APPROVE', reason: 'NONE' }) {
  return { default: defaultRule, rules };
}

// A ruleset whose only rule reads the given facts and never changes the decision,
// so the reply's "facts" show their values.
export function readingFacts(...names) {
  const when = { any: names.map((name) => leaf(name, 'is_missing')) };
  return ruleset([rule('R-READ', 1, when, 'APPROVE', 'NONE')]);
}

// A rule that always matches.
export const ALWAYS = { all: [] };

// ---------- events ----------

export function startNight({ rules = ruleset([]), capacity = 5, accounts = ACCOUNTS } = {}) {
  const night = createNight({ hold_capacity_per_hour: capacity, accounts });
  night.setRules(rules);
  let seq = 1;
  // send(minute, partialEvent) fills in session, seq and times, and returns the reply.
  function send(minute, partial) {
    seq += 1;
    return night.process({
      session_id: 'S-1', seq, ts: at(minute), received_at: at(minute), ...partial,
    });
  }
  return { night, send, lastSeq: () => seq };
}

export const transfer = (amount, extra = {}) => ({
  type: 'TRANSFER', account_id: 'A-1', customer: CUSTOMER_1, rail: 'NPSB', amount,
  counterparty: { account_id: 'X-1', bank: 'Some Bank', name: 'Payee', first_seen: null },
  ...extra,
});

export const cashout = (amount, extra = {}) => ({
  type: 'MFS_CASHOUT', account_id: 'A-1', customer: CUSTOMER_1, amount, agent_id: 'AG-1', ...extra,
});

export const cardTxn = (amount, extra = {}) => ({
  type: 'CARD_TXN', account_id: 'A-1', customer: CUSTOMER_1, amount, card_id: 'CARD-1', ...extra,
});

export const billPay = (amount, extra = {}) => ({
  type: 'BILL_PAY', account_id: 'A-1', customer: CUSTOMER_1, amount, ...extra,
});

export const login = (success, extra = {}) => ({
  type: 'LOGIN', customer: CUSTOMER_1, device_id: 'D-1', success, ...extra,
});

export const verdict = (refSeq, word) => ({ type: 'ANALYST_VERDICT', ref_seq: refSeq, verdict: word });
