// US dollar prices from the Central Bank of Liberia's daily exchange rate.
// The CBL publishes "Daily Exchange Rates" (buying and selling, L$ per US$1) on its website.
// We read the newest row a few times a day and keep the last good rate, so a slow or broken
// CBL page never changes prices to something wrong; it just keeps yesterday's rate.
const CBL_URL = process.env.FX_URL || 'https://www.cbl.org.lr/research/buying-selling-rates';
const DAYS = 'Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday';

// Pull the newest date, buying and selling rate out of the CBL page
function parse(html) {
  const text = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const row = text.match(new RegExp(`(?:${DAYS}),\\s+([A-Z][a-z]+ \\d{1,2}, \\d{4})\\s*L\\$\\s*([\\d,]+(?:\\.\\d+)?)\\s*/\\s*US\\$\\s*1(?:\\.00)?\\s*L\\$\\s*([\\d,]+(?:\\.\\d+)?)\\s*/\\s*US\\$\\s*1`));
  let date, buyS, sellS;
  if (row) [, date, buyS, sellS] = row;
  else {   // layout changed: take the first two rates on the page and the first date before them
    const rates = [...text.matchAll(/L\$\s*([\d,]+(?:\.\d+)?)\s*\/\s*US\$\s*1/g)]; if (rates.length < 2) return null;
    const dm = text.slice(0, rates[0].index).match(/([A-Z][a-z]+ \d{1,2}, \d{4})(?![\s\S]*[A-Z][a-z]+ \d{1,2}, \d{4})/) || text.match(/([A-Z][a-z]+ \d{1,2}, \d{4})/);
    if (!dm) return null; [date, buyS, sellS] = [dm[1], rates[0][1], rates[1][1]];
  }
  const buy = Number(buyS.replace(/,/g, '')), sell = Number(sellS.replace(/,/g, ''));
  const d = new Date(date + ' 12:00 UTC');
  if (!(buy > 20 && buy < 2000 && sell > 20 && sell < 2000) || Math.abs(buy - sell) / buy > 0.2 || isNaN(d)) return null;
  return { buy, sell, date: d.toISOString().slice(0, 10) };
}

async function fetchRate() {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(CBL_URL, { signal: ctrl.signal, headers: { 'user-agent': 'BlueHub/1.0 (exchange rate check)', accept: 'text/html' } });
    if (!r.ok) throw new Error(`CBL website answered ${r.status}`);
    const rate = parse(await r.text());
    if (!rate) throw new Error('Could not find the rate on the CBL page');
    return rate;
  } finally { clearTimeout(t); }
}

module.exports = { CBL_URL, parse, fetchRate };
