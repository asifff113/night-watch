// Step 3c + 4: cut the condition text into single conditions (one per anchor), read each one,
// then parse the grouping words that are left ("both ... and ...", "either ... or ...",
// "all of these: ...; ...", "three things: ...", "it is not the case that ...").

import { findAnchors } from './anchors.js';
import { readMeasure } from './measure.js';

// Where do two neighbouring conditions meet? The first "and", "or", ";" or list comma in the gap.
const CONNECTOR = /\s*([;,]\s*(?:and|or)\b|;|,|\band\b|\bor\b)\s*/gi;
const NOT_A_CONNECTOR_COMMA = /^(?:counting|including|excluding|not counting|ignoring|each|which|whose|where|that|so far)\b/i;

function findSplit(gap) {
  for (const m of gap.matchAll(CONNECTOR)) {
    const word = m[1].toLowerCase();
    const after = gap.slice(m.index + m[0].length);
    if (word === ',' && NOT_A_CONNECTOR_COMMA.test(after)) continue;
    const op = /and/.test(word) ? 'and' : /or/.test(word) ? 'or' : null;
    return { from: m.index, to: m.index + m[0].length, op, semi: word.startsWith(';') };
  }
  return null;
}

// Group words at the start of a condition's head (and in a "...:" preface before it).
const OPENERS = /\b(it is not the case that|not the case that)\b|\b(both|all of|all (?:three|two|four)|(?:two|three|four|five|six) things?)\b|\b(either|any one(?: of (?:these|(?:two|three|four|five|six) things?))?|any of these|any)\b|([()])/gi;
function openersOf(head, start, parentheses) {
  const colon = head.lastIndexOf(':');
  const tokens = [];
  for (const m of head.matchAll(OPENERS)) {
    const list = colon > m.index; // "all of these hold: ..." owns a ";" list
    if (m[1]) tokens.push({ t: 'open', kind: 'not' });
    else if (m[2]) tokens.push({ t: 'open', kind: 'and', list });
    else if (m[3]) tokens.push({ t: 'open', kind: 'or', list });
    else if (parentheses.has(start + m.index)) tokens.push({ t: m[4] === '(' ? 'paren' : 'close' });
  }
  return { tokens, body: head };
}

function conditionParentheses(text, anchors) {
  const stack = [];
  const boundaries = new Set();
  let i = 0;
  for (const mark of text.matchAll(/[()]/g)) {
    while (i < anchors.length && anchors[i].end <= mark.index) i++;
    if (mark[0] === '(') stack.push({ index: mark.index, nextAnchor: i });
    else {
      const open = stack.pop();
      if (open && open.nextAnchor < i && anchors[open.nextAnchor].start > open.index) {
        boundaries.add(open.index);
        boundaries.add(mark.index);
      }
    }
  }
  return boundaries;
}

function leafNode(a, text, cue, before) {
  if (a.group) return { node: { [a.group]: [] }, sure: true, desc: before };
  if (a.kind === 'statement') return { node: { fact: a.fact, op: a.op, value: a.value }, sure: !/<q\d+>/.test(text), desc: before };
  const m = readMeasure(text, a.cue, before);
  return { node: { fact: m.fact, op: a.op, value: a.value }, sure: m.sure && !/<q\d+>/.test(text), desc: m.desc };
}

// Returns { when, sure } for the condition text (outcome already cut out).
export function readCondition(rest, quotes) {
  const anchors = findAnchors(rest, quotes);
  if (!anchors.length) return { when: { fact: 'UNDEFINED', op: 'eq', value: null }, sure: false };
  const parentheses = conditionParentheses(rest, anchors);

  const regions = [];
  const tokens = [];
  let lo = 0;
  let sure = true;
  let before = null;
  anchors.forEach((a, i) => {
    let hi = rest.length;
    let sep = null;
    if (i + 1 < anchors.length) {
      const gap = rest.slice(a.end, anchors[i + 1].start);
      const sp = findSplit(gap);
      if (sp) { hi = a.end + sp.from; sep = { t: 'sep', op: sp.op, semi: sp.semi }; regions.push(a.end + sp.to); }
      else { hi = anchors[i + 1].start; sep = { t: 'sep', op: null, semi: false }; regions.push(hi); }
    }
    const { tokens: opens, body } = openersOf(rest.slice(lo, a.start), lo, parentheses);
    // (the whole head, preface included, is read: "both totals must qualify:" may carry the measure)
    const text = `${body} ${rest.slice(a.end, hi)}`;
    const leaf = leafNode(a, text, a.cue, before);
    if (leaf.desc && a.kind === 'compare') before = leaf.desc;
    sure = sure && leaf.sure;
    tokens.push(...opens, { t: 'leaf', node: leaf.node });
    for (const mark of rest.slice(a.end, hi).matchAll(/\)/g)) {
      if (parentheses.has(a.end + mark.index)) tokens.push({ t: 'close' });
    }
    if (sep) tokens.push(sep);
    lo = regions[regions.length - 1] ?? rest.length;
  });
  return { when: parseGroups(tokens), sure };
}

function wrap(op, items) {
  if (items.length === 1) return items[0];
  return { [op === 'or' ? 'any' : 'all']: items };
}

export function parseGroups(tokens) {
  let i = 0;
  function unit() {
    const tk = tokens[i];
    if (!tk || tk.t === 'sep' || tk.t === 'close') return null;
    i++;
    if (tk.t === 'leaf') return tk.node;
    if (tk.t === 'paren') {
      const node = expression();
      if (tokens[i]?.t === 'close') i++;
      return node;
    }
    if (tk.kind === 'not') return { not: unit() ?? { all: [] } };
    return group(tk.kind, !!tk.list);
  }
  function group(op, owner) {
    const items = [];
    const first = unit();
    if (first) items.push(first);
    while (i < tokens.length && tokens[i].t === 'sep') {
      const sp = tokens[i];
      if (sp.semi && !owner) break;
      if (sp.op && op && sp.op !== op) break;
      if (sp.op && !op) op = sp.op;
      i++;
      const next = unit();
      if (next) items.push(next);
    }
    return wrap(op, items);
  }
  function expression() {
    let node = group(null, true);
    while (tokens[i]?.t === 'sep') {
      const sp = tokens[i++];
      const rhs = group(sp.op, true);
      node = wrap(sp.op, [node, rhs]);
    }
    return node;
  }
  return expression();
}
