// HTML templates (server-rendered, no framework)
const BRAND = process.env.BRAND_NAME || 'Blue Hub';
const CURRENCY = process.env.CURRENCY || 'LRD';
// Contact number: local format for display, international digits (no +) for links
const CONTACT_LOCAL = process.env.CONTACT_PHONE || '0880220132';
const CONTACT_INTL = process.env.CONTACT_PHONE_INTL || '231880220132';

const CSS_V = require('node:crypto').createHash('md5').update(require('node:fs').readFileSync(require('node:path').join(__dirname,'public','style.css'))).digest('hex').slice(0,8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => `${CURRENCY} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const fmtDuration = m => m % 43200 === 0 ? `${m / 43200} month${m > 43200 ? 's' : ''}`
  : m % 10080 === 0 ? `${m / 10080} week${m > 10080 ? 's' : ''}`
  : m % 1440 === 0 ? `${m / 1440} day${m > 1440 ? 's' : ''}`
  : m % 60 === 0 ? `${m / 60} hour${m > 60 ? 's' : ''}` : `${m} min`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// '2026-11-20' -> 'Nov 20' (or 'Nov 20, 2026' with full=true)
const dayLabel = (iso, full = false) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}${full ? `, ${iso.slice(0, 4)}` : ''}`;
const fmtDate = iso => iso ? new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const fmtRemaining = s => { const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };

function layout(title, body, { admin = false, flash, bodyClass } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(BRAND)}</title>
<link rel="icon" href="/static/logo.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#020560">
<link rel="apple-touch-icon" href="/static/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<meta name="format-detection" content="telephone=no">
<meta name="apple-mobile-web-app-title" content="${esc(BRAND)}">
<link rel="stylesheet" href="/static/style.css?v=${CSS_V}"></head>
<body class="${bodyClass || (admin ? 'admin' : 'portal')}">
${admin ? `<header class="topbar"><a class="logo" href="/admin"><img src="/static/logo.png" alt="" width="34" height="34">${esc(BRAND)} <span>Admin</span></a>
<nav>${[['/admin', 'Dashboard'], ['/admin/vouchers', 'Vouchers'], ['/admin/payments', 'Payments'], ['/admin/batches', 'Batches'], ['/admin/plans', 'Plans']].map(([href, label]) => { const n = label === 'Payments' ? views.pendingCount() : 0; return `<a href="${href}"${label === title ? ' aria-current="page"' : ''}>${label}${n ? `<span class="nav-count" aria-label="${n} waiting">${n}</span>` : ''}</a>`; }).join('')}</nav>
<form class="logout" method="post" action="/admin/logout"><button class="logout-btn" type="submit"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>Log out</button></form></header>` : ''}
<main class="${admin ? 'wrap' : 'center'}">
${flash ? `<div class="flash ${esc(flash.type)}">${esc(flash.msg)}</div>` : ''}
${body}
</main>
<div class="busy" hidden><div class="busy-ring"></div></div>
<script>
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(function(){});
// Label each table cell with its column name, so tables can become stacked cards on phones
document.querySelectorAll('.table-card table').forEach(function(t){
  var heads = Array.prototype.map.call(t.querySelectorAll('thead th'), function(th){ return th.textContent.trim(); });
  t.querySelectorAll('tbody tr').forEach(function(tr){ Array.prototype.forEach.call(tr.children, function(td, i){ if (heads[i]) td.setAttribute('data-label', heads[i]); if (/^[\u2014\-]?$/.test(td.textContent.trim()) && !td.querySelector('form,a,button')) td.classList.add('is-empty'); }); });
});
(function(){
  var busy = document.querySelector('.busy'), t;
  function show(){ clearTimeout(t); t = setTimeout(function(){ busy.hidden = false; }, 250); }
  document.addEventListener('submit', function(e){ if (!e.defaultPrevented && e.target.target !== '_blank') show(); });
  document.addEventListener('click', function(e){
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || a.target || a.hasAttribute('download') || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    var u = new URL(a.href, location.href);
    if (u.origin !== location.origin || /\.(csv|rsc|svg)$/.test(u.pathname)) return;
    if (u.pathname === location.pathname && u.search === location.search) return;   // same page / #anchor
    show();
  });
  window.addEventListener('pageshow', function(){ clearTimeout(t); busy.hidden = true; });
})();
</script>
</body></html>`;
}

const badge = s => `<span class="badge ${s}">${s}</span>`;

const views = {
  esc, money, fmtDuration, fmtDate, fmtRemaining, BRAND, CURRENCY, CONTACT_LOCAL, CONTACT_INTL, layout, badge,
  pendingCount: () => 0,          // replaced by server.js with the live count of payments waiting for review

  portal({ error, plans, params, publicUrl, payMethods = [] }) {
    const hidden = ['mac', 'ip', 'dst', 'link-login', 'link-login-only', 'link-orig']
      .filter(k => params[k]).map(k => `<input type="hidden" name="${k}" value="${esc(params[k])}">`).join('');
    return layout('Connect', `
<div class="v-card">
  <img class="v-logo" src="/static/logo.png" alt="${esc(BRAND)} logo">
  <h1 class="v-title">SIGN IN</h1>
  <p class="v-sub">Enter your ${esc(BRAND)} voucher code</p>
  ${error ? `<div class="v-error">${esc(error)}</div>` : ''}
  <form method="post" action="/redeem" autocomplete="off">
    ${hidden}
    <input class="v-input v-code" name="code" placeholder="voucher code" maxlength="9" required autofocus aria-label="Voucher code"
      autocapitalize="characters" spellcheck="false"
      value="${esc(params.code || '')}" oninput="let v=this.value.toUpperCase().replace(/[^A-Z0-9]/g,'');this.value=v.length>4?v.slice(0,4)+'-'+v.slice(4,8):v">
    <a class="v-link" href="/status">Check my remaining time</a>
    <button class="v-btn">ENTER</button>
  </form>
</div>
${payMethods.length ? `<div class="v-buy">
  <a class="v-buy-btn" href="/buy">
    <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M9 7h6M12 17h.01"/></svg>
    BUY WITH MOBILE MONEY
  </a>
  <p>${payMethods.map(m => m === 'mtn' ? 'MTN MoMo' : 'Orange Money').join(' · ')}</p>
  <a class="v-last-order" href="#" hidden>View my last purchase</a>
</div>
<script>try{var t=localStorage.getItem('bh_last_order');if(t){var a=document.querySelector('.v-last-order');a.href='/order/'+encodeURIComponent(t);a.hidden=false;}}catch(e){}</script>` : ''}
${plans.length ? `<div class="v-prices"><h3>Prices</h3><ul>${plans.map(p =>
  `<li><span>${esc(p.name)}</span><b>${money(p.price)}</b></li>`).join('')}</ul>
  <p>${payMethods.length ? 'Pay with mobile money above, or buy' : 'Buy'} a voucher from our attendant.</p></div>` : ''}
<div class="v-contact">
  <p>Need a voucher or help? Contact us on <b>${esc(CONTACT_LOCAL)}</b></p>
  <div class="v-contact-btns">
    <a class="v-wa" href="https://wa.me/${esc(CONTACT_INTL)}?text=${encodeURIComponent('Hello Blue Hub, I would like to buy a WiFi voucher.')}" target="_blank" rel="noopener">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.6.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.6-.3z"/></svg>
      WhatsApp
    </a>
    <a class="v-call" href="tel:+${esc(CONTACT_INTL)}">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>
      Call
    </a>
  </div>
</div>
${publicUrl ? views.appBox(publicUrl) : ''}`, { bodyClass: 'voucher' });
  },

  appBox(publicUrl) {
    return `<div class="v-app">
  <div class="v-qr">
    <img src="/qr.svg?v=logo1" width="150" height="150" alt="QR code that opens ${esc(publicUrl)}">
    <p>Scan to open this page on another phone</p>
    <a href="/qr.svg?download=1" download="${esc(BRAND.toLowerCase().replace(/\s+/g, '-'))}-qr.svg">Download QR code</a>
  </div>
  <div class="v-install" hidden>
    <button type="button" class="v-btn v-install-btn">INSTALL APP</button>
    <p class="v-install-help" hidden>On iPhone: tap <b>Share</b> <span aria-hidden="true">⎋</span>, then <b>Add to Home Screen</b>.</p>
  </div>
</div>
<script>
(function(){
  var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return;
  var box = document.querySelector('.v-install'), btn = box.querySelector('button'), help = box.querySelector('.v-install-help'), deferred;
  // iPhone/iPod, and iPads (which report themselves as a Mac but have a touch screen)
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  window.addEventListener('beforeinstallprompt', function(e){ e.preventDefault(); deferred = e; box.hidden = false; });
  window.addEventListener('appinstalled', function(){ box.hidden = true; });
  if (ios) box.hidden = false;
  btn.addEventListener('click', function(){
    if (deferred) { deferred.prompt(); deferred.userChoice.finally(function(){ deferred = null; box.hidden = true; }); }
    else help.hidden = false;
  });
})();
</script>`;
  },

  offline() {
    return layout('Offline', `<div class="v-card"><img class="v-logo" src="/static/logo.png" alt="">
<h1 class="v-title">NO CONNECTION</h1><p class="v-sub">Connect to the ${esc(BRAND)} WiFi network, then try again.</p>
<button class="v-btn" onclick="location.reload()">RETRY</button></div>`, { bodyClass: 'voucher' });
  },

  connected({ voucher, firstUse, dst, routerLogin }) {
    return layout('Connected', `
<div class="v-card">
  <img class="v-logo" src="/static/logo.png" alt="${esc(BRAND)} logo">
  <h1 class="v-title">YOU'RE ONLINE</h1>
  <p class="v-sub">${firstUse ? 'Your voucher is now active on this device.' : 'Welcome back.'}</p>
  <div class="v-timer" data-remaining="${voucher.remaining_seconds}">${fmtRemaining(voucher.remaining_seconds)}</div>
  <p class="v-sub">left on <b>${esc(voucher.plan_name)}</b> · expires ${fmtDate(voucher.expires_at)}</p>
  <p class="v-small">Code <code>${esc(voucher.code)}</code> · keep it to reconnect</p>
  ${routerLogin ? routerLogin.replace('class="btn primary"', 'class="v-btn"') : ''}
  ${dst && !routerLogin ? `<a class="v-btn" href="${esc(dst)}">CONTINUE</a>` : ''}
</div>
<script>
const t=document.querySelector('.v-timer');let s=+t.dataset.remaining;
setInterval(()=>{s=Math.max(0,s-1);const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60),x=s%60;
t.textContent=(d?d+'d ':'')+String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(x).padStart(2,'0');},1000);
</script>`, { bodyClass: 'voucher' });
  },

  status({ voucher, error, code }) {
    const label = { unused: 'NOT USED YET', active: 'ACTIVE', expired: 'EXPIRED', revoked: 'DISABLED' };
    return layout('Check time', `
<div class="v-card">
  <img class="v-logo" src="/static/logo.png" alt="${esc(BRAND)} logo">
  <h1 class="v-title">CHECK TIME</h1>
  ${error ? `<div class="v-error">${esc(error)}</div>` : ''}
  ${voucher ? `<div class="v-status">
    <span class="v-pill ${voucher.status}">${label[voucher.status]}</span>
    <p class="v-sub"><b>${esc(voucher.plan_name)}</b></p>
    ${voucher.status === 'active' ? `<div class="v-timer">${fmtRemaining(voucher.remaining_seconds)}</div><p class="v-sub">left · expires ${fmtDate(voucher.expires_at)}</p>` : ''}
    ${voucher.status === 'unused' ? `<p class="v-sub">The clock starts when you first connect.</p>` : ''}
    ${voucher.status === 'expired' ? `<p class="v-sub">Expired ${fmtDate(voucher.expires_at)}</p>` : ''}
  </div>` : ''}
  <form method="get" action="/status">
    <input class="v-input v-code" name="code" placeholder="voucher code" value="${esc(code || '')}" required aria-label="Voucher code" autocapitalize="characters" spellcheck="false">
    <a class="v-link" href="/">Back to sign in</a>
    <button class="v-btn">CHECK</button>
  </form>
</div>`, { bodyClass: 'voucher' });
  },

  login({ error }) {
    return layout('Admin sign in', `
<div class="auth-card">
  <h1>Sign In</h1>
  <p class="auth-sub">Welcome to ${esc(BRAND)} Admin</p>
  ${error ? `<div class="auth-error">${esc(error)}</div>` : ''}
  <form method="post" action="/admin/login">
    <label for="password">Password</label>
    <input id="password" type="password" name="password" placeholder="••••••••••••••" required autofocus autocomplete="current-password">
    <button class="auth-btn">Sign In</button>
  </form>
  <p class="auth-note">Admin access only.</p>
</div>`, { bodyClass: 'auth' });
  },

  dashboard({ stats, plans, flash }) {
    const max = Math.max(1, ...stats.days.map(d => d.revenue));
    return layout('Dashboard', `
<h1>Dashboard</h1>
<div class="tiles">
  <div class="tile"><span>Revenue today</span><b>${money(stats.revenueToday)}</b><small>${stats.soldToday} vouchers</small></div>
  <div class="tile"><span>Total revenue</span><b>${money(stats.revenue)}</b></div>
  <div class="tile"><span>Active now</span><b>${stats.active}</b></div>
  <div class="tile"><span>Unused stock</span><b>${stats.unused}</b></div>
  <div class="tile"><span>Expired</span><b>${stats.expired}</b></div>
</div>
<div class="grid2">
  <section class="card">
    <h2>Revenue, last 14 days</h2>
    <div class="bars">${stats.days.map(d => `<div class="bar" title="${dayLabel(d.day, true)}: ${money(d.revenue)}"><i style="height:${(d.revenue / max * 100).toFixed(1)}%"></i><span><small>${dayLabel(d.day).split(' ')[0]}</small>${dayLabel(d.day).split(' ')[1]}</span></div>`).join('')}</div>
  </section>
  <section class="card">
    <h2>Generate vouchers</h2>
    ${views.generateForm(plans)}
  </section>
</div>`, { admin: true, flash });
  },

  generateForm(plans) {
    return `<form method="post" action="/admin/batches" class="stack">
  <label>Plan<select name="plan_id" required>${plans.map(p => `<option value="${p.id}">${esc(p.name)} — ${money(p.price)}</option>`).join('')}</select></label>
  <label>Quantity<input type="number" name="quantity" value="20" min="1" max="500" required></label>
  <label>Note (optional)<input name="note" placeholder="e.g. Shop counter, Dec"></label>
  <button class="btn primary">Generate &amp; print</button>
</form>`;
  },

  vouchers({ rows, filters, flash }) {
    return layout('Vouchers', `
<h1>Vouchers</h1>
<form class="filters" method="get">
  <input name="q" placeholder="Search code or MAC" value="${esc(filters.q || '')}">
  <select name="status"><option value="">All statuses</option>${['unused', 'active', 'expired', 'revoked'].map(s => `<option ${filters.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
  ${filters.batch ? `<input type="hidden" name="batch" value="${esc(filters.batch)}">` : ''}
  <button class="btn">Filter</button>
  <a class="btn" href="/admin/export.csv?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v))}">Export CSV</a>
</form>
<div class="card table-card"><table>
<thead><tr><th>Code</th><th>Plan</th><th>Status</th><th>Device</th><th>First used</th><th>Expires / left</th><th></th></tr></thead>
<tbody>${rows.map(v => `<tr>
  <td><code>${esc(v.code)}</code></td><td>${esc(v.plan_name)}</td><td>${badge(v.status)}</td>
  <td class="small">${esc(v.device_mac || v.device_ip || '—')}</td>
  <td class="small">${fmtDate(v.first_used_at)}</td>
  <td class="small">${v.status === 'active' ? fmtRemaining(v.remaining_seconds) + ' left' : fmtDate(v.expires_at)}</td>
  <td class="actions">
    ${v.revoked ? `<form method="post" action="/admin/vouchers/${v.id}/restore"><button class="link">Restore</button></form>`
      : `<form method="post" action="/admin/vouchers/${v.id}/revoke" onsubmit="return confirm('Disable ${esc(v.code)}?')"><button class="link danger">Disable</button></form>`}
    ${v.device_mac || v.device_ip ? `<form method="post" action="/admin/vouchers/${v.id}/reset"><button class="link" title="Let the customer move this voucher to a new device">Reset device</button></form>` : ''}
  </td></tr>`).join('') || '<tr><td colspan="7" class="muted">No vouchers match.</td></tr>'}</tbody>
</table></div>`, { admin: true, flash });
  },

  batches({ batches, plans, flash }) {
    return layout('Batches', `
<h1>Batches</h1>
<div class="grid2">
<div class="card table-card"><table>
<thead><tr><th>#</th><th>Plan</th><th>Qty</th><th>Used</th><th>Note</th><th>Created</th><th></th></tr></thead>
<tbody>${batches.map(b => `<tr><td>${b.id}</td><td>${esc(b.plan_name)}</td><td>${b.quantity}</td><td>${b.used}</td>
<td class="small">${esc(b.note || '')}</td><td class="small">${fmtDate(b.created_at)}</td>
<td class="actions"><a href="/admin/batches/${b.id}/print" target="_blank">Print</a> <a href="/admin/vouchers?batch=${b.id}">View</a></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No batches yet.</td></tr>'}</tbody>
</table></div>
<section class="card"><h2>New batch</h2>${views.generateForm(plans)}</section>
</div>`, { admin: true, flash });
  },

  plans({ plans, flash }) {
    return layout('Plans', `
<h1>Plans</h1>
<div class="grid2">
<div class="card table-card"><table>
<thead><tr><th>Name</th><th>Duration</th><th>Price</th><th>Data cap</th><th>Status</th><th></th></tr></thead>
<tbody>${plans.map(p => `<tr><td>${esc(p.name)}</td><td>${fmtDuration(p.duration_minutes)}</td><td>${money(p.price)}</td>
<td>${p.data_limit_mb ? p.data_limit_mb + ' MB' : 'Unlimited'}</td><td>${p.active ? badge('active') : badge('revoked').replace('revoked', 'hidden')}</td>
<td><form method="post" action="/admin/plans/${p.id}/toggle"><button class="link">${p.active ? 'Hide' : 'Show'}</button></form></td></tr>`).join('')}</tbody>
</table></div>
<section class="card"><h2>Add plan</h2>
<form method="post" action="/admin/plans" class="stack">
  <label>Name<input name="name" placeholder="e.g. 3 Hours" required></label>
  <label>Duration<span class="row"><input type="number" name="duration" min="1" value="3" required>
    <select name="unit"><option value="60">hours</option><option value="1">minutes</option><option value="1440">days</option><option value="10080">weeks</option><option value="43200">months (30d)</option></select></span></label>
  <label>Price (${CURRENCY})<input type="number" step="0.01" min="0" name="price" required></label>
  <label>Data cap MB (optional)<input type="number" min="1" name="data_limit_mb" placeholder="Unlimited"></label>
  <button class="btn primary">Add plan</button>
</form></section></div>`, { admin: true, flash });
  },

  print({ batch, rows, portalUrl }) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Batch #${batch.id} vouchers</title>
<link rel="stylesheet" href="/static/style.css?v=${CSS_V}"></head><body class="print">
<div class="no-print printbar"><b>Batch #${batch.id}</b> · ${rows.length} × ${esc(batch.plan_name)} <button class="btn primary" onclick="print()">Print</button></div>
<div class="sheet">${rows.map(v => `<div class="ticket">
  <div class="t-brand">${esc(BRAND)}</div>
  <div class="t-plan">${esc(v.plan_name)} · ${money(v.price)}</div>
  <div class="t-code">${esc(v.code)}</div>
  <div class="t-help">Connect to WiFi, open ${esc(portalUrl)} and enter the code. Valid ${fmtDuration(v.duration_minutes)} from first use · 1 device.</div>
</div>`).join('')}</div></body></html>`;
  },
};

module.exports = views;
