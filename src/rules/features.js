// Linking a described measurement ("how many failed logins of this customer in the 45 minutes
// before this one") to a feature keyword of the official table.
//
// A description has: agg (count/sum/max/distinct/last/minutes), types, key (whose events),
// window, inc (does the current event count), where (extra filter) and of (what is counted).
// We compare it to every entry of FEATURES in src/shared/keywords.js. Nothing close? 'UNDEFINED'.

import { FEATURES } from '../shared/keywords.js';

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

function whereOf(f) {
  const w = f.where;
  if (!w) return 'none';
  if (w.path === 'success') return w.eq === false ? 'failed' : 'success';
  if (w.path === 'amount' && w.lte != null) return 'small';
  if (w.path === 'amount' && w.gte != null) return 'big';
  if (w.path === 'counterparty.first_seen') return 'newpayee';
  return 'other';
}

const keyName = (k) => {
  if (k === 'account_id') return 'account';
  if (k === 'customer.id') return 'customer';
  if (k === 'card_id') return 'card';
  if (k === 'device_id') return 'device';
  if (k === 'counterparty.account_id') return 'payee';
  return k;
};

// d = { agg, types, keys:Set|[], window, inc, where, of }
// returns { name, unsure, why } ; name null means "not in the table"
export function findFeature(d) {
  let cands = Object.entries(FEATURES).filter(([, f]) => {
    if (f.agg !== d.agg) return false;
    if ((f.window ?? null) !== (d.window ?? null)) return false;
    if (d.agg === 'distinct' && d.of && f.of !== d.of) return false;
    if (d.agg === 'last' && d.of && f.of !== d.of) return false;
    if (d.types && !sameSet(f.types, d.types)) return false;
    if ((d.where || 'none') !== whereOf(f)) return false;
    return true;
  });
  if (cands.length === 0) return { name: null };
  let unsure = false;
  let why = '';
  if (cands.length > 1) {
    if (d.inc != null) {
      const byInc = cands.filter(([, f]) => Boolean(f.inc) === d.inc);
      if (byInc.length) cands = byInc;
    }
  }
  if (cands.length > 1 && d.keys && d.keys.length) {
    const byKey = cands.filter(([, f]) => d.keys.includes(keyName(f.key)));
    if (byKey.length) cands = byKey;
  }
  if (cands.length > 1) {
    const plain = cands.filter(([, f]) => !f.inc);
    if (plain.length) cands = plain;
    if (cands.length > 1) {
      unsure = true;
      why = 'several features fit: ' + cands.map(([n]) => n).join(', ');
    }
  }
  const [name, f] = cands[0];
  if (d.keys && d.keys.length && !d.keys.includes(keyName(f.key)) && d.keysExplicit) {
    unsure = true;
    why = `owner differs: text says ${d.keys.join('/')}, table says ${keyName(f.key)}`;
  }
  if (d.inc != null && Boolean(f.inc) !== d.inc && d.incExplicit) {
    unsure = true;
    why = `current-event counting differs for ${name}`;
  }
  return { name, unsure, why };
}
