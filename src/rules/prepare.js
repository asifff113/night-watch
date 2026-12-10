// Step 1 of reading a rule: tidy the English.
//  - "quoted values" are cut out and kept exactly (case, spaces, Bangla); the text keeps a
//    placeholder such as QVA instead
//  - everything else is lower-cased, curly quotes and dashes are straightened,
//    "it's" becomes "it is", "customer's" becomes "customer"

const letters = (i) => {
  let n = i;
  let s = '';
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
};

export const makePlaceholder = (prefix, i) => prefix + letters(i);

function tidyPlain(seg) {
  return seg
    .toLowerCase()
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[‐-―−]/g, '-')
    .replace(/৳/g, ' ')
    .replace(/%/g, ' percent ')
    .replace(/\bcan't\b/g, 'can not')
    .replace(/\bwon't\b/g, 'will not')
    .replace(/\b(it|that|there|this|he|she|what|who|here)'s\b/g, '$1 is')
    .replace(/n't\b/g, ' not')
    .replace(/'ve\b/g, ' have')
    .replace(/'re\b/g, ' are')
    .replace(/'ll\b/g, ' will')
    .replace(/'d\b/g, ' would')
    .replace(/'s\b/g, '')
    .replace(/s'(?=[\s,.;:)]|$)/g, 's')
    .replace(/'/g, '')
    .replace(/(?<=[a-z])-(?=[a-z])/g, ' ');
}

export function prepare(text) {
  const quotes = [];
  const src = String(text ?? '')
    .normalize('NFC')
    .replace(/[“”„‟″«»]/g, '"');
  const parts = src.split('"');
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const inside = i % 2 === 1 && i < parts.length - 1;
    if (inside) {
      out += ' ' + makePlaceholder('QV', quotes.length) + ' ';
      quotes.push(parts[i]);
    } else {
      out += tidyPlain(parts[i]);
    }
  }
  out = out
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
  return { text: out, quotes };
}
