// Reads a mobile money text message (MTN MoMo, Orange Money) that someone pastes in,
// and pulls out what we need to find the matching payment: transaction ID, amount, currency, phone, name.
// Message wording differs between networks and changes over time, so this looks for the pieces
// rather than one exact layout, and every match is shown to a person before anything is approved.

const clean = s => String(s || '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();
const normTxn = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function phoneOf(text) {
  const m = text.match(/(?:\+?231[\s-]?|\b0)(\d{2})[\s-]?(\d{3})[\s-]?(\d{4})\b/);
  return m ? '0' + m[1] + m[2] + m[3] : null;
}

// Amounts look like "LRD 1,500.00", "L$1500", "1500 LRD", "USD 9.14", "US$10", "$10"
const AMOUNT = /(LRD|L\$|LD|USD|US\$|\$)\s?([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s?(LRD|LD|USD)\b/gi;
function amountsOf(text) {
  const out = [];
  for (const m of text.matchAll(AMOUNT)) {
    const cur = (m[1] || m[4]).toUpperCase(), n = Number((m[2] || m[3]).replace(/,/g, ''));
    if (!(n > 0)) continue;
    const before = text.slice(Math.max(0, m.index - 30), m.index).toLowerCase();
    // skip the balance and fee lines
    const skip = /(bal(ance)?|fee|charge|tax|commission)\W*(is|:|of)?\W*$/.test(before) || /(new|available|current)\s+bal/.test(before);
    out.push({ amount: n, currency: /^L|^LD/.test(cur) ? 'LRD' : 'USD', skip });
  }
  return out;
}

function txnOf(text) {
  // a labelled ID first: "Transaction ID: 8457291034", "Trans ID 123", "TxnId:...", "Ref: ...", "Financial Transaction Id: ..."
  const lab = text.match(/(?:financial\s+)?(?:trans(?:action)?|txn|tx)\.?\s*(?:id|ref(?:erence)?|no|number|#)?\.?\s*[:#-]?\s*([A-Z0-9][A-Z0-9.\-]{4,39})/i)
    || text.match(/\b(?:ref(?:erence)?|receipt|id)\s*(?:no|number)?\.?\s*[:#-]\s*([A-Z0-9][A-Z0-9.\-]{4,39})/i);
  if (lab && /\d/.test(lab[1])) return lab[1].replace(/[.\-]+$/, '');
  // otherwise the longest code-looking word that is not a phone number, date or amount
  const words = (text.match(/\b[A-Z0-9][A-Z0-9.\-]{6,39}\b/gi) || [])
    .filter(w => /\d/.test(w) && !/^(?:0|231)\d{8,10}$/.test(w.replace(/\D/g, '')) && !/^\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}$/.test(w) && !/^[\d,]+\.\d{2}$/.test(w) && w.replace(/\D/g, '').length >= 6);
  return words.sort((a, b) => b.length - a.length)[0] || null;
}

function nameOf(text) {
  const m = text.match(/\bfrom\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,3})/);
  return m && !/^(MTN|Orange|Lonestar|MoMo)$/i.test(m[1]) ? m[1] : null;
}

function parse(raw) {
  const text = clean(raw);
  if (text.length < 10) return null;
  const amounts = amountsOf(text), main = amounts.find(a => !a.skip) || null;
  const txn = txnOf(text); if (!txn && !main) return null;
  const network = /orange/i.test(text) ? 'orange' : /mtn|momo|lonestar/i.test(text) ? 'mtn' : null;
  return { txn, amount: main ? main.amount : null, currency: main ? main.currency : null, phone: phoneOf(text), name: nameOf(text), network, received: /receiv|credited|you have been paid|from\b/i.test(text) };
}

// Score how well one payment we are waiting for fits the message. Returns { score, checks } — checks say what agreed.
function compare(sms, { txn, amount, currency, phone }) {
  const checks = {
    txn: sms.txn && txn ? normTxn(sms.txn) === normTxn(txn) : null,
    amount: sms.amount != null && amount != null ? Math.abs(sms.amount - Number(amount)) < 0.005 && (!sms.currency || !currency || sms.currency === currency) : null,
    phone: sms.phone && phone ? sms.phone === String(phone).replace(/\D/g, '').replace(/^231/, '0') : null,
  };
  const score = (checks.txn ? 10 : 0) + (checks.amount ? 3 : 0) + (checks.phone ? 2 : 0) - (checks.amount === false ? 2 : 0) - (checks.txn === false && sms.txn ? 1 : 0);
  return { score, checks };
}

// Best matches among the payments waiting: a transaction ID match, or same amount + same phone
function match(sms, waiting) {
  return waiting.map(w => ({ item: w, ...compare(sms, w) }))
    .filter(r => r.checks.txn || (r.checks.amount && r.checks.phone))
    .sort((a, b) => b.score - a.score);
}

module.exports = { parse, compare, match, normTxn };
