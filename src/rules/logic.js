// Step 3: the logic. Turn the condition text into a tree of groups, where each leaf is still
// a piece of English. Grouping is always spoken out loud ("both ... and ...", "either ... or ...",
// "all of these: ...", "any one of these: ...", "three things: ...", "it is not the case that ...").
//
// First we "protect" the words that look like logic but are not (50000 Taka or more,
// "transfers, MFS cash-outs or bill payments", lists of quoted values), then turn the
// grouping phrases into marker tokens, then read the tokens with a small recursive reader.

import { TYPE_ANY_SRC, SEGMENT_WORDS, RAIL_WORDS, ENTRY_WORDS, VERDICT_WORDS } from './vocab.js';

const COUNT_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 };

// words that follow "all of these" / "three things" and only say "they hold"
const HOLDS = String.raw`(?:\s+(?:come together|are all true|all hold|hold together|hold|holds|are true|is true|are met|is met|all apply|apply|applies|together|happen together|have to be true|has to be true|have to hold|have to be met|have to be satisfied|must (?:all )?(?:hold|be true|be met|be satisfied)|need to (?:be true|hold|be met)|are satisfied|is satisfied))*`;

const ARTICLE = String.raw`(?:(?:a|an|the|any|other)\s+)?`;
// after the first item "the" would start a new condition ("a login, the login failed"), so it is not allowed
const ARTICLE_NOT_THE = String.raw`(?:(?:a|an|any|other)\s+)?`;
const SEP = String.raw`(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)`;
// a window said before the thing it limits: "In the 10 minutes before this one, the account ..."
const WINDOW_ONLY = /^(?:(?:in|within|over|during|throughout|across|for)\s+)?(?:the\s+)?(?:(?:last|past|previous|preceding|prior)\s+)?\d+\s*(?:minutes?|mins?|hours?)(?:\s+(?:before|prior to|preceding)\s+(?:this|the current)\s+\w+)?$/;

function joinList(s, itemSrc) {
  const re = new RegExp(`${ARTICLE}(?:${itemSrc})(?:${SEP}${ARTICLE_NOT_THE}(?:${itemSrc}))+`, 'g');
  return s.replace(re, (m) => ' ' + m.replace(new RegExp(SEP, 'g'), ' + ') + ' ');
}

function tidyForLogic(s, markerCtx) {
  let t = ' ' + s + ' ';
  t = t.replace(/\bit is true that\b/g, ' ');

  // "..., which is always true (for a present country)" is only a remark
  t = t.replace(
    /[,(]?\s*\(?which (?:is|are|gives|means|returns|is therefore|would be)\s+(?:always|never|therefore)?\s*(?:true|false|met|satisfied|matched)(?:\s+for\s+(?:a|an|the)\s+[a-z ]+?)?\s*\)?(?=\s*[,.;:)]|\s*$|\s+and\b|\s+or\b)/g,
    ' ',
  );

  // brackets that only explain event types: "(transfers, MFS cash-outs, ...)"
  t = t.replace(/\(([^()]*)\)/g, (m, inner) => {
    const left = inner
      .replace(new RegExp(TYPE_ANY_SRC, 'g'), ' ')
      .replace(/\b(?:a|an|the|or|and|that|is|i|e|namely|such|as|including|any|of)\b|[,;]/g, ' ')
      .trim();
    return left === '' ? ' ' : ` ${inner} `;
  });

  // how the current event is counted
  t = t.replace(
    /[,]?\s*(?<!not\s)(?<!without\s)\b(?:counting|including|inclusive of|and counting)\s+(?:the\s+)?(?:current|present)\s+(?:event|one|transaction|payment)(?:\s+if\s+it\s+qualifies)?(?:\s+too)?(?:\s*,(?=\s*(?:is|are|was|were|equals?|does|do|exceeds?)\b))?/g,
    ' withcurrent ',
  );
  t = t.replace(
    /[,]?\s*(?<!not\s)(?<!without\s)\b(?:counting|including)\s+(?:this|it)\s+(?:one|event|payment|transaction|transfer)(?:\s+too|\s+as well|\s+itself)?(?:\s*,(?=\s*(?:is|are|was|were|equals?|does|do|exceeds?)\b))?/g,
    ' withcurrent ',
  );
  t = t.replace(/[,]?\s*\bthis (?:one|event) (?:included|too|as well|counted(?: too| as well)?|also counts?)\b(?:\s*,(?=\s*(?:is|are|was|were|equals?|does|do|exceeds?)\b))?/g, ' withcurrent ');
  t = t.replace(
    /[,]?\s*\b(?:excluding|not counting|not including|without counting|leaving out|ignoring|apart from|other than)\s+(?:the\s+)?(?:current|present|this)\s+(?:event|one|transaction|payment|transfer)(?:\s*,(?=\s*(?:is|are|was|were|equals?|does|do|exceeds?)\b))?/g,
    ' withoutcurrent ',
  );
  t = t.replace(
    /[,]?\s*\b(?:the\s+)?(?:current|this)\s+(?:event|one|transaction)\s+(?:does not|do not|is not)\s+(?:count|included|counted)/g,
    ' withoutcurrent ',
  );

  // "city or district" is one thing
  t = t.replace(/\b(city|town|place|location|area)\s+or\s+(district|city|area|place|location)\b/g, '$1 $2');

  // a window set off by commas: "..., in the last 90 minutes, total at least 1000"
  t = t.replace(
    /\s*,\s*((?:in|within|over|during|throughout)\s+the\s+(?:(?:last|past|previous|preceding)\s+)?\d+\s*(?:minutes?|mins?|hours?)(?:\s+(?:before|prior to)\s+(?:this|the current)\s+\w+)?)\s*,/g,
    ' $1 ',
  );

  // percentage explanations
  t = t.replace(/[,]?\s*using at least 1 \w+ as the denominator(?:\s*,(?=\s*(?:is|are|equals?)\b))?/g, ' ');
  t = t.replace(/(?:[,]?\s*and)?[,]?\s*round(?:ing|ed)?\s+(?:the\s+)?(?:percentage\s+)?down\b(?:\s*,(?=\s*(?:is|are|equals?)\b))?/g, ' ');

  // not logic: "50000 Taka or more", "60 minutes ago or less"
  t = t.replace(/\bor (?:more|higher|greater|above|over|bigger|larger)\b/g, ' ormore ');
  t = t.replace(/\bor (?:less|fewer|lower|below|under|smaller)\b/g, ' orless ');
  t = t.replace(/\b(?:is|are|was|were)?\s*(?:either\s+)?(?:missing|absent|null)(?:\s+or\s+(?:missing|null|absent))?\b/g, ' ismissing ');
  t = t.replace(
    /\bcontains\s+any\s+of(?:\s+(?:these|the following|them))?\s*[,(:]?\s*(?:ignoring|ignore|regardless of|case insensitively|disregarding)\s+(?:the\s+)?(?:case|capitalisation|capitalization|letter case)\s*\)?\s*:?/g,
    ' containsany ',
  );
  t = t.replace(/\bcontains\s+any\s+of(?:\s+(?:these|the following|them))?\s*:?/g, ' containsany ');

  // empty groups and lists
  t = t.replace(
    /\b(?:all|every one|each one)\s+of\s+an\s+empty\s+(?:list|group|set)\s+of\s+conditions(?:\s+(?:are|is)\s+(?:met|true)|\s+holds?)?/g,
    ' @ALLEMPTY ',
  );
  t = t.replace(
    /\b(?:any|any one|at least one|one)\s+of\s+an\s+empty\s+(?:list|group|set)\s+of\s+conditions(?:\s+(?:is|are)\s+(?:met|true)|\s+holds?)?/g,
    ' @ANYEMPTY ',
  );
  t = t.replace(/\ban empty (?:list|set)(?: of \w+)?/g, ' emptylist ');

  // joining words that mean "and" / "or" between conditions
  t = t.replace(
    /\bon top of (?:both of those|both of them|both of these|both|that|those|these|all of that|all that|all of those|the above|those two|these two|everything above)\b/g,
    ' and ',
  );
  t = t.replace(/(^|[,;]\s*|\band\s+)(?:also|plus|additionally|moreover|furthermore|in addition(?: to that)?|besides)\b/g, '$1 and ');
  t = t.replace(/\bas well as\b|\balong with\b|\band also\b|\bbut also\b/g, ' and ');
  t = t.replace(/([,;]\s*)but\b/g, '$1and');
  t = t.replace(/\bneither\b/g, ' @NEITHER ').replace(/\bnor\b/g, ' or ');

  // grouping phrases -> markers
  t = t.replace(/\b(?:it is not (?:the case|true|so) that|it is false that|not the case that|it is untrue that|it is not that)\b/g, ' @NOT ');

  const tail = String.raw`((?:\s+(?!(?:one|none|any)\s+of\b)[a-z]+){0,8}?)\s*:`;
  const mark = (name, re) => {
    t = t.replace(re, (...m) => {
      const ctxText = (m[1] || '').trim();
      markerCtx.push(ctxText);
      return ` @${name}${markerCtx.length - 1} `;
    });
  };
  const counted = new RegExp(
    String.raw`\b(?:all\s+)?(two|three|four|five|six|seven|[2-7])\s+(?:of the following|of these|things|conditions|checks|facts|points|statements|requirements|rules)${HOLDS}\s*:?`,
    'g',
  );
  t = t.replace(counted, (m, n) => ` @COUNT${COUNT_WORDS[n]} `);
  mark('ALL', new RegExp(String.raw`\b(?:all|every one|each one|everything)(?:\s+of)?\s+(?:these|the following|those|them|the conditions|the checks)\b${tail}`, 'g'));
  mark('ANY', new RegExp(String.raw`\b(?:any one|any|at least one|one or more)(?:\s+of)?\s+(?:these|the following|those|them|the conditions|the checks)\b${tail}`, 'g'));
  mark('BOTH', new RegExp(String.raw`\bboth(?:\s+of)?(?:\s+(?:these|the following|those|them))?${tail}`, 'g'));
  mark('EITHER', new RegExp(String.raw`\beither(?:\s+of)?(?:\s+(?:these|the following|those|them))?${tail}`, 'g'));
  // the same words without a colon
  const plainMark = (name, re) => {
    t = t.replace(re, () => {
      markerCtx.push('');
      return ` @${name}${markerCtx.length - 1} `;
    });
  };
  const NUMW = String.raw`(?:\s+(?:two|three|four|2|3|4))?`;
  plainMark('ALL', new RegExp(String.raw`\b(?:all|every one|each one)\s+of\s+(?:these|the following|those|them)${NUMW}${HOLDS}`, 'g'));
  plainMark('ANY', new RegExp(String.raw`\b(?:any one|any|at least one|one or more)\s+of\s+(?:these|the following|those|them)${NUMW}${HOLDS}`, 'g'));
  plainMark('BOTH', new RegExp(String.raw`\bboth(?:\s+of\s+(?:these|the following|those|them)${NUMW})?${HOLDS}`, 'g'));
  plainMark('EITHER', new RegExp(String.raw`\beither(?:\s+of\s+(?:these|the following|those|them)${NUMW})?${HOLDS}`, 'g'));
  // "One: ... Two: ..." labels
  t = t.replace(/\b(?:one|two|three|four|five|first|second|third|fourth)\s*:/g, ' . ');

  // lists of values and of event types stay together
  t = t.replace(/\bQV[A-Z]+(?:\s*(?:,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)QV[A-Z]+)+/g, (m) => ' ' + m.replace(new RegExp(SEP, 'g'), ' + ') + ' ');
  t = t.replace(/(\b(?:one of|none of|these|the following|numbers|hours|values)\s*:?\s*)(-?\d+(?:\s*(?:,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)-?\d+)+)/g, (m, a, b) => ` ${a} ${b.replace(new RegExp(SEP, 'g'), ' + ')} `);
  t = joinList(t, TYPE_ANY_SRC);
  for (const table of [SEGMENT_WORDS, RAIL_WORDS, ENTRY_WORDS, VERDICT_WORDS]) {
    t = joinList(t, table.map(([, s]) => s).join('|'));
  }

  return t.replace(/\s+/g, ' ').trim();
}

// The same protection, for a sentence that only gives background ("Count the transfers ...").
export function protectText(text) {
  return tidyForLogic(text, []);
}

const TOKEN = /@[A-Z]+\d*|QV[A-Z]+|[A-Za-z]+|\d+-\d+|-?\d+\+?|\+|[,;:.()]|\S/g;

export function tokenize(t) {
  return t.match(TOKEN) || [];
}

const isSep = (t) => t === ',' || t === ';' || t === '.';
const isConn = (t) => t === 'and' || t === 'or';
const isMarker = (t) => typeof t === 'string' && t.startsWith('@');

export function parseLogic(text) {
  const markerCtx = [];
  const tokens = tokenize(tidyForLogic(text, markerCtx));
  let i = 0;
  const ctxStack = [];

  const ctxOf = (tok) => {
    const m = /^@[A-Z]+(\d+)$/.exec(tok);
    return m ? markerCtx[Number(m[1])] || '' : '';
  };

  function skipSeps() {
    let seen = null;
    while (i < tokens.length && (isSep(tokens[i]) || isConn(tokens[i]) || tokens[i] === ':')) {
      if (isConn(tokens[i]) && !seen) seen = tokens[i];
      i++;
    }
    return seen;
  }

  function withCtx(ctxText, fn) {
    if (ctxText) ctxStack.push(ctxText);
    const r = fn();
    if (ctxText) ctxStack.pop();
    return r;
  }

  function pair(connWord, ctxText) {
    return withCtx(ctxText, () => {
      const items = [];
      skipSeps();
      const a = parseItem();
      if (a) items.push(a);
      skipSeps();
      const b = parseItem();
      if (b) items.push(b);
      // "either A or B or C" without commas
      while (connWord === 'or' && tokens[i] === 'or') {
        i++;
        const c = parseItem();
        if (c) items.push(c);
      }
      return items;
    });
  }

  function parseList(ctxText) {
    return withCtx(ctxText, () => {
      const items = [];
      for (;;) {
        skipSeps();
        if (i >= tokens.length || tokens[i] === ')') break;
        const it = parseItem();
        if (!it) break;
        items.push(it);
      }
      return items;
    });
  }

  function parseItem() {
    const t = tokens[i];
    if (t === undefined || t === ')') return null;
    if (isMarker(t)) {
      i++;
      const base = t.replace(/\d+$/, '');
      const ctxText = ctxOf(t);
      if (base === '@NOT') {
        const c = parseItem();
        return { not: c || { all: [] } };
      }
      if (base === '@BOTH') return { all: pair('and', ctxText) };
      if (base === '@EITHER') return { any: pair('or', ctxText) };
      if (base === '@NEITHER') return { not: { any: pair('or', '') } };
      if (base === '@ALLEMPTY') return { all: [] };
      if (base === '@ANYEMPTY') return { any: [] };
      if (base === '@ALL') return { all: parseList(ctxText) };
      if (base === '@ANY') return { any: parseList(ctxText) };
      const n = /^@COUNT(\d+)/.exec(t);
      if (n) {
        const items = withCtx('', () => {
          const out = [];
          for (let k = 0; k < Number(n[1]); k++) {
            skipSeps();
            const it = parseItem();
            if (!it) break;
            out.push(it);
          }
          return out;
        });
        return { all: items };
      }
      return parseItem();
    }
    if (t === '(') {
      i++;
      const inner = parseSeq();
      if (tokens[i] === ')') i++;
      return inner;
    }
    // a leaf: words up to the next separator
    const words = [];
    while (i < tokens.length) {
      const w = tokens[i];
      if (isSep(w) || isConn(w) || w === ')' || isMarker(w)) break;
      words.push(w);
      i++;
    }
    if (words.length === 0) return null;
    const leafText = words.join(' ').replace(/\s*:\s*/g, ' ').trim();
    // a short lead-in before a group ("it made either ...", "for these payments, both ...")
    const next = tokens[i] === ',' ? tokens[i + 1] : tokens[i];
    if (isMarker(next) && !/[0-9]|QV/.test(leafText) && words.length <= 12) {
      const prefix = leafText;
      if (tokens[i] === ',') i++;
      return withCtx(prefix, () => parseItem());
    }
    if (WINDOW_ONLY.test(leafText) && tokens[i] === ',') {
      i++;
      const following = parseItem();
      if (following && following.leaf !== undefined) following.leaf = `${leafText} ${following.leaf}`;
      return following;
    }
    return { leaf: leafText, ctx: ctxStack.slice() };
  }

  function parseSeq() {
    const items = [];
    const conns = [];
    const first = parseItem();
    if (first) items.push(first);
    while (i < tokens.length && tokens[i] !== ')') {
      let conn = null;
      while (i < tokens.length && (isSep(tokens[i]) || isConn(tokens[i]) || tokens[i] === ':')) {
        if (isConn(tokens[i]) && !conn) conn = tokens[i];
        i++;
      }
      const it = parseItem();
      if (!it) break;
      items.push(it);
      conns.push(conn);
    }
    if (items.length === 0) return { all: [] };
    if (items.length === 1) return items[0];
    // fill in commas with the nearest spoken connector, then "or" binds loosest
    const eff = conns.map((c, k) => {
      if (c) return c;
      for (let j = k + 1; j < conns.length; j++) if (conns[j]) return conns[j];
      for (let j = k - 1; j >= 0; j--) if (conns[j]) return conns[j];
      return 'and';
    });
    const groups = [[items[0]]];
    eff.forEach((c, k) => {
      if (c === 'or') groups.push([items[k + 1]]);
      else groups[groups.length - 1].push(items[k + 1]);
    });
    const asNode = (g) => (g.length === 1 ? g[0] : { all: g });
    return groups.length === 1 ? asNode(groups[0]) : { any: groups.map(asNode) };
  }

  const tree = parseSeq();
  const leftovers = tokens.slice(i).filter((x) => x !== ')');
  return { tree, leftovers, tokens };
}
