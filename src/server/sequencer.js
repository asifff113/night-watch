// Puts the events of each night in seq order, answers duplicates, and runs one event at a time.
//
// Every night (session) keeps:
//   entries  every event we accepted, by seq. An entry is 'waiting', 'processing' or 'done'.
//            Its `replied` promise settles with the one reply that seq will ever get.
//   next     the seq that may be processed now
//
// submit(event) gets a validated, normalized event and returns a promise of { status, text }.

import { accountsToCheck, payloadKey } from './validate.js';

const GAP_GRACE_MS = 300; // extra wait so a CPU stall cannot fire the timer before an event already in the socket is read
const COMPILE_LIMIT_MS = 7000; // the rule reader promises 6 s; do not let a hang stall a night

const ACK = {
  decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [],
};

const makeReply = (status, body) => ({ status, text: JSON.stringify(body) });
const errorReply = (status, code) => makeReply(status, { error: code });

function compileWithLimit(compileRuleset, rules) {
  let timer;
  const tooSlow = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('compileRuleset took too long')), COMPILE_LIMIT_MS);
  });
  const compiling = Promise.resolve().then(() => compileRuleset(rules));
  return Promise.race([compiling, tooSlow]).finally(() => clearTimeout(timer));
}

export function createSequencer({ compileRuleset, createNight }) {
  const sessions = new Map(); // session_id -> session

  function startSession(event) {
    const night = createNight(event.config);
    const session = {
      night,
      next: 1,
      entries: new Map(),
      busy: false, // true while the drain loop is running
      timer: null, // the gap timer
      gapMs: event.config.gap_timeout_ms,
    };
    sessions.set(event.session_id, session);
    return session;
  }

  function addEntry(session, event, key) {
    const entry = { event, key, state: 'waiting', arrivedAt: Date.now() };
    entry.replied = new Promise((resolve) => { entry.reply = resolve; });
    session.entries.set(event.seq, entry);
    return entry;
  }

  const waitingEntries = (session) => [...session.entries.values()].filter((e) => e.state === 'waiting');

  // ---- Running one event ----

  async function handleSessionStart(session, event) {
    try {
      const compiled = await compileWithLimit(compileRuleset, event.config.rules);
      session.night.setRules(compiled);
      return makeReply(200, ACK);
    } catch (error) {
      console.error('SESSION_START rules failed to compile:', error);
      session.night.setRules({ default: event.config.rules.default, rules: [] });
      return errorReply(422, 'COMPILATION_FAILED');
    }
  }

  async function handleRulesUpdate(session, event) {
    let compiled;
    try {
      compiled = await compileWithLimit(compileRuleset, event.rules);
    } catch (error) {
      console.error('RULES_UPDATE failed to compile, keeping the old rules:', error);
      return errorReply(422, 'COMPILATION_FAILED');
    }
    session.night.setRules(compiled);
    return makeReply(200, ACK);
  }

  async function runEvent(session, event) {
    try {
      if (event.type === 'SESSION_START') return await handleSessionStart(session, event);
      if (event.type === 'RULES_UPDATE') return await handleRulesUpdate(session, event);
      return makeReply(200, session.night.process(event));
    } catch (error) {
      console.error(`Unexpected error on ${event.type} seq ${event.seq}:`, error);
      return errorReply(500, 'INTERNAL_ERROR');
    }
  }

  // ---- The drain loop: process every event that is now in order, one at a time ----

  async function drain(session) {
    if (session.busy) return;
    session.busy = true;
    clearTimeout(session.timer);
    try {
      let entry = session.entries.get(session.next);
      while (entry && entry.state === 'waiting') {
        entry.state = 'processing';
        entry.reply(await runEvent(session, entry.event)); // settles `replied` for everyone
        entry.state = 'done';
        session.next += 1;
        entry = session.entries.get(session.next);
      }
    } catch (error) {
      console.error('Unexpected error while draining a night:', error);
    } finally {
      session.busy = false;
      armGapTimer(session);
    }
  }

  // ---- The gap timer: give up missing events once the earliest waiting event has waited long enough ----

  function armGapTimer(session) {
    clearTimeout(session.timer);
    const waiting = waitingEntries(session);
    if (waiting.length === 0) return;
    const earliestArrival = Math.min(...waiting.map((e) => e.arrivedAt));
    const delay = Math.max(0, earliestArrival + session.gapMs + GAP_GRACE_MS - Date.now());
    session.timer = setTimeout(() => giveUpMissing(session), delay);
  }

  function giveUpMissing(session) {
    if (session.busy) return; // the drain loop re-arms the timer when it finishes
    const waiting = waitingEntries(session);
    if (waiting.length === 0) return;
    session.next = Math.min(...waiting.map((e) => e.event.seq)); // skip the missing seqs
    drain(session);
  }

  // ---- Entry point ----

  function submit(event) {
    let session = sessions.get(event.session_id);
    if (!session) {
      if (event.type !== 'SESSION_START') return Promise.resolve(errorReply(400, 'UNKNOWN_SESSION'));
      session = startSession(event);
    }

    const key = payloadKey(event);
    const known = session.entries.get(event.seq);
    if (known) {
      return known.key === key ? known.replied : Promise.resolve(errorReply(409, 'PAYLOAD_MISMATCH'));
    }
    if (event.seq < session.next) return Promise.resolve(errorReply(409, 'STALE_SEQ'));

    const unknownAccount = accountsToCheck(event).some((id) => !session.night.hasAccount(id));
    if (unknownAccount) return Promise.resolve(errorReply(400, 'UNKNOWN_ACCOUNT'));

    const entry = addEntry(session, event, key);
    drain(session); // processes it now if it is in order, otherwise starts the gap timer
    return entry.replied;
  }

  return { submit };
}
