// Step 1: tidy the text. Straighten quotes, park each "quoted value" in a list
// (the original is kept exactly), and protect little lists that must not be split.

const EVENT_NOUN =
  '(?:logins?|transfers?|MFS cash-?outs?|card payments?|bill payments?|SIM swaps?|password resets?|device changes?)';

export function prepare(raw) {
  let s = String(raw ?? '');
  s = s.replace(/[“”„‟«»]/g, '"');
  s = s.replace(/[‘’‛ʼ]/g, "'");
  s = s.replace(/−/g, '-');
  const quotes = [];
  s = s.replace(/"([^"]*)"/g, (_all, inside) => {
    quotes.push(inside);
    return ` <q${quotes.length - 1}> `;
  });
  s = s.replace(/"/g, ' ');
  s = protectLists(s);
  s = s.replace(/\s+/g, ' ').trim();
  return { text: s, quotes };
}

// "(transfers, MFS cash-outs, card payments or bill payments)" is dropped: the words
// "outgoing payments" before it already say it. Other short lists are joined with "/".
function protectLists(s) {
  s = s.replace(/\([^()]*\)/g, (inside) => {
    const has = (re) => re.test(inside);
    const all4 = has(/transfer/i) && has(/cash-?out/i) && has(/card payment/i) && has(/bill payment/i);
    return all4 ? ' ' : inside;
  });
  s = s.replace(/\b(?:an? )?transfers?,? (?:an? )?MFS cash-?outs?,? (?:an? )?card payments?,? (?:or|and) (?:an? )?bill payments?/gi, 'outgoing payments');
  const list = new RegExp(`\\b(${EVENT_NOUN})((?:\\s*,\\s*${EVENT_NOUN})*)\\s*(?:,\\s*)?(?:or|and)\\s+(${EVENT_NOUN})`, 'gi');
  s = s.replace(list, (_m, a, mid, b) => `${a}${mid.replace(/\s*,\s*/g, '/')}/${b}`);
  s = s.replace(/\bcity or district\b/gi, 'city/district');
  s = s.replace(/\bon top of (?:both of |all of )?(?:those|these|them)(?: two| three)?\b,?/gi, ' ');
  s = s.replace(/\b(?:it is|it's) (?:true|the case) that\b/gi, ' ');
  s = s.replace(/\bwhether\b/gi, ' ');
  // These notes describe a feature's calculation and are not separate comparisons.
  s = s.replace(/\s*\((?:both ends of the window included|rounded down|skipping events without an amount|events without an amount are skipped|missing if\b)[^()]*\)/gi, (note) => {
    return /this (?:event|one) (?:included|(?:also )?counts|counting too)|includ(?:ing|es) this (?:event|one)/i.test(note)
      ? ' _INCLUDE_CURRENT_ ' : ' ';
  });
  s = s.replace(/,?\s*with that average counted as at least 1\b/gi, ' ');
  s = s.replace(/,?\s*missing if (?:there is )?none or (?:if )?(?:it|that event) has no (?:memo|new device|method)\b/gi, ' ');
  s = s.replace(/\bwhose success (?:equals|is) (true|false)\b/gi, (_match, value) => {
    return value.toLowerCase() === 'true' ? ' successful ' : ' failed ';
  });
  s = s.replace(/\bpayments? out\b/gi, 'outgoing payments');
  s = s.replace(/\blogged in or sent transfers?\b/gi, 'logins/transfers');
  s = s.replace(/\btransfers? whose payee's first[- ](?:paid|seen) date (?:was|is) missing(?: or null)?/gi, 'transfers _NEWPAYEE_');
  s = s.replace(/\btransfers? with a missing(?: or null)? first[- ]paid date for the payee\b/gi, 'transfers _NEWPAYEE_');
  // Qualifiers that are part of a feature's name
  s = s.replace(/,?\s*(?:counting only |only counting |of |for )?(?:the )?transfers whose first[- ](?:paid|seen)(?: date)?(?: for the payee)? (?:was|is|were) missing(?: or null)?/gi, ' _NEWPAYEE_ ');
  s = s.replace(/\b(payments?|cash-?outs?|transfers?(?:\/\w+(?: \w+)?)?)\s+(?:each\s+)?(?:for|of)\s+(?:at least\s+)?10000(?:\s+Taka)?(?:\s+or more)?(?:\s+each)?/gi, '$1 _BIG_ ');
  s = s.replace(/\b(payments?|cash-?outs?)\s+(?:each\s+)?(?:for|of)\s+(?:at most\s+|no more than\s+)?100(?:\s+Taka)?(?:\s+or less)?(?:\s+each)?/gi, '$1 _SMALL_ ');
  s = s.replace(/\b(?:each\s+)?(?:for|of)\s+(?:at most\s+|no more than\s+)?100(?:\s+Taka)?\s+or less(?:\s+each)?/gi, ' _SMALL_ ');
  s = s.replace(/\b(?:each\s+)?(?:for|of)\s+(?:at least\s+)?10000(?:\s+Taka)?(?:\s+or more)?\s+each/gi, ' _BIG_ ');
  s = s.replace(/\bwhose amount is at most 100\b/gi, ' _SMALL_ ');
  s = s.replace(/\bwhose amount is at least 10000\b/gi, ' _BIG_ ');
  s = s.replace(/,?\s*using at least 1 Taka as the denominator(?:\s*(?:,\s*)?and rounding the percentage down)?,?/gi, ' ');
  s = s.replace(/,?\s*rounding the percentage down,?/gi, ' ');
  s = s.replace(/\bwere each\b/gi, ' ');
  // Numbered parts: "One: ... Two: ..." become a plain list
  s = s.replace(/\beither of these (?:two|three|four)(?: (?:is|are) true)?\s*\.?/gi, 'any one of these: ');
  s = s.replace(/\b(?:One|First):\s*/g, ' ');
  s = s.replace(/\b(?:Two|Three|Four|Second|Third):\s*/g, '; ');
  s = s.replace(/\.\s*;/g, ';');
  return s;
}
