// Our own sentences must read exactly. One test per sentence so a miss shows which one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readRule } from '../../src/rules/read-rule.js';
import { sameRule } from './score.mjs';
import { cases } from './own-cases.js';

for (const c of cases) {
  test(c.text.slice(0, 90), () => {
    const got = readRule(c.text);
    assert.ok(sameRule(c, got), `expected ${JSON.stringify({ when: c.when, then: c.then, stop: c.stop })}\n     got ${JSON.stringify({ when: got.when, then: got.then, stop: got.stop })}\n problems ${got.problems.join(' | ')}`);
  });
}

test('there are at least 120 sentences', () => {
  assert.ok(cases.length >= 120, `only ${cases.length}`);
});
