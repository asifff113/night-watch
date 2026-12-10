// Usage: node tests/rules-b/score.mjs <file.json> [--quiet]
// Reads a list of { text, when, then, stop } and prints how many rules reader B gets exactly right.
import { readFileSync } from 'node:fs';
import { readRule } from '../../src/rules-b/index.js';
import { BUILT_INS, FEATURES, EVENT_FIELDS } from '../../src/shared/keywords.js';

const known = new Set([...BUILT_INS, ...Object.keys(FEATURES), ...EVENT_FIELDS]);
const YES_NO = new Set(['counterparty.is_new', 'counterparty.confirmed_fraud', 'txn.geo_is_home', 'event.success']);

// Put a condition in a form where "equal" things look identical.
function canon(c) {
  if (c.all || c.any) {
    const kind = c.all ? 'all' : 'any';
    const flat = [];
    for (const child of c[kind].map(canon)) {
      if (child.startsWith(`{"${kind}":[`)) flat.push(...JSON.parse(child)[kind].map((x) => JSON.stringify(x)));
      else flat.push(child);
    }
    const items = flat.map((x) => JSON.parse(x));
    const nonEmpty = c[kind].length > 0;
    if (items.length === 1 && nonEmpty) return JSON.stringify(items[0]);
    items.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return JSON.stringify({ [kind]: items });
  }
  if (c.not) return JSON.stringify({ not: JSON.parse(canon(c.not)) });
  let { fact, op, value } = c;
  if (!known.has(fact)) fact = 'UNDEFINED';
  if (YES_NO.has(fact) && typeof value === 'boolean') {
    if (op === 'neq') { op = 'eq'; value = !value; }
  }
  if (op === 'is_missing') value = null;
  return JSON.stringify({ fact, op, value });
}

const canonRule = (r) => JSON.stringify({
  when: JSON.parse(canon(r.when)),
  decision: r.then.decision, reason: r.then.reason, freeze: !!r.then.freeze, stop: !!r.stop,
});

const file = process.argv[2];
if (!file) { console.error('usage: node tests/rules-b/score.mjs <file.json>'); process.exit(1); }
const rules = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
let hits = 0;
for (const exp of rules) {
  const got = readRule(exp.text);
  if (canonRule(exp) === canonRule(got)) { hits++; continue; }
  console.log(`MISS ${exp.id ?? ''} ${exp.text}`);
  console.log(`  expected ${JSON.stringify({ when: exp.when, then: exp.then, stop: exp.stop })}`);
  console.log(`  got      ${JSON.stringify({ when: got.when, then: got.then, stop: got.stop })}${got.sure ? '' : '  (unsure)'}`);
}
console.log(`${file}: ${hits}/${rules.length} exact = ${((100 * hits) / rules.length).toFixed(1)}%`);
