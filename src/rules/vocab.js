// The words risk officers use for each thing in the keyword table.
// Everything is lower-case because prepare.js lower-cases the text.

export const MONEY_OUT = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];

// Event types: how each is said in plain English
export const TYPE_NOUNS = [
  ['TRANSFER', String.raw`transfers?`],
  ['MFS_CASHOUT', String.raw`(?:mfs |mobile |agent )?cash ?outs?`],
  ['CARD_TXN', String.raw`card (?:payments?|transactions?|purchases?|txns?|spends?)`],
  ['BILL_PAY', String.raw`bill (?:payments?|pay)`],
  ['LOGIN', String.raw`log ?ins?|login attempts?|sign ?ins?|logged in|logging in`],
  ['SIM_SWAP', String.raw`sim(?: card)?(?: (?:was|has been|got|is|were))? (?:swaps?|swapped|replaced|replacements?)|swapped (?:the |their )?sim`],
  ['DEVICE_CHANGE', String.raw`device changes?|device (?:was |has been |got )?(?:changed|swapped|replaced)|changed (?:the |their )?device|(?:moved|switched) (?:the |their )?account to (?:a )?(?:new )?device`],
  ['PASSWORD_RESET', String.raw`password resets?|reset (?:the |their )?password|password (?:was |has been )?reset`],
  ['BENEFICIARY_ADD', String.raw`beneficiary (?:adds?|additions?)`],
  ['SALARY_CREDIT', String.raw`salary credits?`],
  ['REMITTANCE_IN', String.raw`(?:incoming )?remittances?`],
  ['ANALYST_VERDICT', String.raw`analysts? verdicts?`],
];

export const OUTGOING_SRC = String.raw`outgoing (?:payments?|transactions?|transfers?)|outbound payments?|money out (?:payments?|events?)|payments? (?:going|sent) out`;

export const TYPE_ANY_SRC = `(?:${OUTGOING_SRC}|${TYPE_NOUNS.map(([, s]) => s).join('|')})`;

// Plain-word enums
export const SEGMENT_WORDS = [
  ['STUDENT', String.raw`students?`],
  ['SALARIED', String.raw`salaried|salary earners?|employees?`],
  ['BUSINESS', String.raw`business(?:es)?|business owners?`],
  ['ELDERLY', String.raw`elderly|senior citizens?|seniors?|pensioners?|retirees?`],
  ['EXPAT_FAMILY', String.raw`expat families|expat family|expatriates?|expats?`],
  ['GENERAL', String.raw`general`],
];
export const RAIL_WORDS = [
  ['NPSB', String.raw`npsb`],
  ['BEFTN', String.raw`beftn`],
  ['RTGS', String.raw`rtgs`],
  ['INTERNAL', String.raw`internal`],
];
export const ENTRY_WORDS = [
  ['ONLINE', String.raw`online|e commerce|ecommerce|over the internet`],
  ['POS', String.raw`pos|point of sale|in person|in store|physical terminal|card present`],
];
export const VERDICT_WORDS = [
  ['FRAUD', String.raw`fraud|fraudulent|fraudster`],
  ['LEGIT', String.raw`legit|legitimate|genuine`],
];

export function enumValues(t, table) {
  const hits = [];
  for (const [code, src] of table) {
    const m = new RegExp(String.raw`\b(?:${src})\b`).exec(t);
    if (m) hits.push([m.index, code]);
  }
  return hits.sort((a, b) => a[0] - b[0]).map((h) => h[1]);
}

// Words the reader understands. A word in a leaf that is in neither list is "unexplained",
// and the rule is marked unsure.
const STOPWORDS = `a an the of to in on at by for with from this that these those it its is are was were be been being
has have had do does did not no and or but if then when whenever once while as than so such there their they them he she his her
we you i our your which who whom whose what where also already just still even only ever yet again any some each every all both
either neither per via into onto over under above below before after during within about around one two three four five six
other another own same same earlier latest last most recent previous preceding past current present now tonight whole full
exactly least more less fewer most much many few ormore orless ismissing containsany incl excl withcurrent withoutcurrent
true false null empty list lists values value words word things thing conditions condition hold holds apply applies met
used use uses using made make makes making took take takes taken given gave give got get gets qualifies qualify qualifying
count counts counted counting number total totals sum amounts sums largest biggest highest maximum different distinct
separate unique how many kind kinds time times long ago since passed elapsed minutes minute mins min hours hour days day
case second third first up here out up down whether among must qualify qualified totals figure happened moved equals took place happen occurred amount`.split(/\s+/);

export const DOMAIN_WORDS = `customer customers account accounts amount amounts taka bdt tk event events transaction transactions
payment payments transfer transfers payee payees counterparty beneficiary beneficiaries bank name memo note
login logins log failed fails failing fail failure unsuccessful successful successfully succeeded worked
sim swap swapped swaps device devices change changed changes password reset resets method methods
cash outs cashout cashouts mfs card cards merchant merchants category country identifier id agent agents
bill bills biller kind balance spend spent spending hour clock dhaka calendar city district place location geo home usual
rail rtgs npsb beftn internal online pos point sale segment age band aged student salaried business elderly expat family general
verdict analysts analyst legit legitimate fraud fraudster confirmed sequence seq judged saved sent send paid pay paying new never before
outgoing money incoming remittance salary credit source active inactive opened average monthly percentage percent denominator
rounding rounded down using first date missing null minutes ago string number boolean true false
saw see seen present matches match matching one hold qualify qualified qualifies each such own having holder
transaction's whom sent receive received receiving reached reach handled handle people persons senders payers
approve hold decline of denominator fraudster entered enter entry mode mfs desk currently
current counts counting while though newly added add adds adding ref reference`.split(/\s+/);

export const KNOWN_WORDS = new Set([...STOPWORDS, ...DOMAIN_WORDS]);
