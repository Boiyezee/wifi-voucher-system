// HTML templates (server-rendered, no framework)
// Branding (name, currency, contact, colours, images) lives in brand.js and can change at runtime
// from the admin Branding page; these module variables always hold the current values.
const brand = require('./brand');
const tenant = require('./tenant');

const CSS_BASE_V = require('node:crypto').createHash('md5').update(require('node:fs').readFileSync(require('node:path').join(__dirname,'public','style.css'))).digest('hex').slice(0,8);
// The mascot's poses (public/mascots/*.webp, from the knees up). Pages pick one at random from a list that suits them.
const MASCOTS = {
  logo: { src: '/static/mascot.webp', w: 560, h: 1035, alt: 'The Blue Hub mascot, laughing, in a blue sweater with the Blue Hub logo' },
  'ok-hand': { w: 631, h: 900, alt: 'The Blue Hub mascot smiling and making an OK sign' },
  standing: { w: 419, h: 900, alt: 'The Blue Hub mascot laughing in a blue sweater' },
  laptop: { w: 552, h: 900, alt: 'The Blue Hub mascot smiling with a laptop' },
  'suit-laptop': { w: 657, h: 900, alt: 'The Blue Hub mascot in a navy suit with a laptop and backpack' },
  'thumbs-up': { w: 525, h: 900, alt: 'The Blue Hub mascot giving two thumbs up' },
  'open-arms': { w: 743, h: 900, alt: 'The Blue Hub mascot cheering with open arms' },
  'student-laptop': { w: 644, h: 900, alt: 'The Blue Hub mascot with a backpack and laptop' },
};
const MASCOT_POOLS = {
  hero: ['logo', 'ok-hand', 'standing', 'laptop', 'thumbs-up', 'open-arms', 'student-laptop', 'suit-laptop'],
  contact: ['ok-hand', 'thumbs-up', 'laptop', 'standing'],
  legal: ['suit-laptop'],
  welcome: ['open-arms', 'thumbs-up', 'ok-hand'],
  signup: ['laptop', 'student-laptop', 'suit-laptop'],
};
function mascotImg(pool = 'hero', cls = 'lp-mascot', extra = '') {
  const ids = MASCOT_POOLS[pool] || [pool]; const id = ids[Math.floor(Math.random() * ids.length)] || 'logo';
  const m = MASCOTS[id] || MASCOTS.logo, src = m.src || `/static/mascots/${id}.webp`;
  return `<img class="${cls}" src="${src}?v=${MASCOT_V}" width="${m.w}" height="${m.h}" alt="${m.alt}" data-pose="${id}"${extra}>`;
}
// Version tag for the mascot pictures, from their contents, so browsers fetch a new picture when it changes
const MASCOT_V = (() => { try { const c = require('node:crypto'), f = require('node:fs'), d = require('node:path').join(__dirname, 'public'); return c.createHash('sha1').update(f.readFileSync(d + '/mascot.webp')).update(f.readFileSync(d + '/mascot-face.jpg')).update(f.readdirSync(d + '/mascots').sort().map(n => f.statSync(d + '/mascots/' + n).size).join()).digest('hex').slice(0, 8); } catch { return '1'; } })();
const cssV = () => CSS_BASE_V + brand.get().version;
const isCashier = () => (tenant.ctx().user || {}).role === 'cashier';
// Phone link for a local Liberian number (0555589512 -> tel:+231555589512)
const telHref = n => { const d = String(n || '').replace(/[^\d+]/g, ''); return 'tel:' + (d.startsWith('+') ? d : d.startsWith('0') ? '+231' + d.slice(1) : d); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => `${brand.get().currency} ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
// "5 Mbps down · 1 Mbps up · 2 GB" (empty when the plan has no limits)
const fmtMbps = k => { const m = k / 1000; return (m >= 10 || Number.isInteger(m) ? Math.round(m) : m.toFixed(1)) + ' Mbps'; };
const fmtData = mb => mb >= 1024 ? (mb % 1024 === 0 ? mb / 1024 : (mb / 1024).toFixed(1)) + ' GB' : mb + ' MB';
const fmtLimits = p => [p.down_kbps && fmtMbps(p.down_kbps) + ' down', p.up_kbps && fmtMbps(p.up_kbps) + ' up', p.data_limit_mb && fmtData(p.data_limit_mb)].filter(Boolean).join(' · ');
function limitFields(p) {
  const gb = p.data_limit_mb && p.data_limit_mb % 1024 === 0;
  return `<div class="limit-row">
    <label>Download speed<span class="unit-input"><input type="number" name="down_mbps" min="0.1" max="10000" step="0.1" value="${p.down_kbps ? p.down_kbps / 1000 : ''}" placeholder="No limit"><span>Mbps</span></span></label>
    <label>Upload speed<span class="unit-input"><input type="number" name="up_mbps" min="0.1" max="10000" step="0.1" value="${p.up_kbps ? p.up_kbps / 1000 : ''}" placeholder="No limit"><span>Mbps</span></span></label>
  </div>
  <label>Data limit<span class="row"><input type="number" name="data_amount" min="1" step="any" value="${p.data_limit_mb ? (gb ? p.data_limit_mb / 1024 : p.data_limit_mb) : ''}" placeholder="No limit">
    <select name="data_unit"><option value="GB"${gb || !p.data_limit_mb ? ' selected' : ''}>GB</option><option value="MB"${p.data_limit_mb && !gb ? ' selected' : ''}>MB</option></select></span></label>`;
}
const fmtDuration = m => m % 43200 === 0 ? `${m / 43200} month${m > 43200 ? 's' : ''}`
  : m % 10080 === 0 ? `${m / 10080} week${m > 10080 ? 's' : ''}`
  : m % 1440 === 0 ? `${m / 1440} day${m > 1440 ? 's' : ''}`
  : m % 60 === 0 ? `${m / 60} hour${m > 60 ? 's' : ''}` : `${m} min`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// '2026-11-20' -> 'Nov 20' (or 'Nov 20, 2026' with full=true)
const dayLabel = (iso, full = false) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}${full ? `, ${iso.slice(0, 4)}` : ''}`;
const fmtDate = iso => iso ? new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const fmtRemaining = s => { const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };

// Customer-side announcements: banner strips + flash popup, refreshed every 30s.
// Messages are inserted with textContent only (never as HTML).
const ANN_SCRIPT = `<script>
(function(){
  var bar = document.getElementById('bh-ann'); if (!bar || !window.fetch) return;
  function seen(){ try { return JSON.parse(localStorage.getItem('bh_ann_seen') || '[]'); } catch (e) { return []; } }
  function mark(id){ try { var s = seen(); if (s.indexOf(id) < 0) { s.push(id); localStorage.setItem('bh_ann_seen', JSON.stringify(s.slice(-60))); } } catch (e) {} }
  var dismissedNow = {};   // also works when storage is blocked (private mode / captive browser)
  function isSeen(id){ return dismissedNow[id] || seen().indexOf(id) >= 0; }
  function el(tag, cls, text){ var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function render(list){
    var live = {}; list.forEach(function(a){ live[a.id] = 1; });
    // banners
    Array.prototype.forEach.call(bar.querySelectorAll('.ann-banner'), function(b){ if (!live[b.getAttribute('data-id')]) b.parentNode.removeChild(b); });
    list.forEach(function(a){
      if (a.level !== 'banner' || isSeen(a.id) || bar.querySelector('[data-id="' + a.id + '"]')) return;
      var b = el('div', 'ann-banner'); b.setAttribute('data-id', a.id); b.setAttribute('role', 'status');
      b.appendChild(el('span', 'ann-ico', '📢'));
      b.appendChild(el('p', 'ann-text', a.message));
      var x = el('button', 'ann-x'); x.type = 'button'; x.setAttribute('aria-label', 'Dismiss announcement');
      x.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      x.addEventListener('click', function(){ dismissedNow[a.id] = 1; mark(a.id); b.parentNode.removeChild(b); bar.hidden = !bar.children.length; });
      b.appendChild(x); bar.appendChild(b);
    });
    bar.hidden = !bar.children.length;
    // flash popup: newest unseen one
    var open = document.getElementById('bh-flash');
    if (open && !live[open.getAttribute('data-id')]) { open.parentNode.removeChild(open); open = null; }
    if (open) return;
    for (var i = 0; i < list.length; i++) { if (list[i].level === 'flash' && !isSeen(list[i].id)) { showFlash(list[i]); break; } }
  }
  function showFlash(a){
    var w = el('div', 'ann-flash'); w.id = 'bh-flash'; w.setAttribute('data-id', a.id);
    var p = el('div', 'ann-flash-panel'); p.setAttribute('role', 'alertdialog'); p.setAttribute('aria-modal', 'true'); p.setAttribute('aria-labelledby', 'bh-flash-t');
    p.appendChild(el('div', 'ann-flash-ico', '📢'));
    var h = el('h2', null, 'Announcement'); h.id = 'bh-flash-t'; p.appendChild(h);
    p.appendChild(el('p', 'ann-flash-text', a.message));
    var ok = el('button', 'v-btn', 'OK'); ok.type = 'button';
    ok.addEventListener('click', function(){ dismissedNow[a.id] = 1; mark(a.id); w.parentNode.removeChild(w); poll(); });
    p.appendChild(ok); w.appendChild(el('div', 'ann-flash-bg')); w.appendChild(p); document.body.appendChild(w); ok.focus();
  }
  function poll(){ if (document.hidden) return;
    fetch('/announcements.json', { cache: 'no-store' }).then(function(r){ return r.ok ? r.json() : []; }).then(render).catch(function(){}); }
  poll(); setInterval(poll, 30000);
  document.addEventListener('visibilitychange', function(){ if (!document.hidden) poll(); });
})();
</script>`;

// Client admins see a reminder 7 days before their plan ends
// The public demo site (/demo/): a strip on every page, and a one-click way in instead of a password
const isDemoSite = () => tenant.ctx().slug === 'demo';
function demoBar(admin) {
  if (!isDemoSite()) return '';
  return `<div class="demo-bar" role="note"><span><b>Demo site</b> · Look around freely. Changes aren't saved.</span>
  <span class="demo-bar-links">${admin ? '<a href="/" target="_blank" rel="noopener">Customer page ↗</a>' : '<a href="/admin/try">Admin area</a>'}<a class="demo-bar-cta" href="/business#start">Create your own site</a></span></div>`;
}
function demoBlocked() {
  return layout('This is a demo', `<div class="auth-card su-card"><h1>This is a demo</h1>
  <p>On a real site, this is where customers type their voucher code or pay by mobile money and get online. In the demo, nothing is saved, so this step is switched off.</p>
  <a class="auth-btn" href="/business#start">Create your own site</a>
  <p class="auth-foot"><a href="/">Back to the demo</a> · <a href="/admin/try">See the admin area</a></p></div>`, { bodyClass: 'auth su' });
}
function expiredNotice() {
  if (isDemoSite()) return `<div class="auth-notice"><b>Demo site.</b> No password needed. <a href="/admin/try">Open the demo admin area →</a></div>`;
  const t = tenant.ctx(); if (t.main || !t.slug) return '';
  try { const pf = require('./platform'), c = pf.get(t.slug); if (!c || pf.effectiveStatus(c) !== 'expired') return '';
    return `<div class="auth-notice" role="status"><b>Subscription ended</b> on ${new Date(c.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. Sign in to renew. Your vouchers and settings are kept.</div>`; } catch { return ''; }
}
function renewBanner() {
  const t = tenant.ctx(); if (t.main || !t.slug || isCashier()) return '';
  try {
    const pf = require('./platform'), c = pf.get(t.slug); if (!c || !c.expires_at || c.status !== 'active') return '';
    const left = Math.ceil((Date.parse(c.expires_at) - Date.now()) / 86400e3); if (left > 7) return '';
    const when = new Date(c.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    if (pf.pendingRenewal(c.id)) return `<div class="renew-banner is-wait" role="status"><span>✓ Your renewal payment was sent. We'll confirm it soon.</span></div>`;
    return `<div class="renew-banner" role="alert"><span>⏰ ${left <= 0 ? `Your plan ended on <b>${when}</b>. Your WiFi page is off until you renew.` : `Your plan ends on <b>${when}</b> (${left === 1 ? 'tomorrow' : left + ' days left'}). Renew now so your WiFi page keeps working.`}</span><a class="btn primary" href="/admin/account#renew">Renew now</a></div>`;
  } catch { return ''; }
}
// Link previews (WhatsApp, Facebook, X…): title, text and picture shown when a page's link is shared
function shareTags(title, share, admin) {
  const t = tenant.ctx(); if (admin || !t.origin || /^(\/[a-z0-9-]+)?\/(admin|owner|agent)(\/|$)/.test(t.path || '')) return '';
  const b = brand.get(), o = t.origin;
  const s = share || { title: /wi-?fi/i.test(b.name) ? b.name : `${b.name} WiFi`, description: `Get online at ${b.name}. Enter your voucher code, or buy one${t.main ? ' with mobile money' : ''}.`, image: (t.base || '') + brand.url('icon-512.png') };
  const img = /^https?:/.test(s.image) ? s.image : o + s.image;
  const url = o + (t.path || '/');
  return `<meta name="description" content="${esc(s.description)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(b.name)}">
<meta property="og:title" content="${esc(s.title)}"><meta property="og:description" content="${esc(s.description)}">
<meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(img)}">${s.wide ? '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">' : ''}
<meta name="twitter:card" content="${s.wide ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${esc(s.title)}"><meta name="twitter:description" content="${esc(s.description)}"><meta name="twitter:image" content="${esc(img)}">`;
}
const SHARE_IMG = () => { try { return '/static/og-image.jpg?v=' + require('node:fs').statSync(require('node:path').join(__dirname, 'public/og-image.jpg')).mtimeMs.toFixed(0); } catch { return '/static/og-image.jpg'; } };
// Every admin page, in menu order
function adminLinks() {
  return isCashier() ? [['/admin', 'Dashboard'], ['/admin/sell', 'Sell'], ['/admin/vouchers', 'Vouchers'], ['/admin/payments', 'Payments'], ['/admin/batches', 'Batches']]
    : [['/admin', 'Dashboard'], ['/admin/sell', 'Sell'], ['/admin/vouchers', 'Vouchers'], ['/admin/payments', 'Payments'], ['/admin/reports', 'Reports'], ['/admin/announcements', 'Announce'], ['/admin/batches', 'Batches'], ['/admin/plans', 'Plans'], ['/admin/team', 'Team'], ['/admin/router', 'Router'], ['/admin/branding', 'Branding'], ...(tenant.ctx().main ? [] : [['/admin/account', 'Account']])];
}
const TAB_ICONS = {
  Dashboard: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  Sell: '<path d="M4 7h16l-1.5 12h-13z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>',
  Payments: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10 18h4"/><path d="M9.5 9.5l2 2 3.5-4"/>',
  Vouchers: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  More: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
};
const MORE_GROUPS = [['Selling', ['Reports', 'Batches', 'Announce']], ['Settings', ['Plans', 'Team', 'Router', 'Branding', 'Account']]];
// Phones: a bottom tab bar with the four everyday pages, and "More" for the rest
function tabBar(title) {
  const links = adminLinks(), main = ['Dashboard', 'Sell', 'Payments', 'Vouchers'];
  const tabs = links.filter(([, l]) => main.includes(l)), rest = links.filter(([, l]) => !main.includes(l));
  const icon = l => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${TAB_ICONS[l]}</svg>`;
  const n = views.pendingCount(), inMore = rest.some(([, l]) => l === title);
  const groups = MORE_GROUPS.map(([g, ls]) => [g, rest.filter(([, l]) => ls.includes(l))]).filter(([, ls]) => ls.length);
  return `<nav class="tabbar" aria-label="Main">
  ${tabs.map(([h, l]) => `<a href="${h}"${l === title ? ' aria-current="page"' : ''}>${icon(l)}<span>${l === 'Dashboard' ? 'Home' : l}</span>${l === 'Payments' && n ? `<i class="tab-dot" aria-label="${n} waiting">${n}</i>` : ''}</a>`).join('')}
  <button type="button" class="tab-more${inMore ? ' is-current' : ''}" aria-expanded="false" aria-controls="more-sheet">${icon('More')}<span>More</span></button>
</nav>
<div class="more-sheet" id="more-sheet" hidden>
  <div class="more-panel" role="dialog" aria-label="More pages">
    ${groups.map(([g, ls]) => `<p class="more-h">${g}</p><div class="more-grid">${ls.map(([h, l]) => `<a href="${h}"${l === title ? ' aria-current="page"' : ''}>${l === 'Announce' ? 'Announcements' : l}</a>`).join('')}</div>`).join('')}
    <form method="post" action="/admin/logout"><button class="btn more-logout">Log out</button></form>
  </div>
</div>
<script>(function(){ var b = document.querySelector('.tab-more'), s = document.getElementById('more-sheet'); if (!b || !s) return;
  function set(open){ s.hidden = !open; b.setAttribute('aria-expanded', open); document.body.classList.toggle('sheet-open', open); }
  b.addEventListener('click', function(){ set(s.hidden); });
  s.addEventListener('click', function(e){ if (e.target === s) set(false); });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') set(false); }); })();</script>`;
}
function layout(title, body, { admin = false, flash, bodyClass, topbar, docTitle, share } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(docTitle || brand.get().name)}</title>
${shareTags(title, share, admin)}
<link rel="icon" href="${brand.url('logo.png')}">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="${brand.get().primary}">
<link rel="apple-touch-icon" href="${brand.url('apple-touch-icon.png')}">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<meta name="format-detection" content="telephone=no">
<meta name="apple-mobile-web-app-title" content="${esc(brand.get().name)}">
<link rel="stylesheet" href="/static/style.css?v=${cssV()}"></head>
<body class="${bodyClass || (admin ? 'admin' : 'portal')}">
${!admin && bodyClass !== 'auth' && bodyClass !== 'lp' ? '<div id="bh-ann" class="ann-bar" hidden></div>' : ''}
${admin ? (topbar || `<header class="topbar"><a class="logo" href="/admin"><img src="${brand.url('logo.png')}" alt="" width="34" height="34">${esc(brand.get().name)} <span>${isCashier() ? esc(tenant.ctx().user.name) + ' · Cashier' : 'Admin'}</span></a>
<nav>${adminLinks().map(([href, label]) => { const n = label === 'Payments' ? views.pendingCount() : 0; return `<a href="${href}"${label === title ? ' aria-current="page"' : ''}>${label}${n ? `<span class="nav-count" aria-label="${n} waiting">${n}</span>` : ''}</a>`; }).join('')}</nav>
<form class="logout" method="post" action="/admin/logout"><button class="logout-btn" type="submit"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>Log out</button></form></header>${tabBar(title)}`) : ''}
<main class="${admin ? 'wrap' : 'center'}">
${demoBar(admin)}
${admin && !topbar && (tenant.ctx().user || {}).actor === 'owner' ? `<div class="owner-banner" role="note"><span>👑 You're in <b>${esc(brand.get().name)}</b> as the platform owner.</span><span><a href="/owner/sites">All sites</a> · <a href="/owner">Control Panel</a></span></div>` : ''}
${admin && !topbar ? renewBanner() : ''}
${flash ? `<div class="flash ${esc(flash.type)}">${esc(flash.msg)}</div>` : ''}
${body}
</main>
<footer class="site-foot">© ${new Date().getFullYear()} Supreme World Corporation. All rights reserved. <span class="foot-legal"><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></span>${!admin && tenant.ctx().main && !/\b(lp|su)\b/.test(bodyClass || '') ? ' <a href="/business">Run a hotspot? Get your own voucher site</a>' : ''}</footer>
<div class="busy" hidden><div class="busy-ring"></div></div>
${!admin && bodyClass !== 'auth' && bodyClass !== 'lp' ? ANN_SCRIPT : ''}
<script>
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(function(){});
(function(){ var cur = document.querySelector('.topbar nav a[aria-current="page"]'); if (cur && cur.parentNode.scrollWidth > cur.parentNode.clientWidth) cur.parentNode.scrollLeft = cur.offsetLeft - 12; })();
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
  SHARE_IMG, fmtLimits, MASCOT_V, mascotImg, telHref, demoBlocked,
  isCashier,
  // 'admin' / 'owner' / 'cashier:joe' / 'agent:sam' -> readable
  actorLabel(a) { if (!a) return 'Admin'; if (a === 'admin') return 'Admin'; if (a === 'owner') return 'Platform owner'; if (a === 'router') return 'Router'; const [k, u] = String(a).split(':'); return (k === 'cashier' ? 'Cashier ' : k === 'agent' ? 'Agent ' : '') + (u || a); },
  esc, money, fmtDuration, fmtDate, fmtRemaining, layout, badge, brand,
  get BRAND() { return brand.get().name; }, get CURRENCY() { return brand.get().currency; }, get CONTACT_LOCAL() { return brand.get().contact_local; },
  get CONTACT_INTL() { return brand.get().contact_intl; }, get THEME() { return brand.get(); }, tenant,
  pendingCount: () => 0,          // replaced by server.js with the live count of payments waiting for review

  portal({ error, plans, params, publicUrl, payMethods = [] }) {
    const hidden = ['mac', 'ip', 'dst', 'link-login', 'link-login-only', 'link-orig']
      .filter(k => params[k]).map(k => `<input type="hidden" name="${k}" value="${esc(params[k])}">`).join('');
    return layout('Connect', `
<div class="v-layout">
<div class="v-col v-col-main">
${tenant.ctx().main ? `<div class="v-hello"><img src="/static/mascot-face.jpg?v=${MASCOT_V}" alt="" width="64" height="64"><p><b>Hi, welcome to ${esc(brand.get().name)} WiFi!</b> Type your voucher code to get online${payMethods.length ? ', or buy one with mobile money' : ''}.</p></div>` : ''}
<div class="v-card">
  <img class="v-logo" src="${brand.url('logo.png')}" alt="${esc(brand.get().name)} logo">
  <h1 class="v-title">SIGN IN</h1>
  <p class="v-sub">Enter your ${esc(brand.get().name)} voucher code</p>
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
  <a class="v-last-order" href="#" hidden>View my last purchase</a>
</div>
<script>try{var t=localStorage.getItem('bh_last_order');if(t){var a=document.querySelector('.v-last-order');a.href='/order/'+encodeURIComponent(t);a.hidden=false;}}catch(e){}</script>` : ''}
</div>
<div class="v-col v-col-side">
${plans.length ? `<div class="v-prices"><h3>Prices</h3><ul>${plans.map(p =>
  `<li><span>${esc(p.name)}${fmtLimits(p) ? `<small>${esc(fmtLimits(p).replace(' down', '').replace(/ · [\d.]+ Mbps up/, ''))}</small>` : ''}</span><b>${money(p.price)}</b></li>`).join('')}</ul>
  <p>${payMethods.length ? 'Pay with mobile money, or buy' : 'Buy'} a voucher from our attendant.</p></div>` : ''}
<div class="v-contact">
  <p>Need a voucher or help? Contact us on <b>${esc(brand.get().contact_local)}</b></p>
  <div class="v-contact-btns">
    <a class="v-wa" href="https://wa.me/${esc(brand.get().contact_intl)}?text=${encodeURIComponent('Hello ' + brand.get().name + ', I would like to buy a WiFi voucher.')}" target="_blank" rel="noopener">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.6.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.6-.3z"/></svg>
      WhatsApp
    </a>
    <a class="v-call" href="${telHref(brand.get().contact_local)}">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>
      Call
    </a>
  </div>
</div>
${publicUrl ? views.appBox(publicUrl) : ''}
</div>
</div>`, { bodyClass: 'voucher portal-page' });
  },

  appBox(publicUrl) {
    return `<div class="v-app">
  <div class="v-qr">
    <img src="/qr.svg?v=${brand.get().version}" width="150" height="150" alt="QR code that opens ${esc(publicUrl)}">
    <p>Scan to open this page on another phone</p>
    <a href="/qr.svg?download=1" download="${esc(brand.get().name.toLowerCase().replace(/\s+/g, '-'))}-qr.svg">Download QR code</a>
  </div>
  <div class="v-install" hidden>
    <button type="button" class="v-btn v-install-btn">INSTALL APP</button>
  </div>
</div>
<div class="ios-sheet" id="ios-sheet" hidden>
  <div class="ios-backdrop" data-close></div>
  <div class="ios-panel" role="dialog" aria-modal="true" aria-labelledby="ios-title">
    <button type="button" class="ios-close" data-close aria-label="Close"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    <img src="${brand.url('logo.png')}" alt="" class="ios-logo">
    <h2 id="ios-title">Install ${esc(brand.get().name)}</h2>
    <div class="ios-mode ios-mode-steps">
      <p class="ios-lead">Add ${esc(brand.get().name)} to your home screen in 3 taps:</p>
      <ol class="ios-steps">
        <li><span class="ios-ico"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#0a84ff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg></span>
          <span>Tap the <b>Share</b> button <span class="ios-where"></span></span></li>
        <li><span class="ios-ico"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#1c1c1e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg></span>
          <span>Scroll down and tap <b>Add to Home Screen</b></span></li>
        <li><span class="ios-ico ios-ico-add">Add</span>
          <span>Tap <b>Add</b>. ${esc(brand.get().name)} appears on your home screen like an app.</span></li>
      </ol>
    </div>
    <div class="ios-mode ios-mode-inapp" hidden>
      <p class="ios-lead">This page is open inside another app, which can't install it. Open it in <b>Safari</b> first:</p>
      <ol class="ios-steps">
        <li><span class="ios-ico">•••</span><span>Tap the menu (<b>•••</b> or the compass) and choose <b>Open in Safari</b> or <b>Open in browser</b></span></li>
        <li><span class="ios-ico"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#1c1c1e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg></span><span>Or copy the link and paste it into Safari</span></li>
      </ol>
      <button type="button" class="v-btn ios-copy">COPY LINK</button>
    </div>
  </div>
  <div class="ios-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="${brand.get().accent}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v15M6 13l6 6 6-6"/></svg></div>
</div>
<script>
(function(){
  var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return;
  var ua = navigator.userAgent;
  var box = document.querySelector('.v-install'), btn = box.querySelector('button'), deferred;
  // iPhone/iPod, and iPads (which report themselves as a Mac but have a touch screen)
  var ios = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var ipad = ios && !/iphone|ipod/i.test(ua);
  // Browsers inside other apps can't add to the home screen
  var inApp = /FBAN|FBAV|FB_IAB|Instagram|Line[/]|Snapchat|Twitter|LinkedInApp|TikTok|musical_ly|GSA[/]/.test(ua);
  var chrome = /CriOS/.test(ua), firefox = /FxiOS/.test(ua);
  window.addEventListener('beforeinstallprompt', function(e){ e.preventDefault(); deferred = e; box.hidden = false; });
  window.addEventListener('appinstalled', function(){ box.hidden = true; });
  if (ios) box.hidden = false;

  var sheet = document.getElementById('ios-sheet'), lastFocus;
  function openSheet(){
    var steps = sheet.querySelector('.ios-mode-steps'), inapp = sheet.querySelector('.ios-mode-inapp');
    steps.hidden = inApp; inapp.hidden = !inApp;
    // Where the Share button is depends on the browser and device
    var bottom = !inApp && !ipad && !chrome && !firefox;           // Safari on iPhone: toolbar at the bottom
    sheet.querySelector('.ios-where').textContent =
      firefox ? '(open the menu \u2630 at the bottom first)' :
      chrome ? 'at the top right, next to the address bar' :
      ipad ? 'at the top right of Safari' : 'in the toolbar at the bottom of Safari';
    sheet.classList.toggle('arrow-bottom', bottom);
    sheet.classList.toggle('arrow-top', !inApp && (ipad || chrome));
    lastFocus = document.activeElement; sheet.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    sheet.querySelector('.ios-close').focus();
  }
  function closeSheet(){ sheet.hidden = true; document.documentElement.style.overflow = ''; if (lastFocus) lastFocus.focus(); }
  sheet.addEventListener('click', function(e){ if (e.target.closest('[data-close]')) closeSheet(); });
  sheet.addEventListener('keydown', function(e){ if (e.key === 'Escape') closeSheet(); });
  sheet.querySelector('.ios-copy').addEventListener('click', function(){
    var b = this, url = location.origin + '${tenant.base()}/';
    function done(){ b.textContent = 'LINK COPIED'; setTimeout(function(){ b.textContent = 'COPY LINK'; }, 2500); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, fallback); else fallback();
    function fallback(){ var t = document.createElement('textarea'); t.value = url; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select(); t.setSelectionRange(0, url.length); try { document.execCommand('copy'); done(); } catch (e) {} document.body.removeChild(t); }
  });

  btn.addEventListener('click', function(){
    if (deferred) { deferred.prompt(); deferred.userChoice.finally(function(){ deferred = null; box.hidden = true; }); }
    else if (ios) openSheet();
  });
})();
</script>`;
  },

  offline() {
    return layout('Offline', `<div class="v-card"><img class="v-logo" src="${brand.url('logo.png')}" alt="">
<h1 class="v-title">NO CONNECTION</h1><p class="v-sub">Connect to the ${esc(brand.get().name)} WiFi network, then try again.</p>
<button class="v-btn" onclick="location.reload()">RETRY</button></div>`, { bodyClass: 'voucher' });
  },

  connected({ voucher, firstUse, dst, routerLogin }) {
    return layout('Connected', `
<div class="v-card">
  <img class="v-logo" src="${brand.url('logo.png')}" alt="${esc(brand.get().name)} logo">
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
  <img class="v-logo" src="${brand.url('logo.png')}" alt="${esc(brand.get().name)} logo">
  <h1 class="v-title">CHECK TIME</h1>
  ${error ? `<div class="v-error">${esc(error)}</div>` : ''}
  ${voucher ? `<div class="v-status">
    <span class="v-pill ${voucher.status}">${label[voucher.status]}</span>
    <p class="v-sub"><b>${esc(voucher.plan_name)}</b></p>
    ${voucher.status === 'active' ? `<div class="v-timer">${fmtRemaining(voucher.remaining_seconds)}</div><p class="v-sub">left · expires ${fmtDate(voucher.expires_at)}</p>` : ''}
    ${voucher.data_limit_mb && voucher.status !== 'expired' ? `<p class="v-sub">Data: <b>${fmtData(Math.max(0, voucher.data_limit_mb - (voucher.data_used_mb || 0)))}</b> left of ${fmtData(voucher.data_limit_mb)}</p>` : ''}
    ${fmtLimits(voucher) ? `<p class="v-small">${esc(fmtLimits(voucher))}</p>` : ''}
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
  <p class="auth-sub">Welcome to ${esc(brand.get().name)} Admin</p>
  ${expiredNotice()}
  ${error ? `<div class="auth-error">${esc(error)}</div>` : ''}
  <form method="post" action="/admin/login">
    <label for="username">Username <span class="auth-opt">(cashiers only)</span></label>
    <input id="username" name="username" placeholder="Leave empty if you're the admin" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30">
    <label for="password">Password</label>
    <input id="password" type="password" name="password" placeholder="••••••••••••••" required autocomplete="current-password">
    <button class="auth-btn">Sign In</button>
  </form>
  ${tenant.ctx().main ? '' : '<p class="auth-forgot"><a href="/admin/forgot">Forgot password?</a></p>'}
  <p class="auth-note">Staff access only. Resellers sign in at <a href="/agent">the agent page</a>.</p>
</div>`, { bodyClass: 'auth' });
  },

  forgot({ sent, error }) {
    return layout('Forgot password', `
<div class="auth-card">
  <h1>Forgot password</h1>
  ${sent ? `<div class="forgot-sent"><p><b>Thanks, we got your request.</b></p><p>If the number matches your account, we'll contact you on that number with a new password, usually within a few hours.</p></div>
    <p class="auth-note"><a href="/admin/login">← Back to sign in</a></p>`
  : `<p class="auth-sub">For the site's admin. Enter the phone number you signed up with, and we'll send you a new password.</p>
  ${error ? `<div class="auth-error">${esc(error)}</div>` : ''}
  <form method="post" action="/admin/forgot">
    <label for="phone">Phone number on the account</label>
    <input id="phone" name="phone" inputmode="tel" autocomplete="tel" placeholder="0881234567" required maxlength="16">
    <button class="auth-btn">Ask for a new password</button>
  </form>
  <p class="auth-note">Cashiers: ask your admin to reset your password from the Team page.<br><a href="/admin/login">← Back to sign in</a></p>`}
</div>`, { bodyClass: 'auth' });
  },

  // Big one-tap buttons, one per plan
  sellButtons(plans) {
    if (!plans.length) return `<p class="muted">No plans to sell yet.${isCashier() ? ' Ask the admin to add one.' : ' <a href="/admin/plans">Add a plan</a>.'}</p>`;
    return `<div class="qs-grid">${plans.map(p => `<form method="post" action="/admin/sell"><input type="hidden" name="plan_id" value="${p.id}">
  <button class="qs-btn"><b>${esc(p.name)}</b><span>${money(p.price)}</span></button></form>`).join('')}</div>`;
  },
  setupCard(steps) {
    if (!steps) return '';
    const done = steps.filter(x => x.done).length; if (done === steps.length) return '';
    const next = steps.find(x => !x.done);
    return `<section class="card setup-card">
  <div class="setup-head"><div><h2>Get your hotspot ready</h2><p class="muted">${done} of ${steps.length} done. Each step ticks itself when you finish it.</p></div>
    <form method="post" action="/admin/setup/hide"><button class="link">Hide</button></form></div>
  <div class="setup-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${steps.length}" aria-valuenow="${done}"><i style="width:${(done / steps.length * 100).toFixed(0)}%"></i></div>
  <ol class="setup-steps">${steps.map(x => `<li class="${x.done ? 'done' : x === next ? 'next' : ''}">
    <span class="setup-tick" aria-hidden="true">${x.done ? '✓' : ''}</span>
    <div><b>${esc(x.title)}</b>${x.done ? '<span class="sr-only"> (done)</span>' : `<small>${esc(x.text)}</small>`}</div>
    ${x.done ? '' : `<a class="btn${x === next ? ' primary' : ''}" href="${x.href}">${x === next ? 'Start' : 'Open'}</a>`}</li>`).join('')}</ol>
</section>`;
  },

  quickSell({ plans, recent, flash }) {
    return layout('Sell', `
<h1>Quick sell</h1>
<p class="muted qs-lead">Tap what the customer is buying. The voucher is made, counted as sold, and ready to print or read out.</p>
<section class="card">${views.sellButtons(plans)}</section>
${recent.length ? `<section class="card table-card"><h2 class="qs-recent">Sold here recently</h2><table>
<thead><tr><th>Plan</th><th>Sold by</th><th>When</th><th></th></tr></thead>
<tbody>${recent.map(b => `<tr><td>${esc(b.plan_name)}</td><td class="small">${esc(views.actorLabel(b.created_by))}</td><td class="small">${fmtDate(b.created_at)}</td>
<td class="actions"><a href="/admin/sell/${b.id}">Show code</a></td></tr>`).join('')}</tbody></table></section>` : ''}
<p class="small muted">Need a sheet of codes for later? <a href="/admin/batches">Print a batch</a>.</p>`, { admin: true, flash });
  },

  soldTicket({ v, portalUrl }) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(v.code)} · ${esc(v.plan_name)}</title>
<link rel="stylesheet" href="/static/style.css?v=${cssV()}"></head><body class="print sold-page">
<div class="sold-wrap">
  <p class="no-print sold-ok">✓ Sold · ${esc(v.plan_name)} · ${money(v.sale_price ?? v.price)}</p>
  <div class="ticket sold-ticket">
    <div class="t-brand">${esc(brand.get().name)}</div>
    <div class="t-plan">${esc(v.plan_name)} · ${money(v.sale_price ?? v.price)}</div>
    <div class="t-code">${esc(v.code)}</div>
    <div class="t-help">Connect to WiFi, open ${esc(portalUrl)} and enter the code. Valid ${fmtDuration(v.duration_minutes)} from first use · 1 device.</div>
  </div>
  <div class="no-print sold-actions">
    <button class="btn primary" onclick="print()">Print</button>
    <a class="btn" href="/admin/sell">Sell another</a>
  </div>
  <p class="no-print small muted">No printer? Read the code out or show this screen to the customer.</p>
</div></body></html>`;
  },

  dashboard({ stats, plans, flash, mine, setup }) {
    if (isCashier()) return layout('Dashboard', `
<h1>Hello, ${esc(tenant.ctx().user.name.split(' ')[0])}</h1>
<section class="card qs-card"><h2>Quick sell</h2>${views.sellButtons(plans)}</section>
<div class="tiles">
  <div class="tile"><span>Vouchers you made today</span><b>${mine || 0}</b></div>
  <div class="tile"><span>Payments to check</span><b>${views.pendingCount()}</b></div>
  <div class="tile"><span>Active now</span><b>${stats.active}</b></div>
  <div class="tile"><span>Unused stock</span><b>${stats.unused}</b></div>
</div>
<section class="card" style="max-width:560px"><h2>Print a batch</h2>${views.generateForm(plans)}</section>`, { admin: true, flash });
    const max = Math.max(1, ...stats.days.map(d => d.revenue));
    return layout('Dashboard', `
<h1>Dashboard</h1>
${views.setupCard(setup)}
<section class="card qs-card"><h2>Quick sell</h2>${views.sellButtons(plans)}</section>
<div class="tiles">
  <div class="tile"><span>Revenue today</span><b>${money(stats.revenueToday)}</b><small>${stats.soldToday} voucher${stats.soldToday === 1 ? "" : "s"}</small></div>
  <div class="tile"><span>Total revenue</span><b>${money(stats.revenue)}</b></div>
  <div class="tile"><span>Active now</span><b>${stats.active}</b></div>
  <div class="tile"><span>Unused stock</span><b>${stats.unused}</b></div>
  <div class="tile"><span>Expired</span><b>${stats.expired}</b></div>
</div>
<div class="grid2">
  <section class="card">
    <h2>Revenue, last 14 days</h2>
    <div class="bars">${stats.days.map(d => `<div class="bar" title="${dayLabel(d.day, true)}: ${money(d.revenue)}"><i style="height:${(d.revenue / max * 100).toFixed(1)}%"></i><span><small>${dayLabel(d.day).split(' ')[0]}</small>${dayLabel(d.day).split(' ')[1]}</span></div>`).join('')}</div>
    <p class="small rg-more"><a href="/admin/reports">See full reports and download Excel →</a></p>
  </section>
  <section class="card">
    <h2>Print a batch</h2>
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
  ${isCashier() ? '' : `<a class="btn" href="/admin/export.csv?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v))}">Export CSV</a>`}
</form>
<div class="card table-card"><table>
<thead><tr><th>Code</th><th>Plan</th><th>Status</th><th>Device</th><th>First used</th><th>Expires / left</th><th></th></tr></thead>
<tbody>${rows.map(v => `<tr>
  <td><code>${esc(v.code)}</code></td><td>${esc(v.plan_name)}</td><td>${badge(v.status)}</td>
  <td class="small">${esc(v.device_mac || v.device_ip || '—')}</td>
  <td class="small">${fmtDate(v.first_used_at)}</td>
  <td class="small">${v.status === 'active' ? fmtRemaining(v.remaining_seconds) + ' left' : fmtDate(v.expires_at)}</td>
  <td class="actions">
    ${isCashier() ? '' : v.revoked ? `<form method="post" action="/admin/vouchers/${v.id}/restore"><button class="link">Restore</button></form>`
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
<thead><tr><th>#</th><th>Plan</th><th>Qty</th><th>Used</th><th>Made by</th><th>Note</th><th>Created</th><th></th></tr></thead>
<tbody>${batches.map(b => `<tr><td>${b.id}</td><td>${esc(b.plan_name)}</td><td>${b.quantity}</td><td>${b.used}</td>
<td class="small">${esc(b.agent_name ? 'Agent: ' + b.agent_name : views.actorLabel(b.created_by))}</td><td class="small">${esc(b.note || '')}</td><td class="small">${fmtDate(b.created_at)}</td>
<td class="actions"><a href="/admin/batches/${b.id}/print" target="_blank">Print</a> <a href="/admin/vouchers?batch=${b.id}">View</a></td></tr>`).join('') || '<tr><td colspan="8" class="muted">No batches yet.</td></tr>'}</tbody>
</table></div>
<section class="card"><h2>New batch</h2>${views.generateForm(plans)}</section>
</div>`, { admin: true, flash });
  },

  plans({ plans, flash }) {
    return layout('Plans', `
<h1>Plans</h1>
<div class="grid2">
<div class="card table-card"><table>
<thead><tr><th>Name</th><th>Duration</th><th>Price</th><th>Speed &amp; data</th><th>Status</th><th></th></tr></thead>
<tbody>${plans.map(p => `<tr><td>${esc(p.name)}</td><td>${fmtDuration(p.duration_minutes)}</td><td>${money(p.price)}</td>
<td class="small">${fmtLimits(p) || '<span class="muted">No limits</span>'}
  <details class="plan-limits"><summary>Edit price &amp; limits</summary>
  <form method="post" action="/admin/plans/${p.id}/limits" class="stack"><label>Price (${esc(brand.get().currency)})<input type="number" step="0.01" min="0" name="price" value="${p.price}" required></label>${limitFields(p)}<button class="btn primary">Save</button></form></details></td>
<td>${p.active ? badge('active') : badge('revoked').replace('revoked', 'hidden')}</td>
<td><form method="post" action="/admin/plans/${p.id}/toggle"><button class="link">${p.active ? 'Hide' : 'Show'}</button></form></td></tr>`).join('')}</tbody>
</table>
<p class="small muted plans-note">Speed and data limits are sent to MikroTik, UniFi and any router that signs customers in with RADIUS. For other routers, set the limits on the router itself.</p></div>
<div class="plans-side">
<section class="card usual-card"><h2>Add the usual plans</h2>
<p class="small muted">One click adds 1 Hour (${money(25)}), 1 Day (${money(100)}), 1 Week (${money(500)}) and 1 Month (${money(1500)}) with sensible speeds. Any length you already sell is skipped, and you can change every price afterwards.</p>
<form method="post" action="/admin/plans/usual"><button class="btn primary">Add the usual plans</button></form></section>
<section class="card"><h2>Add your own plan</h2>
<form method="post" action="/admin/plans" class="stack">
  <label>Name<input name="name" placeholder="e.g. 3 Hours" required></label>
  <label>Duration<span class="row"><input type="number" name="duration" min="1" value="3" required>
    <select name="unit"><option value="60">hours</option><option value="1">minutes</option><option value="1440">days</option><option value="10080">weeks</option><option value="43200">months (30d)</option></select></span></label>
  <label>Price (${brand.get().currency})<input type="number" step="0.01" min="0" name="price" required></label>
  ${limitFields({})}
  <button class="btn primary">Add plan</button>
</form></section></div></div>`, { admin: true, flash });
  },

  print({ batch, rows, portalUrl, back = '/admin/batches' }) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Batch #${batch.id} vouchers</title>
<link rel="stylesheet" href="/static/style.css?v=${cssV()}"></head><body class="print">
<div class="no-print printbar"><a class="btn" href="${back}">← Back</a><b>Batch #${batch.id}</b> · ${rows.length} × ${esc(batch.plan_name)} <button class="btn primary" onclick="print()">Print</button></div>
<div class="sheet">${rows.map(v => `<div class="ticket">
  <div class="t-brand">${esc(brand.get().name)}</div>
  <div class="t-plan">${esc(v.plan_name)} · ${money(v.price)}</div>
  <div class="t-code">${esc(v.code)}</div>
  <div class="t-help">Connect to WiFi, open ${esc(portalUrl)} and enter the code. Valid ${fmtDuration(v.duration_minutes)} from first use · 1 device.</div>
</div>`).join('')}</div></body></html>`;
  },
};

module.exports = views;
