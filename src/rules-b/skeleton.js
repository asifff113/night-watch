// Step 3c + 4: cut the condition text into single conditions (one per anchor), read each one,
// then parse the grouping words that are left ("both ... and ...", "either ... or ...",
// "all of these: ...; ...", "three things: ...", "it is not the case that ...").

import { findAnchors } from './anchors.js';
import { readMeasure } from './measure.js';

// Where do two neighbouring conditions meet? The first "and", "or", ";" or list comma in the gap.
const CONNECTOR = /\s*(;|,\s*(?:and|or)\b|,|\band\b|\bor\b)\s*/gi;
const NOT_A_CONNECTOR_COMMA = /^(?:counting|including|excluding|not counting|ignoring|each|which|whose|where|that|so far)\b/i;

function findSplit(gap) {
  for (const m of gap.matchAll(CONNECTOR)) {
    const word = m[1].toLowerCase();
    const after = gap.slice(m.index + m[0].length);
    if (word === ',' && NOT_A_CONNECTOR_COMMA.test(after)) continue;
    const op = /and/.test(word) ? 'and' : /or/.test(word) ? 'or' : null;
    return { from: m.index, to: m.index + m[0].length, op, semi: word === ';' };
  }
  return null;
}

// Group words at the start of a condition's head (and in a "...:" preface before it).
const NOT_WORDS = /\b(?:it is not the case that|not the case that)\b/i;
function openersOf(head) {
  const tokens = [];
  let body = head;
  const colon = head.lastIndexOf(':');
  if (colon >= 0) {
    const preface = head.slice(0, colon + 1);
    body = head.slice(colon + 1);
    const found = [];
    const add = (re, make) => { const m = re.exec(preface); if (m) found.push({ at: m.index, tk: make(m) }); };
    add(NOT_WORDS, () => ({ t: 'open', kind: 'not' }));
    add(/\b(?:both|all)\b/i, () => ({ t: 'open', kind: 'and', list: true }));
    add(/\b(?:two|three|four|five|six) things?\b/i, () => ({ t: 'open', kind: 'and', list: true }));
    add(/\b(?:either|any(?: one)?)\b/i, () => ({ t: 'open', kind: 'or', list: true }));
    found.sort((a, b) => a.at - b.at);
    tokens.push(...found.map((f) => f.tk));
  }
  for (;;) {
    let m;
    if ((m = /^\s*(?:it is not the case that|not the case that)\s*/i.exec(body))) tokens.push({ t: 'open', kind: 'not' });
    else if ((m = /^\s*(?:both|all)\b(?:\s+of (?:these|those|them))?[\s,]*/i.exec(body))) tokens.push({ t: 'open', kind: 'and' });
    else if ((m = /^\s*(?:either|any)\b(?:\s+of (?:these|those|them))?[\s,]*/i.exec(body))) tokens.push({ t: 'open', kind: 'or' });
    else break;
    body = body.slice(m[0].length);
  }
  return { tokens, body };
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
    const { tokens: opens, body } = openersOf(rest.slice(lo, a.start));
    const text = `${body} ${rest.slice(a.end, hi)}`;
    const leaf = leafNode(a, text, a.cue, before);
    if (leaf.desc && a.kind === 'compare') before = leaf.desc;
    sure = sure && leaf.sure;
    tokens.push(...opens, { t: 'leaf', node: leaf.node });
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
    if (!tk || tk.t === 'sep') return null;
    i++;
    if (tk.t === 'leaf') return tk.node;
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
  let node = group(null, true);
  while (i < tokens.length) {
    const sp = tokens[i++];
    const rhs = group(sp.op, true);
    node = wrap(sp.op, [node, rhs]);
  }
  return node;
}
