// Step 2: find the outcome (decision, reason, freeze, stop) wherever it sits in the text,
// cut it out, and hand back what is left: the condition.

const GLUE = String.raw`(?:(?:[,;.]|\band\b|\bthen\b|\balso\b|\bplus\b|\bso\b|\bwith\b|\bbut\b|\bplease\b|\b(?:you|we|they|the desk)\s+(?:should|must|can|will|shall|may|are to)\b)\s*)*`;

const STOP_NEGATION = String.raw`(?:do not|does not|never|no need to|need not|should not|must not|will not|without|not to)`;
const CHECK_VERB = String.raw`(?:check|checking|evaluate|evaluating|look at|looking at|run|running|apply|applying|consider|considering|process|processing|read|reading|test|testing|go through|continue)`;
const RULE_WORDS = String.raw`(?:\s+(?:any|the|all|more|further|other|others|later|remaining|subsequent|following|lower|rest|of|rules?|ones|beyond|after|this|that|it|priority|below|anything|else|once|matched|one|again|checks?|next|additional|any more|to))*`;

const STOP_TRUE = new RegExp(
  GLUE + String.raw`\b${STOP_NEGATION}\s+(?:to\s+)?${CHECK_VERB}\b${RULE_WORDS}`,
  'g',
);
// "no further rules should be checked"
const STOP_TRUE_3 = new RegExp(
  GLUE + String.raw`\bno\s+(?:further|more|other|later|remaining|subsequent|additional)\s+rules?\s+(?:should|must|will|are to|need to|shall|is to)?\s*(?:be\s+)?(?:checked|evaluated|run|applied|considered|processed)\b`,
  'g',
);
const STOP_TRUE_2 = new RegExp(
  GLUE + String.raw`\b(?:stop|halt|end)\s+(?:checking|evaluating|here|there|processing|the evaluation|evaluation)\b${RULE_WORDS}`,
  'g',
);
const STOP_FALSE = new RegExp(
  GLUE +
    String.raw`\b(?:(?:keep|continue|carry on|go on|proceed|carry)\s+(?:on\s+)?(?:with\s+)?(?:checking|evaluating|looking at|running|to check|to evaluate|the rest|the remaining|the other|the further|the later)|(?:still|also)\s+(?:check|evaluate|run|apply)\b|let(?:s)? (?:the )?(?:rest|remaining|other|later|further|next) (?:rules? )?(?:run|apply|continue|be checked))${RULE_WORDS}(?:\s+as well)?`,
  'g',
);

const FREEZE = new RegExp(
  GLUE +
    String.raw`(?:\b(?:freez(?:e|es|ing)|lock(?:s|ing)?)\s+(?:the\s+|this\s+|that\s+|their\s+|customer\s+)?(?:customer\s+)?(?:account|it|funds)\b|\b(?:the\s+)?account\s+(?:should\s+|must\s+|is to\s+|will\s+)?(?:be\s+)?(?:frozen|locked)\b)`,
  'g',
);

const REASONS = [
  ['ACCOUNT_TAKEOVER', String.raw`account takeover|takeover`],
  ['MULE_ACTIVITY', String.raw`mule activity|mule`],
  ['SOCIAL_ENGINEERING_SCAM', String.raw`social engineering scam|social engineering`],
  ['CARD_TESTING', String.raw`card testing`],
  ['DORMANT_REACTIVATION', String.raw`dormant reactivation`],
  ['NONE', String.raw`no fraud reason|no reason|without (?:a |any )?(?:fraud )?reason|no fraud`],
];
const REASON_PREFIX = String.raw`(?:\b(?:as|for|because of|due to|under|labelled|labeled|tagged|marked|with|citing|reason(?: is| being| of)?)\s+(?:an?\s+|the\s+|reason\s+)?)?`;

const DECISIONS = [
  ['APPROVE', String.raw`approv(?:e|es|ed|ing)|allow(?:ed)?`],
  ['HOLD', String.raw`hold|holds|held|holding`],
  ['DECLINE', String.raw`declin(?:e|es|ed|ing)|reject(?:ed|s)?|den(?:y|ied)|block(?:ed)?`],
];

const DECISION_LEFT = new RegExp(
  String.raw`(?:(?:^|[,;.]|\band\b|\bthen\b|\bso\b|\bthat\b|\bin that case\b|\bin this case\b|\bplease\b)\s*)*` +
    String.raw`(?:(?:the\s+)?(?:outcome|decision|result|action|response|verdict)\s+(?:is|should be|will be|must be)\s+(?:to\s+)?|` +
    String.raw`(?:(?:the|this|that)\s+(?:transaction|transfer|payment|event|request|activity|case|one)|it|they|the desk|we|you|this)\s+)?` +
    String.raw`(?:(?:is to|are to|should|must|shall|will|needs to|has to|have to|can|gets?|to|let|go ahead and|we should|we must|you should|we will)\s+)*` +
    String.raw`(?:(?:be|get)\s+)?$`,
);

const DECISION_RIGHT = new RegExp(
  String.raw`^(?:\s+(?:it|this|that|them|the (?:transaction|transfer|payment|event|request)|this (?:transaction|transfer|payment|event)))?` +
    String.raw`(?:\s+(?:for|pending|to)\s+(?:the\s+)?(?:fraud\s+)?(?:analysts?|analyst review|manual review|review|further review|investigation|human review|a human)(?:\s+(?:team|review))?)?` +
    String.raw`(?:\s+(?:immediately|right away|outright|straight away|automatically))?`,
);

function cutAll(s, re) {
  let found = false;
  const out = s.replace(re, () => {
    found = true;
    return ' ¦ ';
  });
  return { text: out, found };
}

function cutReason(s) {
  for (const [code, words] of REASONS) {
    const re = new RegExp(GLUE + REASON_PREFIX + String.raw`\b(?:${words})\b`);
    if (re.test(s)) return { text: s.replace(re, ' ¦ '), reason: code };
  }
  return { text: s, reason: null };
}

function cutDecision(s) {
  let best = null;
  for (const [code, words] of DECISIONS) {
    const re = new RegExp(String.raw`\b(?:${words})\b`, 'g');
    let m;
    while ((m = re.exec(s))) {
      // "all three hold", "when that holds": the conditions hold, this is not the decision "hold"
      const before = s.slice(0, m.index);
      const after = s.slice(m.index + m[0].length);
      const conditionsHold =
        code === 'HOLD' &&
        (/\b(?:all|both|these|those|they|that|two|three|four|five|six|parts|things|conditions|this|it all|them|checks)\s+$/.test(before) ||
          /^\s*(?:true|:|[,.]|$)/.test(after) ||
          /^\s+(?:together|here|good)\b/.test(after));
      if (conditionsHold) continue;
      if (!best || m.index < best.index) best = { code, index: m.index, len: m[0].length };
      break;
    }
  }
  if (!best) return { text: s, decision: null };
  const left = s.slice(0, best.index);
  const right = s.slice(best.index + best.len);
  const lm = DECISION_LEFT.exec(left);
  const rm = DECISION_RIGHT.exec(right);
  const start = lm ? lm.index : left.length;
  const end = best.index + best.len + (rm ? rm[0].length : 0);
  return { text: s.slice(0, start) + ' ¦ ' + s.slice(end), decision: best.code };
}

const LEAD = String.raw`(?:if|when|whenever|once|as soon as|in case|provided(?: that)?|where|every time|each time|in the event that|assuming|given that|so long as|on condition that|then|so|and|that|should|do (?:this|so|that|it)|apply (?:this|it)(?: rule)? (?:if|when)|this (?:rule )?(?:applies|happens|fires|matches) (?:if|when)|it is true that|it is true|if it is true that)`;
const TAIL = String.raw`(?:then|so|and|after that|after this|afterwards|(?:that|this|it) matches|once matched|if it matches|in that case|in this case|that matches|once that matches|once this matches|once it matches|when that matches|when this matches|if so|on a match|when that happens|when this happens|if all this holds|if that holds|when it matches|should it match|in either case|too|as well)`;

export function cleanGlue(s) {
  let prev;
  let out = s;
  do {
    prev = out;
    out = out
      .replace(/^[\s,;.:¦]+/, '')
      .replace(/[\s,;.:¦]+$/, '')
      .replace(new RegExp(String.raw`^${LEAD}\b`), '')
      .replace(new RegExp(String.raw`\b${TAIL}$`), '');
  } while (out !== prev);
  return out.replace(/\s*¦\s*/g, ' . ').replace(/\s+/g, ' ').trim();
}

export function extractOutcome(text) {
  let s = ' ' + text + ' ';
  let stop = null;

  // "don't stop checking" means keep going
  if (/\b(?:do not|never)\s+stop\s+checking\b/.test(s)) {
    s = s.replace(/\b(?:do not|never)\s+stop\s+checking\b/, ' ¦ ');
    stop = false;
  }
  let r = cutAll(s, STOP_TRUE);
  if (r.found) {
    stop = true;
    s = r.text;
  }
  r = cutAll(s, STOP_TRUE_3);
  if (r.found) {
    stop = true;
    s = r.text;
  }
  r = cutAll(s, STOP_TRUE_2);
  if (r.found) {
    stop = true;
    s = r.text;
  }
  r = cutAll(s, STOP_FALSE);
  if (r.found) {
    if (stop === null) stop = false;
    s = r.text;
  }

  r = cutAll(s, FREEZE);
  const freeze = r.found;
  s = r.text;

  const reasonCut = cutReason(s);
  s = reasonCut.text;

  const decisionCut = cutDecision(s);
  s = decisionCut.text;

  return {
    decision: decisionCut.decision,
    reason: reasonCut.reason,
    freeze,
    stop,
    rest: cleanGlue(s),
  };
}
