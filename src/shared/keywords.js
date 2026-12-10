// Every keyword a rule may read, from the official keyword table
// (Rule Language, pages 9-15). This file is the shared contract between:
//   - the rule reader  (which English phrase means which keyword), and
//   - the engine       (how each keyword's value is computed).
// A name that is not listed here is "undefined": a rule reading it reads a missing fact.

export const MONEY_IN = ['SALARY_CREDIT', 'REMITTANCE_IN'];
export const MONEY_OUT = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];

export const EVENT_TYPES = [
  'SESSION_START', 'SESSION_END', 'RULES_UPDATE', 'ANALYST_VERDICT',
  'LOGIN', 'DEVICE_CHANGE', 'SIM_SWAP', 'PASSWORD_RESET', 'BENEFICIARY_ADD',
  ...MONEY_IN, ...MONEY_OUT,
];

// Fields of the current event that a rule may read. Never echoed in "facts".
export const EVENT_FIELDS = [
  'event.type', 'event.amount', 'event.account_id',
  'event.customer.id', 'event.customer.segment', 'event.customer.age_band',
  'event.customer.account_age_days', 'event.customer.last_active_days',
  'event.customer.avg_monthly_out', 'event.customer.home_geo',
  'event.geo', 'event.device_id', 'event.rail', 'event.memo',
  'event.counterparty.account_id', 'event.counterparty.bank',
  'event.counterparty.name', 'event.counterparty.first_seen',
  'event.agent_id', 'event.card_id',
  'event.merchant.id', 'event.merchant.category', 'event.merchant.country',
  'event.entry_mode', 'event.biller_category', 'event.source', 'event.source_country',
  'event.success', 'event.old_device_id', 'event.new_device_id', 'event.method',
  'event.beneficiary.account_id', 'event.beneficiary.bank', 'event.beneficiary.name',
  'event.ref_seq', 'event.verdict',
];

// Built-in facts. Echoed in "facts" when an enabled rule reads them.
export const BUILT_INS = [
  'account.balance',                         // available balance just before this event
  'txn.hour',                                // Dhaka clock hour 0-23
  'txn.geo_is_home',                         // geo === customer.home_geo; missing if the event has no geo
  'txn.amount_pct_of_monthly_avg',           // floor(amount * 100 / max(1, avg_monthly_out))
  'counterparty.is_new',                     // TRANSFER only: first_seen is null
  'counterparty.first_seen_days',            // TRANSFER only: Dhaka calendar days since first_seen; missing if null
  'counterparty.confirmed_fraud',            // TRANSFER only: payee had a FRAUD verdict earlier tonight
  'counterparty.mins_since_beneficiary_add', // TRANSFER only: minutes since this customer last added this payee
];

// Features. Echoed in "facts" when an enabled rule reads them.
//   agg     count | distinct | sum | max | last | minutes
//   types   past event types that count
//   key     a past event counts only if it has the same value here as the current event;
//           if the current event has no value here, the feature is missing (null)
//   window  minutes before the current event, both ends included; absent = the whole night
//   where   extra filter on the past event
//   inc     true: the current event also counts if it qualifies
//   of      the field that is counted distinct, summed, maximised or returned
//   empty   the value when nothing counts (0, or null for missing)
const OUT = MONEY_OUT;
const FAILED = { path: 'success', eq: false };

const count = (types, key, window, where) =>
  ({ agg: 'count', types, key, window, where, empty: 0 });
const sum = (types, key, window, extra = {}) =>
  ({ agg: 'sum', of: 'amount', types, key, window, empty: 0, ...extra });
const max = (types, key, window, extra = {}) =>
  ({ agg: 'max', of: 'amount', types, key, window, empty: null, ...extra });
const distinct = (of, types, key, window, extra = {}) =>
  ({ agg: 'distinct', of, types, key, window, empty: 0, ...extra });
const last = (of, types, key) => ({ agg: 'last', of, types, key, empty: null });
const minutes = (types, key, where) => ({ agg: 'minutes', types, key, where, empty: null });

const PAYEE = 'counterparty.account_id';

export const FEATURES = {
  // Outgoing payments (all four kinds) of the same account
  'f.out_count_10m': count(OUT, 'account_id', 10),
  'f.out_count_15m': count(OUT, 'account_id', 15),
  'f.out_count_20m': count(OUT, 'account_id', 20),
  'f.out_count_25m': count(OUT, 'account_id', 25),
  'f.out_count_30m': count(OUT, 'account_id', 30),
  'f.out_cnt_60m': count(OUT, 'account_id', 60),
  'f.out_sum_15m': sum(OUT, 'account_id', 15),
  'f.out_sum_30m': sum(OUT, 'account_id', 30),
  'f.out_sum_60m': sum(OUT, 'account_id', 60),
  'f.out_sum_90m': sum(OUT, 'account_id', 90),
  'f.out_sum_30m_inc': sum(OUT, 'account_id', 30, { inc: true }),
  'f.mins_since_out': minutes(OUT, 'account_id'),

  // Transfers
  'f.tr_max_60m': max(['TRANSFER'], 'account_id', 60),
  'f.out_new_sum_90m': sum(['TRANSFER'], 'account_id', 90,
    { where: { path: 'counterparty.first_seen', missing: true } }),
  'f.cust_amt_60m': sum(['TRANSFER', 'LOGIN'], 'customer.id', 60),
  'f.last_memo': last('memo', ['TRANSFER'], 'account_id'),
  'f.last_out_memo': last('memo', ['TRANSFER', 'MFS_CASHOUT'], 'account_id'),

  // Different accounts that sent transfers to the same payee
  'f.senders_15m': distinct('account_id', ['TRANSFER'], PAYEE, 15, { inc: true }),
  'f.cp_senders_30m': distinct('account_id', ['TRANSFER'], PAYEE, 30, { inc: true }),
  'f.senders_to_cp_60m': distinct('account_id', ['TRANSFER'], PAYEE, 60, { inc: true }),
  'f.payers_60m': distinct('account_id', ['TRANSFER'], PAYEE, 60),

  // MFS cash-outs
  'f.cashouts_10m': count(['MFS_CASHOUT'], 'account_id', 10),
  'f.cash_count_60m': count(['MFS_CASHOUT'], 'customer.id', 60),
  'f.cash_max_45m': max(['MFS_CASHOUT'], 'account_id', 45),
  'f.agents_90m': distinct('agent_id', ['MFS_CASHOUT'], 'account_id', 90, { inc: true }),

  // Card payments of the same card
  'f.card_cnt_5m': count(['CARD_TXN'], 'card_id', 5),
  'f.card_count_10m': count(['CARD_TXN'], 'card_id', 10),
  'f.card_txn_15m': count(['CARD_TXN'], 'card_id', 15),
  'f.card_30m': count(['CARD_TXN'], 'card_id', 30),
  'f.small_card_10m': count(['CARD_TXN'], 'card_id', 10, { path: 'amount', lte: 100 }),
  'f.card_max_30m': max(['CARD_TXN'], 'card_id', 30),
  'f.card_max_120m': max(['CARD_TXN'], 'card_id', 120, { inc: true }),

  // Bill payments
  'f.bills_20m': count(['BILL_PAY'], 'account_id', 20),

  // Logins of the same customer
  'f.failed_logins_20m': count(['LOGIN'], 'customer.id', 20, FAILED),
  'f.failed_25m': count(['LOGIN'], 'customer.id', 25, FAILED),
  'f.failed_logins_30m': count(['LOGIN'], 'customer.id', 30, FAILED),
  'f.failed_logins_45m': count(['LOGIN'], 'customer.id', 45, FAILED),
  'f.failed_logins_60m': count(['LOGIN'], 'customer.id', 60, FAILED),
  'f.devices_60m': distinct('device_id', ['LOGIN'], 'customer.id', 60),
  'f.mins_since_fail': minutes(['LOGIN'], 'customer.id', FAILED),
  'f.mins_since_login': minutes(['LOGIN'], 'customer.id', { path: 'success', eq: true }),

  // The same device
  'f.dev_fail_30m': count(['LOGIN'], 'device_id', 30, FAILED),
  'f.dev_people_60m': distinct('customer.id', ['LOGIN', 'TRANSFER'], 'device_id', 60),
  'f.dev_big_60m': count(['TRANSFER', 'MFS_CASHOUT'], 'device_id', 60, { path: 'amount', gte: 10000 }),

  // Account changes of the same customer
  'f.mins_since_sim_swap': minutes(['SIM_SWAP'], 'customer.id'),
  'f.mins_since_device_change': minutes(['DEVICE_CHANGE'], 'customer.id'),
  'f.mins_since_reset': minutes(['PASSWORD_RESET'], 'customer.id'),
  'f.last_reset_method': last('method', ['PASSWORD_RESET'], 'customer.id'),
  'f.new_device': last('new_device_id', ['DEVICE_CHANGE'], 'customer.id'),
};

// Names that may appear in a reply's "facts".
export const isEchoedFact = (name) => BUILT_INS.includes(name) || name in FEATURES;
