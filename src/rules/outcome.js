// Step 2: find the outcome wherever it sits, record it, and cut it out.
// Section 1.7 fixes the words: approve/hold/decline it, "as <fraud family>",
// "freeze the account", "don't check any further rules" / "keep checking the rest".

const REASONS = [
  [/\bas (?:an? )?account takeover\b/i, 'ACCOUNT_TAKEOVER'],
  [/\bas (?:an? )?mule activity\b/i, 'MULE_ACTIVITY'],
  [/\bas (?:an? )?social engineering scam\b/i, 'SOCIAL_ENGINEERING_SCAM'],
  [/\bas (?:an? )?card testing\b/i, 'CARD_TESTING'],
  [/\bas (?:an? )?dormant reactivation\b/i, 'DORMANT_REACTIVATION'],
  [/\bwith no fraud reason\b|\bas no fraud\b|\bwithout (?:a|any) fraud reason\b/i, 'NONE'],
];

const FREEZE = /\b(?:and )?freeze (?:the )?account\b/i;
const STOP = /\b(?:and )?(?:do ?n'?t|do not|never) (?:check|evaluate|run|look at) (?:any )?(?:further|more|other|later|remaining) rules\b|\b(?:and )?stop checking(?: further| any further)?(?: rules)?\b/i;
const KEEP = /\b(?:and )?(?:keep|continue) (?:on )?checking(?: the rest| the remaining rules| further rules| the other rules)?\b/i;
const DECISION = /\b(approve|hold|decline) it\b(?: for (?:the )?(?:analysts|analyst team|bank'?s analysts|desk))?/i;
const MATCH_WORDS = [
  /\b(?:on a match|once (?:that|it|this) matches|when (?:it|that|this) matches|if (?:it|that|this) matches)\b,?/gi,
  /\b(?:when|if|once)\s+(?:all (?:three|two|four) (?:hold|are true)|all of them hold|they are|they do|that holds|that is so|so|it does)\s*[,.]/gi,
  /\bit applies (?:when|if)\b/gi,
];

export function cutOutcome(text) {
  let s = text;
  const out = { decision: null, reason: null, freeze: false, stop: null };

  const dec = s.match(DECISION);
  if (dec) {
    const word = dec[1].toLowerCase();
    out.decision = word === 'approve' ? 'APPROVE' : word === 'hold' ? 'HOLD' : 'DECLINE';
    s = s.replace(DECISION, ' § ');
  }
  for (const [re, code] of REASONS) {
    if (re.test(s)) { out.reason = code; s = s.replace(re, ' § '); break; }
  }
  if (FREEZE.test(s)) { out.freeze = true; s = s.replace(FREEZE, ' § '); }
  if (STOP.test(s)) { out.stop = true; s = s.replace(STOP, ' § '); }
  else if (KEEP.test(s)) { out.stop = false; s = s.replace(KEEP, ' § '); }
  for (const re of MATCH_WORDS) s = s.replace(re, ' § ');

  // Fold neighbouring cut marks together, then remove them with their glue words.
  s = s.replace(/§(?:[\s,.]*(?:\b(?:and|then|also|with)\b)?[\s,.]*§)+/g, '§');
  s = s.replace(/[\s,]*(?:\b(?:and|then|also)\b\s*)?§[\s,]*(?:\bthen\b\s*)?/g, ' ');
  s = s.replace(/\s+/g, ' ').replace(/^[\s,.;]+/, '');
  s = s.replace(/(^|[.;:,]\s*)(?:if|when|whenever|provided(?: that)?|given that|then)\s+(?!it qualifies)/gi, '$1');
  s = s.replace(/^\s*(?:and|then|,|\.)\s*/i, '');
  s = s.replace(/\s+/g, ' ').replace(/^[\s,.;]+|[\s,.;]+$/g, '');
  return { outcome: out, rest: s };
}
