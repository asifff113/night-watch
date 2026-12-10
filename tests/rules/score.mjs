// Usage: node tests/rules/score.mjs <file.json> [--quiet]
// The file holds [{ text, when, then, stop }]. Prints the exact-match percentage and each miss.
// Equal for scoring: children of all/any in any order, all inside all, any inside any,
// a one-child group and its child, a missing freeze and false, any undefined fact and 'UNDEFINED',
// the value of is_missing.

import { readFileSync } from 'node:fs';
import { readRule } from '../../src/rules/read-rule.js';

const UNDEFINED = 'UNDEFINED';

export function canon(c, knownFact) {
  if (c && c.not !== undefined) return { not: canon(c.not, knownFact) };
  for (const kind of ['all', 'any']) {
    if (c && Array.isArray(c[kind])) {
      const kids = [];
      for (const k0 of c[kind]) {
        const k = canon(k0, knownFact);
        if (k[kind] && Object.keys(k).length === 1) kids.push(...k[kind]);
        else kids.push(k);
      }
      if (kids.length === 1) return kids[0];
      return { [kind]: kids.map((k) => JSON.stringify(k)).sort().map((s) => JSON.parse(s)) };
    }
  }
  const fact = knownFact(c.fact) ? c.fact : UNDEFINED;
  const out = { fact, op: c.op };
  if (c.op !== 'is_missing') out.value = c.value;
  return out;
}

const isKnown = (name) => typeof name === 'string' && (name === 'event.type' || /^(event|account|txn|counterparty|f)\./.test(name));

export function sameRule(expected, got) {
  const a = JSON.stringify({
    when: canon(expected.when, isKnown),
    then: { decision: expected.then.decision, reason: expected.then.reason, freeze: Boolean(expected.then.freeze) },
    stop: Boolean(expected.stop),
  });
  const b = JSON.stringify({
    when: canon(got.when, isKnown),
    then: { decision: got.then.decision, reason: got.then.reason, freeze: Boolean(got.then.freeze) },
    stop: Boolean(got.stop),
  });
  return a === b;
}

export function scoreFile(path, { quiet = false, reader = readRule } = {}) {
  const raw = readFileSync(path, 'utf8').replace(/^﻿/, '');
  const cases = JSON.parse(raw);
  let ok = 0;
  const misses = [];
  for (const c of cases) {
    const got = reader(c.text);
    if (sameRule(c, got)) ok++;
    else misses.push({ text: c.text, expected: { when: c.when, then: c.then, stop: c.stop }, got: { when: got.when, then: got.then, stop: got.stop }, problems: got.problems });
  }
  const pct = cases.length ? (100 * ok) / cases.length : 100;
  if (!quiet) {
    for (const m of misses) {
      console.log('\nMISS: ' + m.text);
      console.log('  expected: ' + JSON.stringify(m.expected));
      console.log('  got:      ' + JSON.stringify(m.got));
      if (m.problems?.length) console.log('  problems: ' + m.problems.join(' | '));
    }
    console.log(`\n${ok}/${cases.length} exact (${pct.toFixed(1)}%)`);
  }
  return { ok, total: cases.length, pct, misses };
}

if (process.argv[1] && process.argv[1].endsWith('score.mjs')) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node tests/rules/score.mjs <file.json>');
    process.exit(2);
  }
  process.env.NW_RULES_QUIET = '1';
  scoreFile(file);
}
