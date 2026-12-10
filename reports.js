// Sales reports for a voucher site: totals, sales over time, by plan, by seller, and busy hours.
// Plus a real Excel (.xlsx) file, built here with no packages (an .xlsx is a zip of XML files).
const zlib = require('node:zlib');

const DAY = 86400000;
const iso = t => new Date(t).toISOString();
const dayKey = t => iso(t).slice(0, 10);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// The periods a person can pick. Times are UTC, which is Liberia's time zone.
function period(key, now = Date.now()) {
  const today = Date.parse(dayKey(now) + 'T00:00:00Z');
  const d = new Date(today), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const P = {
    '7d': ['Last 7 days', today - 6 * DAY, today + DAY],
    '30d': ['Last 30 days', today - 29 * DAY, today + DAY],
    '90d': ['Last 90 days', today - 89 * DAY, today + DAY],
    month: ['This month', Date.UTC(y, m, 1), today + DAY],
    lastmonth: ['Last month', Date.UTC(y, m - 1, 1), Date.UTC(y, m, 1)],
    year: ['This year', Date.UTC(y, 0, 1), today + DAY],
  };
  const k = P[key] ? key : '30d';
  return { key: k, label: P[k][0], from: P[k][1], to: P[k][2], options: Object.entries(P).map(([id, [label]]) => ({ id, label })) };
}

// Who made the sale, in words a shop owner uses
function channel(r, actorLabel) {
  if (r.agent_id) return { key: 'agent:' + r.agent_id, label: 'Reseller ' + (r.agent_name || '#' + r.agent_id) };
  if (!r.batch_id) return { key: 'online', label: 'Mobile money (online)' };
  if (r.note === 'Quick sell') return { key: 'quick:' + (r.created_by || 'admin'), label: actorLabel(r.created_by) + ' · Quick sell' };
  return { key: 'batch:' + (r.created_by || 'admin'), label: actorLabel(r.created_by) + ' · printed vouchers' };
}

// Where a voucher was first used (its router's location). Vouchers work at every location; this is where the customer came online.
const locLabel = r => r.router_id ? (String(r.loc || '').trim() || 'No location set') : r.first_used_at ? 'Location not recorded' : 'Not used yet';
const locKey = name => String(name || '').trim().toLowerCase();
function build(db, key, actorLabel, now = Date.now(), loc = '') {
  const p = period(key, now);
  const locations = db.prepare("SELECT TRIM(location) AS name FROM routers WHERE TRIM(COALESCE(location, '')) != '' GROUP BY LOWER(TRIM(location)) ORDER BY LOWER(TRIM(location))").all().map(x => x.name);
  const only = locations.find(n => locKey(n) === locKey(loc)) || '';
  let rows = db.prepare(`SELECT v.id, v.code, v.sold_at, v.first_used_at, v.batch_id, v.agent_id, v.revoked, v.router_id, rt.location AS loc,
      COALESCE(v.sale_price, p.price) AS price, p.id AS plan_id, p.name AS plan, b.created_by, b.note, u.name AS agent_name
    FROM vouchers v JOIN plans p ON p.id = v.plan_id LEFT JOIN batches b ON b.id = v.batch_id LEFT JOIN users u ON u.id = v.agent_id LEFT JOIN routers rt ON rt.id = v.router_id
    WHERE v.sold = 1 AND v.sold_at >= ? AND v.sold_at < ? ORDER BY v.sold_at`).all(iso(p.from), iso(p.to));
  let used = db.prepare('SELECT v.first_used_at, v.router_id, rt.location AS loc FROM vouchers v LEFT JOIN routers rt ON rt.id = v.router_id WHERE v.first_used_at >= ? AND v.first_used_at < ?').all(iso(p.from), iso(p.to));
  for (const r of rows) r.location = locLabel(r);
  const byLoc = new Map();
  for (const r of rows) { const l = byLoc.get(r.location) || { name: r.location, count: 0, revenue: 0, real: !!r.router_id && !!String(r.loc || '').trim() }; l.count++; l.revenue += r.price; byLoc.set(r.location, l); }
  for (const n of locations) if (![...byLoc.keys()].some(k => locKey(k) === locKey(n))) byLoc.set(n, { name: n, count: 0, revenue: 0, real: true });
  const byLocation = [...byLoc.values()].sort((a, b) => (b.real - a.real) || (b.revenue - a.revenue) || a.name.localeCompare(b.name));
  if (only) { rows = rows.filter(r => locKey(r.location) === locKey(only)); used = used.filter(u => u.router_id && locKey(u.loc) === locKey(only)); }

  const days = Math.round((p.to - p.from) / DAY);
  const byWeek = days > 45;
  // sales over time: one bar per day, or per week (weeks start on Monday) for long periods
  const buckets = [];
  if (!byWeek) for (let t = p.from; t < p.to; t += DAY) buckets.push({ key: dayKey(t), from: t, revenue: 0, count: 0 });
  else {
    let t = p.from - ((new Date(p.from).getUTCDay() + 6) % 7) * DAY;
    for (; t < p.to; t += 7 * DAY) buckets.push({ key: dayKey(Math.max(t, p.from)), from: t, revenue: 0, count: 0 });
  }
  const bucketOf = s => { const t = Date.parse(s); let i = buckets.length - 1; while (i > 0 && buckets[i].from > t) i--; return buckets[i]; };

  const plans = new Map(), sellers = new Map();
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, count: 0 }));
  const weekdays = WEEKDAYS.map((name, i) => ({ name, i, count: 0, revenue: 0 }));
  let revenue = 0;
  for (const r of rows) {
    revenue += r.price;
    const b = bucketOf(r.sold_at); b.revenue += r.price; b.count++;
    const pl = plans.get(r.plan_id) || { name: r.plan, count: 0, revenue: 0 }; pl.count++; pl.revenue += r.price; plans.set(r.plan_id, pl);
    const ch = channel(r, actorLabel); const s = sellers.get(ch.key) || { name: ch.label, count: 0, revenue: 0 }; s.count++; s.revenue += r.price; sellers.set(ch.key, s);
    const wd = weekdays[new Date(r.sold_at).getUTCDay()]; wd.revenue += r.price;
    r.seller = ch.label;
  }
  // busy times: when customers start using their vouchers (they come online)
  for (const u of used) { const d = new Date(u.first_used_at); hours[d.getUTCHours()].count++; weekdays[d.getUTCDay()].count++; }
  const best = buckets.reduce((a, b) => (b.revenue > (a ? a.revenue : 0) ? b : a), null);
  const busiestHour = hours.reduce((a, b) => (b.count > a.count ? b : a), hours[0]);
  const byPlan = [...plans.values()].sort((a, b) => b.revenue - a.revenue);
  return {
    period: p, byWeek, rows, buckets, revenue, count: rows.length,
    perDay: days ? revenue / days : 0, best: best && best.revenue > 0 ? best : null,
    byPlan, bySeller: [...sellers.values()].sort((a, b) => b.revenue - a.revenue),
    hours, weekdays, connections: used.length, busiestHour: busiestHour.count ? busiestHour : null,
    topPlan: byPlan[0] || null,
    locations, location: only, byLocation,
  };
}

// ---------- .xlsx writer ----------
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = buf => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text, 'utf8'), comp = zlib.deflateRawSync(data), nm = Buffer.from(name), crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(0, 10); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, comp); central.push(c, nm); off += 30 + nm.length + comp.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}
const x = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const col = i => { let s = ''; i++; while (i) { s = String.fromCharCode(65 + ((i - 1) % 26)) + s; i = Math.floor((i - 1) / 26); } return s; };
// Styles: 0 normal, 1 bold header, 2 money (#,##0.00), 3 date-time, 4 date, 5 title, 6 bold money
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm"/><numFmt numFmtId="166" formatCode="yyyy-mm-dd"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF020560"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF020560"/></patternFill></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="7"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="166" applyNumberFormat="1"/><xf fontId="2" applyFont="1"/><xf numFmtId="164" fontId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
const excelDate = t => (Date.parse(t) / DAY) + 25569;
// cells: string | number | {v, s} where s is a style index; {d: iso} for dates
function sheetXml(rows, widths) {
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => {
    if (c == null || c === '') return '';
    const ref = col(ci) + (ri + 1);
    const o = typeof c === 'object' ? c : { v: c };
    if (o.d) return `<c r="${ref}" s="${o.s ?? 3}"><v>${excelDate(o.d)}</v></c>`;
    if (typeof o.v === 'number' && isFinite(o.v)) return `<c r="${ref}"${o.s ? ` s="${o.s}"` : ''}><v>${o.v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${o.s ? ` s="${o.s}"` : ''}><is><t xml:space="preserve">${x(o.v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const cols = widths ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${body}</sheetData></worksheet>`;
}
function workbook(sheets) {   // [{name, rows, widths}]
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${x(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows, s.widths)]),
  ];
  return zip(files);
}

// The report as an Excel workbook
function toXlsx(R, { business, currency }) {
  const H = a => a.map(v => ({ v, s: 1 })), M = v => ({ v: Math.round(v * 100) / 100, s: 2 });
  const hourLabel = h => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`;
  const summary = [
    H(['Sales report', '']),
    ['Business', business], ['Period', `${R.period.label} (${dayKey(R.period.from)} to ${dayKey(R.period.to - 1)})`], ['Currency', currency],
    ['Total sales', M(R.revenue)], ['Vouchers sold', R.count], ['Average per day', M(R.perDay)],
    ['Best ' + (R.byWeek ? 'week' : 'day'), R.best ? `${R.best.key} (${currency} ${R.best.revenue.toLocaleString('en-US')})` : '-'],
    ['Top plan', R.topPlan ? `${R.topPlan.name} (${R.topPlan.count} sold)` : '-'],
    ['Customers came online', R.connections],
    ['Busiest hour', R.busiestHour ? `${hourLabel(R.busiestHour.h)} (${R.busiestHour.count})` : '-'],
    ['Made', { d: new Date().toISOString(), s: 3 }],
  ];
  const time = [H([R.byWeek ? 'Week starting' : 'Date', 'Vouchers sold', `Sales (${currency})`]), ...R.buckets.map(b => [{ d: b.key + 'T00:00:00Z', s: 4 }, b.count, M(b.revenue)]),
    [{ v: 'Total', s: 0 }, R.count, M(R.revenue)]];
  const plan = [H(['Plan', 'Vouchers sold', `Sales (${currency})`, 'Share of sales']), ...R.byPlan.map(p => [p.name, p.count, M(p.revenue), { v: R.revenue ? Math.round(p.revenue / R.revenue * 1000) / 10 + '%' : '0%' }])];
  const seller = [H(['Sold by', 'Vouchers sold', `Sales (${currency})`]), ...R.bySeller.map(s => [s.name, s.count, M(s.revenue)])];
  const busy = [H(['Hour', 'Customers came online']), ...R.hours.map(h => [hourLabel(h.h), h.count]), [], H(['Day of the week', 'Customers came online', `Sales (${currency})`]), ...[1, 2, 3, 4, 5, 6, 0].map(i => R.weekdays[i]).map(w => [w.name, w.count, M(w.revenue)])];
  const list = [H(['Sold at', 'Voucher code', 'Plan', `Price (${currency})`, 'Sold by', 'First used', 'Location (first used)']), ...R.rows.map(r => [{ d: r.sold_at }, r.code, r.plan, M(r.price), r.seller, r.first_used_at ? { d: r.first_used_at } : '', r.location])];
  const locs = [H(['Location (where vouchers were first used)', 'Vouchers sold', `Sales (${currency})`, 'Share of sales']), ...R.byLocation.map(l => [l.name, l.count, M(l.revenue), { v: R.revenue ? Math.round(l.revenue / R.revenue * 1000) / 10 + '%' : '0%' }])];
  if (R.location) summary.splice(3, 0, ['Location', R.location]);
  return workbook([
    { name: 'Summary', rows: summary, widths: [26, 46] },
    { name: R.byWeek ? 'By week' : 'By day', rows: time, widths: [16, 15, 16] },
    { name: 'By plan', rows: plan, widths: [24, 15, 16, 15] },
    { name: 'By seller', rows: seller, widths: [36, 15, 16] },
    ...(R.location ? [] : [{ name: 'By location', rows: locs, widths: [40, 15, 16, 15] }]),
    { name: 'Busy times', rows: busy, widths: [20, 22, 16] },
    { name: 'All sales', rows: list, widths: [18, 16, 20, 14, 34, 18, 26] },
  ]);
}

module.exports = { period, build, toXlsx, workbook, WEEKDAYS };
