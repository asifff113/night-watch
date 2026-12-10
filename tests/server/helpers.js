// Shared test tools: sample events, fake engine and fake rule reader, and a running test server.
import { createApp } from '../../src/server/app.js';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CUSTOMER = {
  id: 'C-113', segment: 'SALARIED', age_band: '26-35', account_age_days: 1460,
  last_active_days: 1, avg_monthly_out: 30000, home_geo: 'Rajshahi',
};

const at = (seq) => `2026-12-10T23:${String(seq % 60).padStart(2, '0')}:00+06:00`;
const envelope = (session, seq, type) => ({
  session_id: session, seq, type, ts: at(seq), received_at: at(seq),
});

export function sessionStart(session = 'S-1', overrides = {}) {
  return {
    ...envelope(session, 1, 'SESSION_START'),
    config: {
      night_start: '2026-12-10T22:30:00+06:00',
      night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 5,
      gap_timeout_ms: 300,
      accounts: [
        { account_id: 'A-113', customer_id: 'C-113', balance: 80000 },
        { account_id: 'A-114', customer_id: 'C-114', balance: 5000 },
      ],
      rules: { version: 'R-1', tag: 'one', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
      ...overrides,
    },
  };
}

export const rulesUpdate = (session, seq, rules) => ({ ...envelope(session, seq, 'RULES_UPDATE'), rules });

export const login = (session, seq, extra = {}) => ({
  ...envelope(session, seq, 'LOGIN'), customer: { ...CUSTOMER }, device_id: 'D-ff02', geo: 'Dhaka', success: true, ...extra,
});

export const transfer = (session, seq, extra = {}) => ({
  ...envelope(session, seq, 'TRANSFER'),
  customer: { ...CUSTOMER },
  account_id: 'A-113', amount: 15000, rail: 'NPSB', device_id: 'D-ff02', geo: 'Dhaka',
  counterparty: { account_id: 'X-771', bank: 'Eastern Bank', name: 'Rakib Traders', first_seen: null },
  memo: 'invest bonus',
  ...extra,
});

export const sessionEnd = (session, seq) => envelope(session, seq, 'SESSION_END');

// A fake rule reader. rules.bad = true makes it throw; rules.delay_ms makes it slow.
export async function fakeCompileRuleset(rules) {
  if (rules.delay_ms) await sleep(rules.delay_ms);
  if (rules.bad) throw new Error('cannot read these rules');
  return { default: rules.default, rules: [], tag: rules.tag };
}

// A fake engine. `log` records what happened, in order, across all nights.
export function fakeCreateNight(log) {
  return (config) => {
    const accounts = new Set(config.accounts.map((a) => a.account_id));
    let tag = null;
    return {
      setRules(compiled) {
        tag = compiled.tag;
        log.push(`rules:${tag}`);
      },
      hasAccount: (id) => accounts.has(id),
      process(event) {
        log.push(`process:${event.type}:${event.seq}`);
        if (event.memo === 'boom') throw new Error('engine bug');
        return {
          decision: event.type === 'TRANSFER' ? 'APPROVE' : 'ACK',
          reason_codes: ['NONE'], matched_rules: [], actions: [], rules_tag: tag, seen: event,
        };
      },
    };
  };
}

// Starts the app on a free port. Returns { post, postRaw, get, log, close }.
export async function startTestServer() {
  const log = [];
  const server = createApp({ compileRuleset: fakeCompileRuleset, createNight: fakeCreateNight(log) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function postRaw(body, headers = {}) {
    const res = await fetch(`${base}/decide`, { method: 'POST', headers, body });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* leave json as null */ }
    return { status: res.status, body: json, text };
  }

  return {
    log,
    base,
    postRaw,
    post: (event) => postRaw(JSON.stringify(event), { 'content-type': 'application/json' }),
    get: (path) => fetch(`${base}${path}`),
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

// Sends SESSION_START and checks it was accepted.
export async function openNight(server, session = 'S-1', overrides = {}) {
  const reply = await server.post(sessionStart(session, overrides));
  if (reply.status !== 200) throw new Error(`SESSION_START failed: ${reply.text}`);
}

export const processLog = (log) => log.filter((line) => line.startsWith('process:'));
