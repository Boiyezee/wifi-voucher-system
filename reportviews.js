// The Reports page: plain SVG charts (no libraries), each with a hover tooltip and a table view.
const V = require('./views');
const { esc, layout, money } = V;
const NAVY = '#020560';

const num = n => Math.round(n).toLocaleString('en-US');
// A neat top for the axis: 1, 2, 2.5 or 5 times a power of ten
// Round step for 4 gridlines: 1, 2, 2.5 or 5 times a power of ten
function niceStep(v) { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p; return 10 * p; }
const short = n => n >= 1e6 ? +(n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? +(n / 1e3).toFixed(2) + 'k' : String(+n.toFixed(2));

// Vertical bars. items: [{label, value, tip, tick}] — tick: show this label under the axis
function columns(items, o) {
  // a wide drawing for laptops and a narrow one for phones, so labels stay readable on both
  return `<div class="rg-wide">${columns1(items, o)}</div><div class="rg-narrow">${columns1(items, { ...o, W: 360, h: Math.round((o.h || 240) * 0.9), narrow: true })}</div>`;
}
function columns1(items, { h = 240, W = 720, title, whole = false, narrow = false }) {
  const padL = narrow ? 36 : 46, padB = 28, padT = 10, plotW = W - padL - 6, plotH = h - padB - padT;
  const top = Math.max(0, ...items.map(i => i.value));
  let step = niceStep(top / 4); if (whole) step = Math.max(1, Math.ceil(step));
  const steps = Math.max(1, Math.ceil(top / step)), max = step * steps;
  const n = Math.max(items.length, 1), slot = plotW / n, gap = Math.min(Math.max(slot * 0.22, 2), 12), bw = Math.max(slot - gap, 1.5);
  const y = v => padT + plotH - (v / max) * plotH;
  const grid = Array.from({ length: steps + 1 }, (_, k) => k * step).map(v => `<g><line x1="${padL}" x2="${W - 6}" y1="${y(v)}" y2="${y(v)}" class="rg-grid"/><text x="${padL - 8}" y="${y(v) + 4}" class="rg-ax" text-anchor="end">${short(v)}</text></g>`).join('');
  const bars = items.map((it, i) => {
    const x = padL + i * slot + gap / 2, top = y(it.value), bh = padT + plotH - top, r = Math.min(4, bw / 2, bh);
    const d = bh <= 0 ? '' : `M${x},${padT + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${padT + plotH} Z`;
    return `<g class="rg-bar" data-tip="${esc(it.tip)}"><rect x="${padL + i * slot}" y="${padT}" width="${slot}" height="${plotH}" fill="transparent"/>${d ? `<path d="${d}"/>` : ''}</g>`;
  }).join('');
  const thin = narrow && items.length > 12 ? Math.ceil(items.filter(i => i.tick).length / 4) : 1; let tk = 0;
  const ticks = items.map((it, i) => it.tick && (tk++ % thin === 0) ? `<text x="${padL + i * slot + slot / 2}" y="${h - 8}" class="rg-ax" text-anchor="middle">${esc(it.tick)}</text>` : '').join('');
  return `<svg class="rg-svg" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(title)}">${grid}<line x1="${padL}" x2="${W - 6}" y1="${padT + plotH}" y2="${padT + plotH}" class="rg-base"/>${bars}${ticks}</svg>`;
}
// Horizontal bars with the name and value written beside each bar
function hbars(items, { title }) {
  if (!items.length) return '';
  const max = Math.max(...items.map(i => i.value), 1);
  return `<div class="rg-hbars" role="img" aria-label="${esc(title)}">${items.map(it => `<div class="rg-hrow rg-bar" data-tip="${esc(it.tip)}">
    <span class="rg-hname">${esc(it.label)}</span>
    <span class="rg-htrack"><i style="width:${Math.max(it.value / max * 100, it.value > 0 ? 1.5 : 0).toFixed(1)}%"></i></span>
    <span class="rg-hval">${esc(it.valueText)}</span></div>`).join('')}</div>`;
}
const tableView = (head, rows) => `<details class="rg-table"><summary>Show as a table</summary><div class="table-wrap"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;

function reportsPage({ R, flash }) {
  const fmtDay = k => new Date(k + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const wd = k => new Date(k + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
  const n = R.buckets.length, every = n <= 8 ? 1 : n <= 16 ? 2 : n <= 35 ? 5 : Math.ceil(n / 8);
  const timeItems = R.buckets.map((b, i) => ({ label: b.key, value: b.revenue, tick: i % every === 0 ? (n <= 8 ? wd(b.key) + ' ' + fmtDay(b.key).split(' ')[0] : fmtDay(b.key)) : '',
    tip: `${R.byWeek ? 'Week of ' : ''}${fmtDay(b.key)}: ${money(b.revenue)} · ${b.count} voucher${b.count === 1 ? '' : 's'}` }));
  const hourLabel = h => `${String(h).padStart(2, '0')}:00`;
  const hourItems = R.hours.map(h => ({ value: h.count, tick: h.h % 3 === 0 ? hourLabel(h.h) : '', tip: `${hourLabel(h.h)}–${hourLabel((h.h + 1) % 24)}: ${h.count} customer${h.count === 1 ? '' : 's'} came online` }));
  const week = [1, 2, 3, 4, 5, 6, 0].map(i => R.weekdays[i]);
  const tile = (label, value, sub) => `<div class="tile"><span>${label}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const empty = !R.count && !R.connections;
  const lq = R.location ? '&amp;loc=' + encodeURIComponent(R.location) : '';
  return layout('Reports', `
<div class="rg-head">
  <div><h1>Sales reports${R.location ? ` · ${esc(R.location)}` : ''}</h1><p class="muted rg-sub">${esc(R.period.label)}: ${fmtDay(R.buckets[0] ? R.buckets[0].key : '')} to ${fmtDay(new Date(R.period.to - 1).toISOString().slice(0, 10))}</p></div>
  <div class="rg-tools">
    <nav class="rg-periods" aria-label="Period">${R.period.options.map(o => `<a href="/admin/reports?p=${o.id}${lq}"${o.id === R.period.key ? ' aria-current="page"' : ''}>${esc(o.label)}</a>`).join('')}</nav>
    ${R.locations.length > 1 ? `<nav class="rg-periods rg-locs" aria-label="Location"><a href="/admin/reports?p=${R.period.key}"${R.location ? '' : ' aria-current="page"'}>All locations</a>${R.locations.map(n => `<a href="/admin/reports?p=${R.period.key}&amp;loc=${encodeURIComponent(n)}"${R.location === n ? ' aria-current="page"' : ''}>📍 ${esc(n)}</a>`).join('')}</nav>` : ''}
    <a class="btn primary" href="/admin/reports.xlsx?p=${R.period.key}${lq}" download>Download Excel</a>
  </div>
</div>
<div class="tiles">
  ${tile('Total sales', money(R.revenue), `${R.count} voucher${R.count === 1 ? '' : 's'} sold`)}
  ${tile('Average per day', money(Math.round(R.perDay)))}
  ${tile(R.byWeek ? 'Best week' : 'Best day', R.best ? money(R.best.revenue) : '—', R.best ? (R.byWeek ? 'Week of ' : '') + fmtDay(R.best.key) : 'No sales yet')}
  ${tile('Top plan', R.topPlan ? esc(R.topPlan.name) : '—', R.topPlan ? `${R.topPlan.count} sold · ${money(R.topPlan.revenue)}` : '')}
  ${tile('Busiest hour', R.busiestHour ? hourLabel(R.busiestHour.h) : '—', R.busiestHour ? `to ${hourLabel((R.busiestHour.h + 1) % 24)} · ${R.busiestHour.count} customers came online` : '')}
</div>
${empty ? `<section class="card rg-empty"><p><b>No sales in this period yet.</b> Sales show here as soon as vouchers are sold or used. Try a longer period above.</p></section>` : ''}
<section class="card rg-card">
  <h2>Sales by ${R.byWeek ? 'week' : 'day'}</h2>
  ${columns(timeItems, { title: `Sales by ${R.byWeek ? 'week' : 'day'}`, h: 250 })}
  ${tableView([R.byWeek ? 'Week starting' : 'Date', 'Vouchers sold', 'Sales'], R.buckets.map(b => [fmtDay(b.key), b.count, money(b.revenue)]))}
</section>
<div class="rg-grid2">
  <section class="card rg-card">
    <h2>Sales by plan</h2>
    ${R.byPlan.length ? hbars(R.byPlan.map(p => ({ label: p.name, value: p.revenue, valueText: money(p.revenue), tip: `${p.name}: ${p.count} sold · ${money(p.revenue)} (${R.revenue ? Math.round(p.revenue / R.revenue * 100) : 0}% of sales)` })), { title: 'Sales by plan' }) : '<p class="muted small">No sales yet.</p>'}
    ${R.byPlan.length ? tableView(['Plan', 'Vouchers sold', 'Sales', 'Share'], R.byPlan.map(p => [p.name, p.count, money(p.revenue), (R.revenue ? Math.round(p.revenue / R.revenue * 100) : 0) + '%'])) : ''}
  </section>
  <section class="card rg-card">
    <h2>Who sold</h2>
    ${R.bySeller.length ? hbars(R.bySeller.map(s => ({ label: s.name, value: s.revenue, valueText: money(s.revenue), tip: `${s.name}: ${s.count} sold · ${money(s.revenue)}` })), { title: 'Sales by seller' }) : '<p class="muted small">No sales yet.</p>'}
    ${R.bySeller.length ? tableView(['Sold by', 'Vouchers sold', 'Sales'], R.bySeller.map(s => [s.name, s.count, money(s.revenue)])) : ''}
  </section>
</div>
${!R.location && R.locations.length ? `<section class="card rg-card">
  <h2>Sales by location</h2>
  <p class="muted small rg-note">Where customers first used their vouchers. Vouchers work at every location.${R.locations.length > 1 ? ' Pick a location at the top to see its own report.' : ''}</p>
  ${R.byLocation.some(l => l.count) ? hbars(R.byLocation.filter(l => l.count || l.real).map(l => ({ label: (l.real ? '📍 ' : '') + l.name, value: l.revenue, valueText: money(l.revenue), tip: `${l.name}: ${l.count} sold · ${money(l.revenue)}` })), { title: 'Sales by location' }) : '<p class="muted small">No sales yet.</p>'}
  ${tableView(['Location', 'Vouchers sold', 'Sales', 'Share'], R.byLocation.map(l => [l.name, l.count, money(l.revenue), (R.revenue ? Math.round(l.revenue / R.revenue * 100) : 0) + '%']))}
</section>` : ''}
<div class="rg-grid2">
  <section class="card rg-card">
    <h2>Busy hours</h2>
    <p class="muted small rg-note">When customers come online (first use of a voucher).</p>
    ${columns(hourItems, { title: 'Customers coming online by hour of the day', h: 230, W: 520, whole: true })}
    ${tableView(['Hour', 'Customers came online'], R.hours.map(h => [`${hourLabel(h.h)}–${hourLabel((h.h + 1) % 24)}`, h.count]))}
  </section>
  <section class="card rg-card">
    <h2>Busy days</h2>
    <p class="muted small rg-note">Customers coming online, by day of the week.</p>
    ${columns(week.map(w => ({ value: w.count, tick: w.name.slice(0, 3), tip: `${w.name}: ${w.count} customer${w.count === 1 ? '' : 's'} came online · ${money(w.revenue)} sales` })), { title: 'Customers coming online by day of the week', h: 230, W: 520, whole: true })}
    ${tableView(['Day', 'Customers came online', 'Sales'], week.map(w => [w.name, w.count, money(w.revenue)]))}
  </section>
</div>
<p class="small muted">Times are Liberia time (GMT). A printed voucher counts as sold when a customer first uses it; Quick sell, reseller and mobile money sales count when they're made.</p>
<div class="rg-tip" id="rg-tip" role="status" hidden></div>
<script>(function(){ var tip = document.getElementById('rg-tip');
  function show(e){ var g = e.target.closest('.rg-bar'); if (!g) { tip.hidden = true; return; } tip.textContent = g.getAttribute('data-tip'); tip.hidden = false;
    var x = (e.touches ? e.touches[0].clientX : e.clientX), y = (e.touches ? e.touches[0].clientY : e.clientY);
    var w = tip.offsetWidth; tip.style.left = Math.min(Math.max(8, x - w / 2), innerWidth - w - 8) + 'px'; tip.style.top = (y - tip.offsetHeight - 14) + 'px';
    document.querySelectorAll('.rg-bar.on').forEach(function(b){ if (b !== g) b.classList.remove('on'); }); g.classList.add('on'); }
  document.addEventListener('mousemove', show); document.addEventListener('touchstart', show, { passive: true });
  document.addEventListener('mouseleave', function(){ tip.hidden = true; }); })();</script>`, { admin: true, flash });
}
module.exports = { reportsPage };
