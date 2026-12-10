// Every operator, including type mismatches and missing facts, plus all / any / not.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCondition, evaluateLeaf, factNamesIn } from '../../src/engine/conditions.js';

const MISSING = [undefined, null];

test('eq and neq: same JSON type, case-sensitive, no trimming', () => {
  assert.equal(evaluateLeaf('eq', 'Cash', 'Cash'), true);
  assert.equal(evaluateLeaf('eq', 'Cash', 'cash'), false);
  assert.equal(evaluateLeaf('eq', 'Cash ', 'Cash'), false);
  assert.equal(evaluateLeaf('eq', 5, 5), true);
  assert.equal(evaluateLeaf('eq', true, true), true);
  assert.equal(evaluateLeaf('neq', 'Cash', 'cash'), true);
  assert.equal(evaluateLeaf('neq', 5, 6), true);
  assert.equal(evaluateLeaf('neq', 5, 5), false);
});

test('eq and neq: a different type is false, even for neq; booleans are not numbers', () => {
  assert.equal(evaluateLeaf('eq', true, 1), false);
  assert.equal(evaluateLeaf('eq', 1, true), false);
  assert.equal(evaluateLeaf('eq', '1', 1), false);
  assert.equal(evaluateLeaf('neq', true, 1), false);
  assert.equal(evaluateLeaf('neq', 'x', 5), false);
  assert.equal(evaluateLeaf('neq', 5, 'x'), false);
});

test('gt, gte, lt, lte compare numbers', () => {
  assert.equal(evaluateLeaf('gt', 5, 4), true);
  assert.equal(evaluateLeaf('gt', 5, 5), false);
  assert.equal(evaluateLeaf('gte', 5, 5), true);
  assert.equal(evaluateLeaf('gte', 4, 5), false);
  assert.equal(evaluateLeaf('lt', 4, 5), true);
  assert.equal(evaluateLeaf('lt', 5, 5), false);
  assert.equal(evaluateLeaf('lte', 5, 5), true);
  assert.equal(evaluateLeaf('lte', 6, 5), false);
  assert.equal(evaluateLeaf('gt', 2 ** 40 + 1, 2 ** 40), true); // beyond 32 bits
  assert.equal(evaluateLeaf('lte', -5, -5), true);
});

test('gt, gte, lt, lte: booleans, strings and wrong value types are false', () => {
  for (const op of ['gt', 'gte', 'lt', 'lte']) {
    assert.equal(evaluateLeaf(op, true, 0), false, `${op} true`);
    assert.equal(evaluateLeaf(op, 1, true), false, `${op} value true`);
    assert.equal(evaluateLeaf(op, '5', 4), false, `${op} string fact`);
    assert.equal(evaluateLeaf(op, 5, '4'), false, `${op} string value`);
  }
});

test('in and not_in use same-type equality', () => {
  assert.equal(evaluateLeaf('in', 'BD', ['BD', 'IN']), true);
  assert.equal(evaluateLeaf('in', 'bd', ['BD', 'IN']), false);
  assert.equal(evaluateLeaf('in', 1, [true, '1']), false);
  assert.equal(evaluateLeaf('in', 1, [true, 1]), true);
  assert.equal(evaluateLeaf('not_in', 'PK', ['BD', 'IN']), true);
  assert.equal(evaluateLeaf('not_in', 'BD', ['BD', 'IN']), false);
  assert.equal(evaluateLeaf('not_in', 1, [true, '1']), true); // elements of another type never equal the fact
});

test('in and not_in with an empty array: in is false, not_in is true', () => {
  assert.equal(evaluateLeaf('in', 'BD', []), false);
  assert.equal(evaluateLeaf('not_in', 'BD', []), true);
});

test('contains_any: NFC and lower-case both sides, substring', () => {
  assert.equal(evaluateLeaf('contains_any', 'Invest BONUS now', ['bonus']), true);
  assert.equal(evaluateLeaf('contains_any', 'invest', ['BONUS', 'INV']), true);
  assert.equal(evaluateLeaf('contains_any', 'hello', ['bonus']), false);
  // e + combining accent equals the single accented character after NFC
  assert.equal(evaluateLeaf('contains_any', 'café', ['café']), true);
  assert.equal(evaluateLeaf('contains_any', 'café', ['CAFÉ']), true);
});

test('contains_any: empty-string element matches any string, empty array is false, non-strings are false', () => {
  assert.equal(evaluateLeaf('contains_any', 'anything', ['']), true);
  assert.equal(evaluateLeaf('contains_any', '', ['']), true);
  assert.equal(evaluateLeaf('contains_any', 'anything', []), false);
  assert.equal(evaluateLeaf('contains_any', 123, ['1']), false);
  assert.equal(evaluateLeaf('contains_any', true, ['true']), false);
  assert.equal(evaluateLeaf('contains_any', ['bonus'], ['bonus']), false);
});

test('every operator except is_missing is false for a missing or null fact', () => {
  const cases = [
    ['eq', 1], ['neq', 1], ['gt', 1], ['gte', 1], ['lt', 1], ['lte', 1],
    ['in', [1]], ['not_in', [1]], ['not_in', []], ['contains_any', ['a']], ['contains_any', ['']],
  ];
  for (const fact of MISSING) {
    for (const [op, value] of cases) {
      assert.equal(evaluateLeaf(op, fact, value), false, `${op} on ${fact}`);
    }
  }
});

test('is_missing is true only for a missing or null fact; "" and false are present', () => {
  assert.equal(evaluateLeaf('is_missing', undefined), true);
  assert.equal(evaluateLeaf('is_missing', null), true);
  assert.equal(evaluateLeaf('is_missing', ''), false);
  assert.equal(evaluateLeaf('is_missing', false), false);
  assert.equal(evaluateLeaf('is_missing', 0), false);
});

test('an unknown operator is false and never throws', () => {
  assert.equal(evaluateLeaf('between', 5, [1, 9]), false);
});

test('all, any and not; empty all is true, empty any is false', () => {
  const facts = { a: 1, b: 2 };
  const get = (name) => facts[name];
  const yes = { fact: 'a', op: 'eq', value: 1 };
  const no = { fact: 'a', op: 'eq', value: 9 };
  assert.equal(evaluateCondition({ all: [] }, get), true);
  assert.equal(evaluateCondition({ any: [] }, get), false);
  assert.equal(evaluateCondition({ all: [yes, yes] }, get), true);
  assert.equal(evaluateCondition({ all: [yes, no] }, get), false);
  assert.equal(evaluateCondition({ any: [no, yes] }, get), true);
  assert.equal(evaluateCondition({ any: [no, no] }, get), false);
  assert.equal(evaluateCondition({ not: no }, get), true);
  assert.equal(evaluateCondition({ not: yes }, get), false);
});

test('not turns a missing-fact false into true, including for neq and not_in', () => {
  const get = () => undefined;
  assert.equal(evaluateCondition({ fact: 'x', op: 'neq', value: 1 }, get), false);
  assert.equal(evaluateCondition({ not: { fact: 'x', op: 'neq', value: 1 } }, get), true);
  assert.equal(evaluateCondition({ not: { fact: 'x', op: 'not_in', value: [] } }, get), true);
  assert.equal(evaluateCondition({ not: { fact: 'x', op: 'eq', value: 1 } }, get), true);
});

test('factNamesIn lists every fact name once, in order of appearance', () => {
  const condition = {
    all: [
      { fact: 'f.a', op: 'gte', value: 1 },
      { any: [{ fact: 'event.amount', op: 'gte', value: 1 }, { not: { fact: 'f.a', op: 'eq', value: 2 } }] },
      { fact: 'counterparty.is_new', op: 'eq', value: true },
    ],
  };
  assert.deepEqual(factNamesIn(condition), ['f.a', 'event.amount', 'counterparty.is_new']);
});
