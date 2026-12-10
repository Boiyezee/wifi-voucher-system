// Control panel (owner) pages, the public client sign-up page, and client-site status pages.
const V = require('./views');
const { esc, layout, fmtDate } = V;
const tenant = require('./tenant');

const num = n => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
// money: whole amounts stay whole (LRD 3,000), anything with cents shows two places (USD 9.50)
const amt = n => { const x = Number(n || 0); return x.toLocaleString('en-US', Number.isInteger(x) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const cash = (cur, n) => `${esc(cur)} ${amt(n)}`;
// "LRD 4,500 · USD 16": every currency with money in it (or the first one if none)
const cashAll = map => { const e = Object.entries(map || {}); const some = e.filter(([, v]) => v); return (some.length ? some : e.slice(0, 1)).map(([c, v]) => cash(c, v)).join(' · ') || '—'; };
const P = () => require('./platform');
// "LRD 1,500 or USD 8"
const priceBoth = (settings, p) => cash(settings.currency, p.price) + (settings.currency !== 'USD' && Number(p.price_usd) > 0 ? ` or ${cash('USD', p.price_usd)}` : '');
const STATUS = { active: ['active', 'Active'], pending: ['unused', 'Pending'], expired: ['expired', 'Expired'],
  suspended: ['revoked', 'Suspended'], rejected: ['revoked', 'Rejected'] };
const statusBadge = s => { const [cls, label] = STATUS[s] || ['unused', s]; return `<span class="badge ${cls}">${label}</span>`; };
const day = iso => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const daysLeft = iso => iso ? Math.ceil((Date.parse(iso) - Date.now()) / 86400e3) : null;
const PERIODS = [[30, '1 month'], [90, '3 months'], [180, '6 months'], [365, '1 year']];
const waLink = (intl, text) => `https://wa.me/${esc(intl)}?text=${encodeURIComponent(text)}`;
const ICON_WA = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>';

function topbar(title, pending) {
  const items = [['/owner', 'Overview'], ['/owner/sites', 'Sites'], ['/owner/messages', 'Messages'], ['/owner/activity', 'Activity'], ['/owner/billing', 'Billing'], ['/owner/plans', 'Plans & settings'], ['/owner/backup', 'Backup'], ['/owner/security', 'Security']];
  let unread = 0, toConfirm = 0; try { const pf = require('./platform'); unread = pf.newMessageCount(); toConfirm = pf.pendingRenewalCount(); } catch {}
  return `<header class="topbar"><a class="logo" href="/owner"><img src="${V.brand.url('logo.png')}" alt="" width="34" height="34">${esc(V.BRAND)} <span>Control Panel</span></a>
<nav>${items.map(([h, l]) => `<a href="${h}"${l === title ? ' aria-current="page"' : ''}>${l}${l === 'Overview' && pending ? `<span class="nav-count" aria-label="${pending} awaiting approval">${pending}</span>` : ''}${l === 'Messages' && unread ? `<span class="nav-count" aria-label="${unread} new">${unread}</span>` : ''}${l === 'Billing' && toConfirm ? `<span class="nav-count" aria-label="${toConfirm} payments to confirm">${toConfirm}</span>` : ''}</a>`).join('')}<a href="/business" target="_blank" rel="noopener">Landing page ↗</a></nav>
<form class="logout" method="post" action="/owner/logout"><button class="logout-btn" type="submit"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>Log out</button></form></header>`;
}
const page = (title, body, { flash, pending } = {}) => layout(title, backupNag(title) + body, { admin: true, flash, topbar: topbar(title, pending), docTitle: 'Control Panel' });
// On the free plan the data can be wiped, so nag once a day until a backup is downloaded
function backupNag(title) {
  if (title === 'Backup' || title === 'Sign in') return '';
  try { if (!require('./platform').backupDue()) return ''; } catch { return ''; }
  return `<div class="backup-nag" role="note"><span><b>No backup today.</b> On the free hosting plan your data can be wiped when the server restarts. Download a backup to keep it safe.</span><a class="btn primary" href="/owner/backup/download">Download backup</a></div>`;
}

// Second step of signing in: the code from the authenticator app
function login2({ error }) {
  return layout('Sign in', `
<div class="auth-card">
  <h1>Enter your code</h1>
  <p class="auth-sub">Open your authenticator app and type the 6-digit code for Blue Hub Control Panel.</p>
  ${error ? `<div class="auth-error">${esc(error)}</div>` : ''}
  <form method="post" action="/owner/login/code">
    <label for="code">Code</label>
    <input id="code" name="code" required autofocus autocomplete="one-time-code" inputmode="numeric" maxlength="12" placeholder="123 456" class="code-input">
    <label class="su-agree"><input type="checkbox" name="remember" value="1"> <span>Remember this device for 30 days</span></label>
    <button class="auth-btn">Sign in</button>
  </form>
  <p class="auth-note">Lost your phone? Type one of your backup codes (like <code>k7mq-2xpd</code>) in the box instead.<br><a href="/owner/login">← Start again</a></p>
</div>`, { bodyClass: 'auth' });
}
function security({ sec, setup, codes, flash, pending, trusted, keySource }) {
  const left = (sec.backup || []).length;
  const codeForm = (action, label, btn, cls = 'btn primary') => `<form method="post" action="/owner/security/${action}" class="sec-form"><label>${label}<input name="code" required autocomplete="one-time-code" inputmode="numeric" maxlength="12" placeholder="123 456" class="code-input"></label><button class="${cls}">${btn}</button></form>`;
  let main;
  if (codes) main = `<section class="card sec-codes">
    <h2>Your backup codes</h2>
    <p>If you lose your phone, each of these codes lets you sign in <b>once</b>. Keep them somewhere safe, away from your phone: print them, or write them down. They are only shown now.</p>
    <ol class="code-list">${codes.map(c => `<li><code>${esc(c)}</code></li>`).join('')}</ol>
    <div class="row-btns"><button type="button" class="btn" id="cp-codes">Copy</button><button type="button" class="btn" onclick="print()">Print</button><a class="btn primary" href="/owner/security">I've saved them</a></div>
    <script>document.getElementById('cp-codes').addEventListener('click', function(e){ var t = ${JSON.stringify(codes.join('\n'))}; if (navigator.clipboard) navigator.clipboard.writeText('Blue Hub Control Panel backup codes\n' + t); e.target.textContent = 'Copied ✓'; });</script>
  </section>`;
  else if (sec.on) main = `<section class="card">
    <div class="sec-state on"><span class="sec-dot" aria-hidden="true"></span><div><b>2-step sign-in is on</b><small>Signing in needs your password and a code from your authenticator app.</small></div></div>
    ${sec.note ? `<p class="gw-warn">A backup code was used to sign in on ${fmtDate(sec.note)}. ${left} backup code${left === 1 ? '' : 's'} left${left <= 3 ? ', so make new ones below' : ''}. If it wasn't you, change your password on the server now.</p>` : `<p class="small muted">${left} backup code${left === 1 ? '' : 's'} left.</p>`}
    <div class="sec-grid">
      <div><h3>New backup codes</h3><p class="small muted">Makes 8 new codes. The old ones stop working.</p>${codeForm('backup', 'Code from your app', 'Make new backup codes')}</div>
      <div><h3>Turn off</h3><p class="small muted">Only your password will protect the Control Panel.</p>${codeForm('off', 'Code from your app or a backup code', 'Turn off 2-step sign-in', 'btn reject')}</div>
    </div>
    ${trusted ? `<form method="post" action="/owner/security/forget" class="row-btns"><button class="btn">Stop remembering this device</button></form>` : ''}
  </section>`;
  else if (setup) main = `<section class="card">
    <h2>Set up 2-step sign-in</h2>
    <ol class="wiz">
      <li><b>Get an authenticator app</b><p>Install <b>Google Authenticator</b> or <b>Microsoft Authenticator</b> on your phone (free, from the Play Store or App Store). If you already have one, use it.</p></li>
      <li><b>Scan this QR code with the app</b><p>In the app tap <b>+</b> (Add), then <b>Scan a QR code</b>.</p>
        <div class="sec-qr">${setup.qr}</div>
        <details><summary>Can't scan? Type this key instead</summary><p><code class="sec-key">${esc(setup.secret.match(/.{1,4}/g).join(' '))}</code></p><p class="small muted">Account: Blue Hub Control Panel · Type: time-based</p></details></li>
      <li><b>Type the 6-digit code the app shows</b>${codeForm('confirm', 'Code', 'Turn on 2-step sign-in')}</li>
    </ol>
    <form method="post" action="/owner/security/cancel" class="row-btns"><button class="btn">Cancel</button></form>
  </section>`;
  else main = `<section class="card">
    <div class="sec-state off"><span class="sec-dot" aria-hidden="true"></span><div><b>2-step sign-in is off</b><small>Right now only your password protects the Control Panel.</small></div></div>
    <p>With 2-step sign-in, signing in also needs a 6-digit code from an app on your phone. Even if someone learns your password, they can't get in without your phone. You can tick "Remember this device" so your own laptop only asks once a month.</p>
    <form method="post" action="/owner/security/start" class="row-btns"><button class="btn primary">Turn on 2-step sign-in</button></form>
  </section>`;
  return page('Security', `
<h1>Security</h1>
${main}
<details class="card router-adv sec-help"><summary>Locked out? (lost phone and backup codes)</summary>
  <p class="small">In Render, open the service's <b>Environment</b> settings and add <code>OWNER_2FA_RESET</code> = <code>1</code>. After it restarts, 2-step sign-in is off and you can sign in with your password. Then <b>remove that setting</b> and turn 2-step sign-in on again here.</p>
  ${keySource === 'password' ? `<p class="small">Note: the app's secret is locked with your owner password because <code>SESSION_SECRET</code> isn't set. If you change <code>OWNER_PASSWORD</code>, set up 2-step sign-in again.</p>` : ''}
</details>`, { flash, pending });
}

function login({ error }) {
  return layout('Sign in', `
<div class="auth-card">
  <h1>Control Panel</h1>
  <p class="auth-sub">Owner sign-in for ${esc(V.BRAND)}</p>
  ${error ? `<div class="auth-error">${esc(error)}</div>` : ''}
  <form method="post" action="/owner/login">
    <label for="username">Username</label>
    <input id="username" name="username" required autofocus autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="60">
    <label for="password">Password</label>
    <input id="password" type="password" name="password" placeholder="••••••••••••••" required autocomplete="current-password">
    <button class="auth-btn">Sign In</button>
  </form>
  <p class="auth-note">Owner access only.</p>
</div>`, { bodyClass: 'auth', docTitle: 'Control Panel' });
}


// Which filter groups a client belongs to
function groupOf(c) {
  const g = [c.effective === 'pending' ? 'pending' : c.effective === 'active' ? 'active' : 'off'];
  if (c.effective === 'active' && c.expires_at && Date.parse(c.expires_at) - Date.now() < 7 * 86400e3) g.push('soon');
  return g;
}
function clientRow(r, host) {
  const c = r.client; const left = c ? daysLeft(c.expires_at) : null;
  const initials = r.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const live = !c || (c.status !== 'pending' && c.status !== 'rejected');
  const stat = (label, value, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd>${value}</dd></div>`;
  return `<article class="client-row${c ? '' : ' own'}${c && c.status === 'pending' ? ' is-pending' : ''}"${c ? ` data-group="${groupOf(c).join(' ')}" data-search="${esc([c.business, c.slug, c.contact_name, c.phone, c.email].join(' ').toLowerCase())}"` : ''}>
  <div class="cr-main">
    <span class="cr-avatar" aria-hidden="true">${esc(initials)}</span>
    <div class="cr-id"><b>${esc(r.name)}</b>
      <small>${c ? `${esc(c.contact_name)} · ${esc(c.phone)}` : 'Your own site · all features'}</small>
      <a class="cr-url" href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(host + r.url)}">${c ? esc(r.url) : esc(host)}</a></div>
  </div>
  <dl class="cr-stats">
    ${stat('Plan', c ? esc(c.planName) : 'All features')}
    ${stat('Status', c ? statusBadge(c.effective) : statusBadge('active'))}
    ${stat('Paid until', c ? (c.expires_at ? `${day(c.expires_at)}${c.effective === 'active' && left <= 7 ? ` <span class="soon">${left}d left</span>` : ''}` : '—') : 'Always')}
    ${stat('Sales today', r.stats ? cash(r.currency, r.stats.revenueToday) : '—', 'num')}
    ${stat('Total sales', r.stats ? cash(r.currency, r.stats.revenue) : '—', 'num')}
  </dl>
  <div class="cr-actions">
    ${c ? `<a class="btn${c.status === 'pending' ? ' primary' : ''}" href="/owner/clients/${c.id}">${c.status === 'pending' ? 'Review' : 'Manage'}</a>` : ''}
    ${live ? `<a class="btn" href="${c ? `/${esc(c.slug)}/admin` : '/admin'}">Admin</a>` : ''}
  </div>
</article>`;
}

// rows: [{ client|null (null = your own site), name, url, currency, stats|null, pendingPayments }]
// New sign-ups, approved in one tap with their chosen plan
function signupsPanel(list, settings, plans) {
  if (!list.length) return '';
  const trial = Number(settings.trial_days), days = trial || 30;
  return `<section class="card signups-panel" id="signups">
  <h2>New sign-ups <span class="nav-count">${list.length}</span></h2>
  <p class="muted small">Approve puts their site live straight away on the plan they chose, ${trial ? `with ${trial} free days` : 'paid for 1 month'}. Open a sign-up to pick something different.</p>
  <div class="su-list">${list.map(c => `<article class="su-item">
    <div><b>${esc(c.business)}</b><small>${esc(c.contact_name)} · ${esc(c.phone)}${c.email ? ` · ${esc(c.email)}` : ''}</small><small>/${esc(c.slug)} · ${esc(planName(c.plan))} plan · signed up ${fmtDate(c.created_at)}</small></div>
    <div class="su-actions">
      <form method="post" action="/owner/clients/${c.id}/approve"><input type="hidden" name="plan" value="${esc(c.plan)}"><input type="hidden" name="days" value="${days}"><input type="hidden" name="back" value="/owner"><button class="btn approve">Approve</button></form>
      <a class="btn" href="/owner/clients/${c.id}">Details</a></div>
  </article>`).join('')}</div>
</section>`;
}
function resetsPanel(list) {
  if (!list.length) return '';
  return `<section class="card resets-panel" id="resets">
  <h2>Password help <span class="nav-count">${list.length}</span></h2>
  <p class="muted small">These clients used "Forgot password?" with the phone number on their account. Reset gives you a new password to send them.</p>
  <div class="su-list">${list.map(r => `<article class="su-item">
    <div><b>${esc(r.business)}</b><small>${esc(r.contact_name)} · ${esc(r.phone)} · asked ${fmtDate(r.at)}</small></div>
    <div class="su-actions">
      <form method="post" action="/owner/resets/${r.id}/reset"><button class="btn approve">Reset password</button></form>
      <form method="post" action="/owner/resets/${r.id}/dismiss"><button class="btn">Dismiss</button></form></div>
  </article>`).join('')}</div>
</section>`;
}
function resetDone({ c, temp, host, pending }) {
  const msg = `Hello ${c.contact_name.split(' ')[0]}, this is ${V.BRAND}. Your new password for ${c.business} is: ${temp}\nSign in at ${host}/${c.slug}/admin and change it under Account.`;
  return page('Overview', `
<p><a href="/owner">← Overview</a></p>
<section class="card reset-done">
  <h1>New password for ${esc(c.business)}</h1>
  <p>Their old password no longer works. Send them this one; it's only shown now.</p>
  <p class="reset-pw"><code>${esc(temp)}</code></p>
  <div class="row-btns">${c.phone ? `<a class="btn primary" href="${waLink(intlOf(c.phone), msg)}" target="_blank" rel="noopener">Send on WhatsApp</a>` : ''}<a class="btn" href="/owner">Done</a></div>
  <p class="small muted">They can change it themselves after signing in, under Account.</p>
</section>`, { pending });
}
function dashboard({ rows, income, settings, pending, expiringSoon, flash, host, renewals = [], due = [], resets = [], signups = [] }) {
  const totals = {};
  for (const r of rows) if (r.stats) { const t = totals[r.currency] ||= { today: 0, all: 0, n: 0 }; t.today += r.stats.revenueToday; t.all += r.stats.revenue; t.n += r.stats.soldToday; }
  const active = rows.filter(r => r.client && r.client.effective === 'active').length;
  const totalList = Object.entries(totals);
  return page('Overview', `
<h1>Overview</h1>
<div class="tiles tiles-5">
  <div class="tile"><span>Active client sites</span><b>${active}</b><small>${rows.length - 1} client${rows.length === 2 ? '' : 's'} in total</small></div>
  <div class="tile${pending ? ' tile-alert' : ''}"><span>Awaiting approval</span><b>${pending}</b></div>
  <div class="tile${expiringSoon ? ' tile-warn' : ''}"><span>Expiring in 7 days</span><b>${expiringSoon}</b></div>
  <div class="tile"><span>Your income this month</span><b>${cashAll(income.month)}</b><small>${cashAll(income.total)} all time</small></div>
  <div class="tile"><span>WiFi sales today, all sites</span><b>${totalList.length ? totalList.map(([c, t]) => cash(c, t.today)).join('<br>') : '—'}</b><small>${totalList.reduce((a, [, t]) => a + t.n, 0)} vouchers</small></div>
</div>
${(() => { try { return P().ownerSec().on ? '' : '<div class="sec-nudge"><span><b>Protect your Control Panel.</b> Turn on 2-step sign-in so your password alone isn\'t enough to get in.</span><a class="btn" href="/owner/security">Set it up</a></div>'; } catch { return ''; } })()}
${signupsPanel(signups, settings)}
${resetsPanel(resets)}
${renewalsPanel(renewals, settings, '/owner')}
${duePanel(due, settings, host)}
<section class="clients-panel">
  <div class="clients-toolbar">
    <h2>Clients</h2>
    <input type="search" class="clients-search" id="cl-search" placeholder="Search name, address or phone" aria-label="Search clients">
    <div class="clients-filters" role="group" aria-label="Filter by status">${[['all', 'All'], ['pending', 'Awaiting approval'], ['active', 'Active'], ['soon', 'Expiring soon'], ['off', 'Expired / suspended']]
      .map(([k, l], i) => { const n = k === 'all' ? rows.length - 1 : rows.filter(r => r.client && groupOf(r.client) .includes(k)).length;
        return `<button type="button" class="cl-chip${i ? '' : ' on'}" data-f="${k}" aria-pressed="${i ? 'false' : 'true'}">${l} <span>${n}</span></button>`; }).join('')}</div>
  </div>
  <div class="clients" id="cl-list">${rows.map(r => clientRow(r, host)).join('')}
    <p class="muted cl-empty" id="cl-empty" hidden>No clients match.</p>
  </div>
</section>
<script>
(function(){
  var q = document.getElementById('cl-search'), chips = document.querySelectorAll('.cl-chip'), rows = document.querySelectorAll('.client-row[data-group]'), empty = document.getElementById('cl-empty'), f = 'all';
  function apply(){ var t = q.value.trim().toLowerCase(), shown = 0;
    rows.forEach(function(r){ var ok = (f === 'all' || r.getAttribute('data-group').indexOf(f) >= 0) && (!t || r.getAttribute('data-search').indexOf(t) >= 0); r.hidden = !ok; if (ok) shown++; });
    empty.hidden = shown > 0 || !rows.length; }
  chips.forEach(function(c){ c.addEventListener('click', function(){ f = c.getAttribute('data-f'); chips.forEach(function(x){ x.classList.toggle('on', x === c); x.setAttribute('aria-pressed', x === c); }); apply(); }); });
  q.addEventListener('input', apply);
})();
</script>
${rows.length === 1 ? `<p class="muted">No clients yet. Share your landing page: <a href="/business" target="_blank" rel="noopener">${esc(host)}/business</a></p>` : ''}`, { flash, pending });
}

function client({ c, plans, settings, stats, currency, payments, flash, pending, host }) {
  const eff = c.effective; const url = `/${c.slug}/`;
  const planOpts = sel => plans.map(p => `<option value="${esc(p.id)}"${p.id === sel ? ' selected' : ''}>${esc(p.name)} — ${cash(settings.currency, p.price)}/month</option>`).join('');
  const periodOpts = (withTrial) => (withTrial && Number(settings.trial_days) ? `<option value="${Number(settings.trial_days)}">Free trial (${Number(settings.trial_days)} days)</option>` : '') + PERIODS.map(([d, l]) => `<option value="${d}">${l}</option>`).join('');
  const approveForm = `<form method="post" action="/owner/clients/${c.id}/approve" class="stack">
      <label>Plan<select name="plan">${planOpts(c.plan)}</select></label>
      <label>Paid for<select name="days">${periodOpts(true)}</select></label>
      <button class="btn approve">Approve &amp; go live</button></form>`;
  return page('Overview', `
<p><a href="/owner">← All clients</a></p>
<div class="owner-head"><h1>${esc(c.business)}</h1>${statusBadge(eff)}</div>
<p class="muted"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(host + url)}</a> · admin at <a href="${esc(url)}admin" target="_blank" rel="noopener">${esc(host + url)}admin</a></p>
<p class="small muted">${c.terms_at ? `Agreed to the Terms and Privacy Policy on ${fmtDate(c.terms_at)} (version of ${esc(c.terms_version || '')}).` : 'Signed up before the Terms and Privacy Policy were added.'}</p>
${stats ? `<div class="tiles">
  <div class="tile"><span>Sales today</span><b>${cash(currency, stats.revenueToday)}</b><small>${stats.soldToday} vouchers</small></div>
  <div class="tile"><span>Total sales</span><b>${cash(currency, stats.revenue)}</b></div>
  <div class="tile"><span>Active now</span><b>${stats.active}</b></div>
  <div class="tile"><span>Unused stock</span><b>${stats.unused}</b></div>
</div>` : ''}
<div class="grid2">
  <section class="card">
    <h2>${c.status === 'pending' ? 'Approve this client' : c.status === 'rejected' ? 'Rejected' : 'Billing'}</h2>
    ${c.status === 'pending' ? `${approveForm}
      <form method="post" action="/owner/clients/${c.id}/reject" onsubmit="return confirm('Reject ${esc(c.business)}?')"><button class="btn reject">Reject</button></form>`
    : c.status === 'rejected' ? `<p class="muted">This sign-up was rejected. You can still approve it.</p>${approveForm}`
    : `<p>Paid until <b>${day(c.expires_at)}</b>${eff === 'expired' ? ' <span class="soon">(expired)</span>' : c.expires_at ? ` <span class="muted">(${daysLeft(c.expires_at)} days left)</span>` : ''}</p>
      <form method="post" action="/owner/clients/${c.id}/payment" class="stack">
        <h3>Record a payment</h3>
        <div class="brand-row"><label>Amount<span class="amt-cur"><select name="currency" aria-label="Currency">${P().currencies().map(cu => `<option>${esc(cu)}</option>`).join('')}</select><input type="number" name="amount" min="0" step="0.01" value="${esc(String((plans.find(p => p.id === c.plan) || {}).price ?? ''))}" required></span></label>
        <label>Covers<select name="days">${periodOpts(false)}</select></label></div>
        <label>Note (optional)<input name="note" maxlength="200" placeholder="e.g. MoMo txn 12345"></label>
        <button class="btn primary">Save payment &amp; extend</button>
      </form>
      <form method="post" action="/owner/clients/${c.id}/expiry" class="stack inline-form">
        <label>Or set paid-until date<input type="date" name="date" value="${c.expires_at ? esc(c.expires_at.slice(0, 10)) : ''}" required></label><button class="btn">Set date</button></form>
      <form method="post" action="/owner/clients/${c.id}/plan" class="stack inline-form">
        <label>Plan<select name="plan">${planOpts(c.plan)}</select></label><button class="btn">Change plan</button></form>
      ${c.status === 'suspended'
        ? `<form method="post" action="/owner/clients/${c.id}/activate"><button class="btn approve">Reactivate site</button></form>`
        : `<form method="post" action="/owner/clients/${c.id}/suspend" onsubmit="return confirm('Suspend ${esc(c.business)}? Their WiFi sign-in page and admin go offline until you reactivate.')"><button class="btn reject">Suspend site</button></form>`}`}
  </section>
  <section class="card">
    <h2>Client</h2>
    <dl class="owner-dl">
      <dt>Contact</dt><dd>${esc(c.contact_name)}</dd>
      <dt>Phone</dt><dd>${esc(c.phone)} · <a href="${waLink(c.phone.replace(/^0/, '231'), `Hello ${c.contact_name}, `)}" target="_blank" rel="noopener">WhatsApp</a></dd>
      <dt>Email</dt><dd>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</dd>
      <dt>Signed up</dt><dd>${fmtDate(c.created_at)}</dd>
      <dt>Plan</dt><dd>${esc(c.planName)}</dd>
      ${c.api_key ? `<dt>Router API key</dt><dd><code class="owner-key">${esc(c.api_key)}</code></dd>` : ''}
    </dl>
    ${c.status !== 'pending' && c.status !== 'rejected' ? `<form method="post" action="/owner/clients/${c.id}/loginas" target="_blank"><button class="btn primary">Open their admin ↗</button></form>` : ''}
    <form method="post" action="/owner/clients/${c.id}/notes" class="stack"><label>Private notes<textarea name="notes" rows="3" maxlength="1000">${esc(c.notes || '')}</textarea></label><button class="btn">Save notes</button></form>
    <form method="post" action="/owner/clients/${c.id}/password" class="stack inline-form"><label>Set a new admin password for them<input type="password" name="password" minlength="8" autocomplete="new-password" required></label><button class="btn">Set password</button></form>
  </section>
</div>
<div class="grid2">
  <section class="card table-card"><h2>Payments from this client</h2><table>
    <thead><tr><th>Date</th><th>Amount</th><th>Covers</th><th>Note</th></tr></thead>
    <tbody>${payments.map(p => `<tr><td class="small">${fmtDate(p.created_at)}</td><td>${cash(p.currency || settings.currency, p.amount)}</td><td>${p.days} days</td><td class="small">${esc(p.note || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No payments recorded yet.</td></tr>'}</tbody>
  </table></section>
  <section class="card danger-zone"><h2>Delete client</h2>
    <p class="small muted">Deletes the site and all its vouchers, sales and settings for good. Type <b>${esc(c.slug)}</b> to confirm.</p>
    <form method="post" action="/owner/clients/${c.id}/delete" class="stack inline-form"><input name="confirm" autocomplete="off" aria-label="Type ${esc(c.slug)} to confirm" placeholder="${esc(c.slug)}"><button class="btn reject">Delete forever</button></form>
  </section>
</div>`, { flash, pending });
}

function payMethodsCard(methods, settings) {
  const curs = P().currencies();
  return `<section class="card pay-methods" id="pay">
  <h2>Ways clients can pay you</h2>
  <p class="small muted">Switch on every way you accept money, and tick which currencies each one takes. Clients pick one on their Account page, pay, then send you the reference to confirm. Most clients pay by MTN MoMo or Orange Money, and both wallets hold LRD and USD.</p>
  <form method="post" action="/owner/paymethods" class="stack">
  ${methods.map(m => `<fieldset class="pm-item${m.on ? ' on' : ''}">
    <legend class="sr">${esc(m.label)}</legend>
    <div class="pm-head"><label class="pm-switch"><input type="checkbox" name="${m.id}_on" value="1"${m.on ? ' checked' : ''}> <b>${esc(m.label)}</b></label>
      <span class="pm-curs">${curs.map(cu => `<label class="check"><input type="checkbox" name="${m.id}_${cu === 'USD' ? 'USD' : 'LRD'}" value="1"${m[cu === 'USD' ? 'USD' : 'LRD'] ? ' checked' : ''}> ${esc(cu)}</label>`).join('')}</span></div>
    <div class="pm-body">${m.wallet
      ? `<div class="brand-row"><label>${esc(m.label)} number<input name="${m.id}_number" value="${esc(m.number)}" maxlength="12" inputmode="tel" placeholder="0555589512"></label>
         <label>Name on the account<input name="${m.id}_name" value="${esc(m.name)}" maxlength="40" placeholder="Blue Hub"></label></div>`
      : `${m.link ? `<label>${m.id === 'card' ? 'Card payment link' : 'PayPal.me link'}<input name="${m.id}_link" type="url" value="${esc(m.link || '')}" maxlength="300" placeholder="https://..."><small class="muted">${esc(m.linkHint)}</small></label>` : ''}
         ${m.id === 'paypal' ? `<p class="small${require('./paypal').ready() ? '' : ' muted'}">${require('./paypal').ready() ? `✓ PayPal checkout is set up${require('./paypal').live() ? '' : ' in <b>test mode</b> (sandbox)'}: clients pay with PayPal or a card on PayPal, and their site renews by itself.` : 'PayPal checkout is not set up yet. Add PAYPAL_CLIENT_ID and PAYPAL_SECRET on the server to let clients pay and renew automatically.'}</p>` : ''}
         ${m.id === 'card' ? '<p class="small muted">Clients open your card page, pay, then send you the receipt number to confirm here. Card numbers never touch Blue Hub.</p>' : ''}
         <label>What clients need to know${m.link ? ' (optional)' : ''}<textarea name="${m.id}_details" rows="3" maxlength="600" placeholder="${esc(m.hint)}">${esc(m.details)}</textarea></label>`}</div>
  </fieldset>`).join('')}
  <button class="btn primary">Save ways to pay</button>
  </form>
  <script>document.querySelectorAll('.pm-switch input').forEach(function (c) { c.addEventListener('change', function () { c.closest('.pm-item').classList.toggle('on', c.checked); }); });</script>
</section>`;
}
// "CBL rate L$164.05 = US$1 (27 Nov 2026)"
function rateNote(f) {
  if (!f || f.mode !== 'cbl' || !f.rate) return '';
  return `USD prices use the Central Bank of Liberia rate: L$${num(f.rate)} = US$1 (${day(f.cbl.date + 'T12:00:00Z')})`;
}
function fxCard(f, settings) {
  const sel = (n, v, opts) => `<select name="${n}">${opts.map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  return `<section class="card fx-card" id="fx">
  <h2>US dollar prices</h2>
  ${f.cbl ? `<div class="fx-now"><div><span>CBL buying</span><b>L$${num(f.cbl.buy)}</b></div><div><span>CBL selling</span><b>L$${num(f.cbl.sell)}</b></div><div><span>Rate in use</span><b>L$${num(f.rate)}</b></div>
    <p class="small muted">Central Bank of Liberia daily rate of ${day(f.cbl.date + 'T12:00:00Z')}, per US$1. Checked ${f.checked_at ? fmtDate(f.checked_at) : 'never'}; it updates by itself every few hours.</p></div>`
    : `<p class="email-state off">No rate from the Central Bank of Liberia yet${f.checked_at ? ` (last try ${fmtDate(f.checked_at)})` : ''}. Until one arrives, the USD prices you typed are used.</p>`}
  ${f.error && f.cbl ? `<p class="small soon">Last check failed: ${esc(f.error)}. Still using the rate above.</p>` : f.error ? `<p class="small soon">${esc(f.error)}</p>` : ''}
  <form method="post" action="/owner/fx" class="stack">
    <label class="check"><input type="radio" name="fx_mode" value="cbl"${f.mode === 'cbl' ? ' checked' : ''}> Work out USD prices from the CBL rate (recommended)</label>
    <label class="check"><input type="radio" name="fx_mode" value="own"${f.mode === 'own' ? ' checked' : ''}> Set my own USD prices in the plans table</label>
    <div class="brand-row">
      <label>Which CBL rate${sel('fx_which', f.which, [['mid', 'Middle of buying and selling'], ['buy', 'Buying rate'], ['sell', 'Selling rate']])}</label>
      <label>Round USD prices${sel('fx_round', f.round, [['cent', 'To the cent (e.g. 9.14)'], ['half', 'Up to the next 50 cents'], ['whole', 'Up to the next dollar']])}</label>
    </div>
    <div class="row-btns"><button class="btn primary">Save</button></div>
  </form>
  <form method="post" action="/owner/fx/refresh" class="row-btns"><button class="btn">Check the CBL rate now</button></form>
  <p class="small muted">A client who has already sent a payment keeps the amount they were shown.</p>
</section>`;
}
function plansPage({ plans, settings, flash, pending, email = { status: { ready: false, reason: '' }, log: [] }, methods = [], fx = { mode: 'own' } }) {
  const autoUsd = fx.mode === 'cbl' && fx.rate;
  return page('Plans & settings', `
<h1>Plans &amp; settings</h1>
<form method="post" action="/owner/plans" class="card table-card owner-plans">
  <h2>Client plans</h2>
  <p class="small muted">What each plan includes. Changes apply to every client on that plan straight away. Every plan includes vouchers, printing, the sign-in page, WiFi admin and the router connection.</p>
  <table><thead><tr><th>Plan</th>${plans.map(p => `<th><input name="${p.id}_name" value="${esc(p.name)}" maxlength="30" aria-label="Plan name"></th>`).join('')}</tr></thead>
  <tbody>
    <tr><td>Price per month (${esc(settings.currency)})</td>${plans.map(p => `<td><input type="number" name="${p.id}_price" min="0" step="0.01" value="${esc(p.price)}" aria-label="${esc(p.name)} price" required></td>`).join('')}</tr>
    ${settings.currency !== 'USD' ? (autoUsd
      ? `<tr><td>Price per month (USD)<small class="muted">from the CBL rate</small></td>${plans.map(p => `<td><b class="fx-usd">${cash('USD', p.price_usd)}</b></td>`).join('')}</tr>`
      : `<tr><td>Price per month (USD)<small class="muted">0 = can't pay in USD</small></td>${plans.map(p => `<td><input type="number" name="${p.id}_price_usd" min="0" step="0.01" value="${esc(p.price_usd ?? 0)}" aria-label="${esc(p.name)} price in USD" required></td>`).join('')}</tr>`) : ''}
    <tr><td>Locations<small class="muted">places with routers · 0 = no limit</small></td>${plans.map(p => `<td><input type="number" name="${p.id}_locations" min="0" max="999" step="1" value="${esc(p.locations ?? 0)}" aria-label="${esc(p.name)} locations" required></td>`).join('')}</tr>
    ${Object.entries(tenant.FEATURES).map(([f, label]) => `<tr><td>${esc(label)}</td>${plans.map(p => `<td><label class="owner-check"><input type="checkbox" name="${p.id}_${f}" value="1"${p.features[f] ? ' checked' : ''}><span class="sr">${esc(p.name)}: ${esc(label)}</span></label></td>`).join('')}</tr>`).join('')}
  </tbody></table>
  <button class="btn primary">Save plans</button>
</form>
${settings.currency !== 'USD' ? fxCard(fx, settings) : ''}
${payMethodsCard(methods, settings)}
<section class="card">
  <h2>Settings</h2>
  <form method="post" action="/owner/settings" class="stack">
    <div class="brand-row">
      <label>Main billing currency (USD is always offered too)<input name="currency" value="${esc(settings.currency)}" maxlength="5" required></label>
      <label>Free days when you approve a site (0 = none; visitors can try the demo instead)<input type="number" name="trial_days" min="0" max="90" value="${esc(settings.trial_days)}" required></label>
    </div>
    <div class="brand-row">
      <label>Phone number for calls (shown to clients)<input name="contact_local" value="${esc(settings.contact_local)}" maxlength="20"></label>
      <label>WhatsApp number with country code (can be a different number)<input name="contact_intl" value="${esc(settings.contact_intl)}" maxlength="15" inputmode="numeric"></label>
    </div>
    <button class="btn primary">Save settings</button>
  </form>
</section>
<section class="card" id="emails">
  <h2>Email notifications</h2>
  ${email.status.ready
    ? `<p class="email-state ok">✓ Sending through <b>${esc(email.status.provider)}</b> from <b>${esc(email.status.from)}</b></p>`
    : `<div class="email-state off"><p><b>Email isn't set up yet</b> (${esc(email.status.reason)}).</p><p class="small">Create a free account with Brevo (or Resend), verify your sender address, then add these settings in Render → Environment: <code>EMAIL_API_KEY</code> (your API key) and <code>EMAIL_FROM</code> (the verified address). Your choices below are saved either way.</p></div>`}
  <form method="post" action="/owner/emails" class="stack">
    <label>Send sign-up alerts to (up to 5 addresses, separated by commas)<input name="notify_emails" value="${esc(settings.notify_emails)}" placeholder="you@example.com" autocomplete="email"></label>
    <fieldset class="email-toggles"><legend>Send these emails</legend>
      ${[['email_owner_signup', 'To you: a new client signed up'], ['email_client_received', 'To the client: we received your sign-up'], ['email_client_approved', 'To the client: your site is live (when you approve)'], ['email_client_rejected', 'To the client: sign-up not approved (when you reject)']]
        .map(([k, l]) => `<label class="check"><input type="checkbox" name="${k}" value="1"${settings[k] === '1' ? ' checked' : ''}> ${l}</label>`).join('')}
    </fieldset>
    <p class="small muted">Clients only get emails if they gave an email address when signing up.</p>
    <div class="row-btns"><button class="btn primary">Save email settings</button></div>
  </form>
  <form method="post" action="/owner/emails/test" class="row-btns"><button class="btn"${email.status.ready ? '' : ' disabled title="Set up email first"'}>Send a test email to me</button></form>
  <h3>Recent emails</h3>
  <div class="table-card email-log"><table><thead><tr><th>When</th><th>Type</th><th>To</th><th>Subject</th><th>Result</th></tr></thead>
  <tbody>${email.log.map(e => `<tr><td class="small">${fmtDate(e.at)}</td><td class="small">${esc(e.kind)}</td><td class="small">${esc(e.recipient)}</td><td class="small">${esc(e.subject)}</td><td>${e.ok ? '<span class="badge active">sent</span>' : `<span class="badge revoked">failed</span><div class="small muted">${esc(e.error || '')}</div>`}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No emails yet.</td></tr>'}</tbody></table></div>
</section>`, { flash, pending });
}

// ---------- public sign-up ----------
function featureList(p) {
  return `<ul class="su-feats"><li class="yes">✓ ${esc(P().locationsText(p.locations ?? 0))}</li>${Object.entries(tenant.FEATURES).map(([f, l]) => `<li class="${p.features[f] ? 'yes' : 'no'}">${p.features[f] ? '✓' : '✕'} ${esc(l)}</li>`).join('')}</ul>`;
}
const SLUG_SCRIPT = `<script>
(function(){ var biz = document.getElementById('su-biz'), slug = document.getElementById('su-slug'), touched = !!slug.value;
  slug.addEventListener('input', function(){ touched = true; slug.value = slug.value.toLowerCase().replace(/[^a-z0-9-]/g, ''); });
  biz.addEventListener('input', function(){ if (!touched) slug.value = biz.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30); });
})();
</script>`;
function signupCard({ plans, settings, values = {}, error, host, from, title = 'Create your site' }) {
  const v = k => esc(values[k] || '');
  const sel = values.plan || (plans[1] || plans[0]).id;
  return `  <div class="auth-card su-card">
    <h2 class="su-form-title">${esc(title)}</h2>
    ${error ? `<div class="auth-error" role="alert">${esc(error)}</div>` : ''}
    <form method="post" action="/signup#start" class="su-form" novalidate>${from ? `<input type="hidden" name="from" value="${esc(from)}">` : ''}
      <label for="su-biz">Business name</label>
      <input id="su-biz" name="business" value="${v('business')}" maxlength="40" required placeholder="e.g. GreenWave WiFi">
      <label for="su-slug">Your site address</label>
      <div class="su-addr"><span>${esc(host)}/</span><input id="su-slug" name="slug" value="${v('slug')}" maxlength="30" required placeholder="greenwave" autocapitalize="none" spellcheck="false" pattern="[a-z0-9-]{3,30}"></div>
      <p class="su-hint">Lowercase letters, numbers and dashes. Your customers will open this address.</p>
      <div class="su-two">
        <div><label for="su-name">Your name</label><input id="su-name" name="contact_name" value="${v('contact_name')}" maxlength="60" required autocomplete="name"></div>
        <div><label for="su-phone">Mobile number</label><input id="su-phone" name="phone" value="${v('phone')}" inputmode="tel" required placeholder="0881234567" autocomplete="tel"></div>
      </div>
      <label for="su-email">Email (optional, for updates about your site)</label>
      <input id="su-email" type="email" name="email" value="${v('email')}" maxlength="100" autocomplete="email" placeholder="you@example.com">
      <fieldset class="su-plans"><legend>Choose a plan</legend>
        ${plans.map(p => `<label class="su-plan"><input type="radio" name="plan" value="${esc(p.id)}"${p.id === sel ? ' checked' : ''}>
          <span class="su-plan-box"><span class="su-plan-head"><span class="su-radio" aria-hidden="true"></span><b>${esc(p.name)}</b><span class="su-price">${cash(settings.currency, p.price)}<small>/month</small>${settings.currency !== 'USD' && Number(p.price_usd) > 0 ? `<small class="su-usd">or ${cash('USD', p.price_usd)}</small>` : ''}</span></span>${featureList(p)}</span></label>`).join('')}
      </fieldset>
      <div class="su-two">
        <div><label for="su-pw">Admin password</label><input id="su-pw" type="password" name="password" minlength="8" required autocomplete="new-password" placeholder="8+ characters"></div>
        <div><label for="su-pw2">Repeat password</label><input id="su-pw2" type="password" name="password2" minlength="8" required autocomplete="new-password"></div>
      </div>
      <label class="su-agree"><input type="checkbox" name="agree" value="1" required${values.agree === '1' ? ' checked' : ''}> <span>I agree to the <a href="/terms" target="_blank" rel="noopener">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>
      <button class="auth-btn">Create my site</button>
    </form>
    <p class="auth-note">We check every new site before it goes live. You pay after approval.</p>
  </div>`;
}
function signup({ plans, settings, values = {}, error, host }) {
  const trial = Number(settings.trial_days);
  const perks = [['🎟️', 'Printed vouchers & QR codes', 'Generate, print and sell WiFi time in minutes.'],
    ['📱', 'Mobile money', 'Customers pay with MTN MoMo or Orange Money.'],
    ['🎨', 'Your name, colours & logo', 'Your customers see your business, not ours.'],
    ['👥', 'Cashiers & resellers', 'Let staff and shops sell for you.']];
  return layout('Get your WiFi voucher site', `
<div class="su-wrap">
  <aside class="su-intro">
    <p class="su-kicker">${esc(V.BRAND)} for businesses</p>
    <h1>Get your own WiFi voucher site</h1>
    <p class="su-lead">Sell WiFi time with printed vouchers and mobile money, under your own name and colours.${trial ? ` <b>First ${trial} days free.</b>` : ''} <a class="su-more" href="/demo/admin/try">Try the demo →</a></p>
    <ul class="su-perks">${perks.map(([i, t, d]) => `<li><span class="su-ico" aria-hidden="true">${i}</span><div><b>${t}</b><span>${d}</span></div></li>`).join('')}</ul>
    <ol class="su-steps"><li><b>Sign up</b><span>Takes 2 minutes</span></li><li><b>We approve</b><span>Usually the same day</span></li><li><b>Start selling</b><span>Set prices, print vouchers</span></li></ol>
    <div class="su-art">${V.mascotImg('signup', 'su-mascot')}</div>
  </aside>
  ${signupCard({ plans, settings, values, error, host })}
</div>
${SLUG_SCRIPT}`, { bodyClass: 'auth su', docTitle: V.BRAND, share: { title: 'Create your WiFi voucher site · Blue Hub', description: 'Sign up in about 2 minutes. Sell WiFi time with vouchers and mobile money under your own name.', image: V.SHARE_IMG(), wide: true } });
}
function signupDone({ c, settings, host }) {
  return layout('Thank you', `
<div class="auth-card su-card su-done">
  <div class="su-done-art">${V.mascotImg('welcome', 'su-done-mascot')}</div>
  <h1>Thanks, ${esc(c.contact_name.split(' ')[0])}!</h1>
  <p class="auth-sub">Your site <b>${esc(host)}/${esc(c.slug)}</b> has been created and is waiting for approval. We'll contact you on <b>${esc(c.phone)}</b>.</p>
  <p>Once approved, sign in at <b>${esc(host)}/${esc(c.slug)}/admin</b> with the password you chose.</p>
  ${settings.contact_intl ? `<a class="auth-btn su-wa" href="${waLink(settings.contact_intl, `Hello, I just signed up for a WiFi voucher site: ${c.business} (${c.slug}).`)}" target="_blank" rel="noopener">${ICON_WA} Message us on WhatsApp</a>` : ''}
</div>`, { bodyClass: 'auth su', docTitle: V.BRAND });
}

// ---------- client site not available ----------
function unavailable({ c, status, adminPath, settings }) {
  const contact = settings.contact_intl ? `<a class="auth-btn su-wa" href="${waLink(settings.contact_intl, `Hello, this is ${c.business} (${c.slug}). `)}" target="_blank" rel="noopener">${ICON_WA} Contact us${settings.contact_local ? ' · ' + esc(settings.contact_local) : ''}</a>` : '';
  if (adminPath) {
    const msg = {
      pending: ['Waiting for approval', 'Your site has been created. We\'ll switch it on as soon as it\'s approved.'],
      suspended: ['Site suspended', 'This site has been suspended. Please get in touch to switch it back on.'],
      expired: ['Subscription ended', `Your subscription ended on ${day(c.expires_at)}. Renew to switch your site back on. Your vouchers and settings are kept.`],
      rejected: ['Not approved', 'This sign-up was not approved. Please get in touch if you think this is a mistake.'],
    }[status] || ['Unavailable', 'This site is not available.'];
    return layout(msg[0], `<div class="auth-card su-card"><h1>${esc(msg[0])}</h1><p class="auth-sub">${esc(c.business)}</p><p>${esc(msg[1])}</p>${status === 'expired' ? '<a class="auth-btn su-wa" href="/admin/login">Sign in to renew</a>' : ''}${contact}</div>`, { bodyClass: 'auth su' });
  }
  return layout('Unavailable', `<div class="v-card"><img class="v-logo" src="${V.brand.url('logo.png')}" alt="">
<h1 class="v-title">NOT AVAILABLE</h1><p class="v-sub">${esc(c.business)} WiFi sign-in isn't available right now. Please ask the attendant.</p></div>`, { bodyClass: 'voucher' });
}

function renewCard({ c, plan, plans, settings, pending, history, periods, pay = { currencies: [settings.currency], methods: [] } }) {
  const last = history.find(r => r.status !== 'pending');
  const label = id => P().methodLabel(id || 'mtn');
  const hist = history.length ? `<details class="renew-hist"><summary>Payment history</summary><ul>${history.map(r => `<li><span>${day(r.created_at)} · ${r.months} month${r.months > 1 ? 's' : ''} · ${cash(r.currency || settings.currency, r.amount)} · ${esc(label(r.method))}</span>${r.status === 'approved' ? '<span class="badge active">Confirmed</span>' : r.status === 'rejected' ? `<span class="badge revoked">Rejected</span>${r.note ? `<small>${esc(r.note)}</small>` : ''}` : '<span class="badge unused">Waiting</span>'}</li>`).join('')}</ul></details>` : '';
  if (pending) return `<section class="card renew-card" id="renew">
    <h2>Renew your plan</h2>
    <div class="renew-wait"><span class="badge unused">Waiting for confirmation</span>
      <p>We received your payment details: <b>${pending.months} month${pending.months > 1 ? 's' : ''} of ${esc(planName(pending.plan))}</b>, ${cash(pending.currency || settings.currency, pending.amount)} by ${esc(label(pending.method))}, reference <code>${esc(pending.txn)}</code>. Your site will be renewed as soon as we confirm it, usually within a few hours.</p>
      <form method="post" action="/admin/account/renew/cancel"><button class="btn">Made a mistake? Cancel and send again</button></form></div>
    ${hist}</section>`;
  if (!pay.methods.length) return `<section class="card renew-card" id="renew"><h2>Renew your plan</h2><p>Contact us to renew.</p>${hist}</section>`;
  const curs = pay.currencies.filter(cu => pay.methods.some(m => m[cu === 'USD' ? 'USD' : 'LRD']) && (cu !== 'USD' || settings.currency === 'USD' || plans.some(p => Number(p.price_usd) > 0)));
  const cur0 = curs[0] || settings.currency;
  const takes = m => curs.filter(cu => m[cu === 'USD' ? 'USD' : 'LRD']);
  const methodBox = (m, i) => `<label class="pm-opt" data-cur="${takes(m).join(' ')}"${takes(m).includes(cur0) ? '' : ' hidden'}>
      <input type="radio" name="method" value="${esc(m.id)}"${i === pay.methods.findIndex(x => takes(x).includes(cur0)) ? ' checked' : ''} data-wallet="${m.wallet ? 1 : 0}">
      <span class="pm-opt-box"><b>${esc(m.label)}</b><small>${takes(m).join(' or ')}</small>
      <span class="pm-how">${m.wallet
        ? `Send <b class="rn-total">${cash(cur0, plan.price)}</b> to <b>${esc(m.number)}</b>${m.name ? ` (${esc(m.name)})` : ''}. Choose your <b class="rn-cur">${esc(cur0)}</b> wallet when you pay.`
        : m.id === 'paypal' && pay.paypal
          ? `Pay <b class="rn-total">${cash(cur0, plan.price)}</b> with PayPal or a card on PayPal. Your site renews as soon as it goes through.<button class="btn primary pp-btn" formaction="/admin/account/renew/paypal" formnovalidate>Pay with PayPal</button>`
          : `Pay <b class="rn-total">${cash(cur0, plan.price)}</b>${m.link ? ` on our secure ${m.id === 'card' ? 'card' : 'PayPal'} page.<a class="btn pm-link" href="${esc(m.link)}" target="_blank" rel="noopener">${m.id === 'card' ? 'Open card payment page' : 'Open PayPal'} ↗</a>` : '.'}${m.details ? `<span class="pm-details">${esc(m.details)}</span>` : ''}`}</span></span></label>`;
  const priceOf = (p, cu) => cu === 'USD' && settings.currency !== 'USD' ? Number(p.price_usd) : Number(p.price);
  return `<section class="card renew-card" id="renew">
    <h2>Renew your plan</h2>
    ${last && last.status === 'rejected' ? `<p class="brand-lock">Your last payment (${esc(last.txn)}) was not confirmed${last.note ? `: ${esc(last.note)}` : '.'} Please check and send again.</p>` : ''}
    <form method="post" action="/admin/account/renew" class="stack renew-form">
      <div class="brand-row">
        <label>Plan<select name="plan" id="rn-plan">${plans.map(p => `<option value="${esc(p.id)}" data-LRD="${priceOf(p, settings.currency)}" data-USD="${priceOf(p, 'USD')}"${p.id === plan.id ? ' selected' : ''}>${esc(p.name)} — ${priceBoth(settings, p)}/month${p.id === plan.id ? ' (current)' : ''}</option>`).join('')}</select></label>
        <label>How long<select name="months" id="rn-months">${periods.map(([m]) => `<option value="${m}">${m === 12 ? '1 year' : m + ' month' + (m > 1 ? 's' : '')}</option>`).join('')}</select></label>
      </div>
      ${curs.length > 1 ? `<fieldset class="rn-curs"><legend>Pay in</legend>${curs.map((cu, i) => `<label class="seg"><input type="radio" name="currency" value="${esc(cu)}"${i === 0 ? ' checked' : ''}><span>${cu === 'USD' ? 'US dollars (USD)' : cu === 'LRD' ? 'Liberian dollars (LRD)' : esc(cu)}</span></label>`).join('')}</fieldset>` : `<input type="hidden" name="currency" value="${esc(cur0)}">`}
      <p class="rn-sum">Total to pay: <b class="rn-total renew-total" id="rn-total">${cash(cur0, plan.price)}</b></p>
      ${curs.includes('USD') && rateNote(P().fx()) ? `<p class="small muted fx-note">${esc(rateNote(P().fx()))}.</p>` : ''}
      <fieldset class="pm-opts"><legend>How are you paying?</legend>${pay.methods.map(methodBox).join('')}</fieldset>
      <p class="small muted rn-manual">After you pay, enter the reference so we can find your payment.</p>
      <div class="brand-row rn-manual">
        <label><span id="rn-ref-l">Transaction ID or reference</span><input name="txn" required maxlength="40" autocomplete="off" autocapitalize="characters" placeholder="e.g. 8457291034"></label>
        <label><span id="rn-from-l">Paid from (number or name)</span><input name="payer_phone" required maxlength="40" placeholder="0881234567" value="${esc(c.phone || '')}"></label>
      </div>
      <button class="btn primary rn-manual">I've paid, renew my site</button>
      <p class="small muted legal-note">Payments follow our <a href="/terms#plans-and-payment" target="_blank" rel="noopener">Terms of Service</a>.</p>
    </form>
    ${hist}
    <script>(function(){ var f = document.querySelector('.renew-form'), p = document.getElementById('rn-plan'), m = document.getElementById('rn-months'), main = ${JSON.stringify(settings.currency)};
      function cur(){ var r = f.querySelector('input[name=currency]:checked') || f.querySelector('input[name=currency]'); return r.value; }
      function upd(){ var c = cur(), o = p.options[p.selectedIndex], n = Number(o.getAttribute(c === 'USD' && main !== 'USD' ? 'data-USD' : 'data-LRD')) * Number(m.value), txt = c + ' ' + n.toLocaleString('en-US', n % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
        f.querySelectorAll('.rn-total').forEach(function (t) { t.textContent = txt; }); f.querySelectorAll('.rn-cur').forEach(function (t) { t.textContent = c; });
        var first = null, keep = false;
        f.querySelectorAll('.pm-opt').forEach(function (l) { var ok = l.getAttribute('data-cur').split(' ').indexOf(c) >= 0, r = l.querySelector('input'); l.hidden = !ok; if (ok && !first) first = r; if (ok && r.checked) keep = true; if (!ok) r.checked = false; });
        if (!keep && first) first.checked = true;
        var w = f.querySelector('input[name=method]:checked'), wal = w && w.getAttribute('data-wallet') === '1';
        document.getElementById('rn-ref-l').textContent = wal ? 'Transaction ID from your message' : 'Reference or receipt number';
        document.getElementById('rn-from-l').textContent = wal ? 'Number you paid from' : 'Name or number it came from';
        var pp = !!(w && w.closest('.pm-opt').querySelector('.pp-btn')); f.querySelectorAll('.rn-manual').forEach(function (el) { el.hidden = pp; el.querySelectorAll('input').forEach(function (i) { i.required = !pp; }); }); }
      f.addEventListener('change', upd); upd(); })();</script>
  </section>`;
}

// ---------- client admin: Account + upgrade ----------
function account({ c, plan, plans, settings, flash, pending, history = [], periods = [], pay }) {
  const st = c.effective;
  return layout('Account', `
<h1>Account</h1>
<div class="grid2">
  <section class="card">
    <h2>Your plan: ${esc(plan.name)}</h2>
    <p>${statusBadge(st)} ${c.expires_at ? `Paid until <b>${day(c.expires_at)}</b> (${Math.max(0, daysLeft(c.expires_at))} days left)` : ''}</p>
    ${featureList(plan)}
    <p class="small muted">Other plans: ${plans.filter(p => p.id !== plan.id).map(p => `${esc(p.name)} (${priceBoth(settings, p)}/month)`).join(', ')}</p>
    ${settings.contact_intl ? `<a class="btn" href="${waLink(settings.contact_intl, `Hello, this is ${c.business} (${c.slug}). I have a question about my plan.`)}" target="_blank" rel="noopener">Questions? WhatsApp us</a>` : ''}
    ${c.api_key ? `<h3>Router API key</h3><p class="small muted">For connecting your router. Keep it secret.</p><code class="owner-key">${esc(c.api_key)}</code>` : ''}
  </section>
  ${renewCard({ c, plan, plans, settings, pending, history, periods, pay })}
  <section class="card">
    <h2>Change password</h2>
    <form method="post" action="/admin/account/password" class="stack">
      <label>Current password<input type="password" name="current" required autocomplete="current-password"></label>
      <label>New password<input type="password" name="password" minlength="8" required autocomplete="new-password"></label>
      <label>Repeat new password<input type="password" name="password2" minlength="8" required autocomplete="new-password"></label>
      <button class="btn primary">Change password</button>
    </form>
  </section>
</div>`, { admin: true, flash });
}
function upgrade({ feature, title, plans, settings }) {
  const withIt = plans.filter(p => p.features[feature]);
  return layout(title, `
<h1>${esc(title)}</h1>
<section class="card upgrade-card">
  <h2>🔒 ${esc(tenant.FEATURES[feature])} isn't in your plan</h2>
  <p>${withIt.length ? `Available on: ${withIt.map(p => `<b>${esc(p.name)}</b> (${priceBoth(settings, p)}/month)`).join(', ')}.` : 'Not available on any plan right now.'}</p>
  <a class="btn primary" href="/admin/account">See your plan</a>
</section>`, { admin: true });
}

// ---------- every site and all its parts ----------
function sites({ sites, host, pending }) {
  const link = (href, label, ok = true, extra = '') => ok
    ? `<a class="sec-link" href="${esc(href)}">${label}${extra}</a>`
    : `<span class="sec-link off" title="Not in this client's plan">${label} 🔒</span>`;
  const card = st => {
    const b = st.base, f = st.features, n = st.counts;
    const status = st.main ? statusBadge('active') : statusBadge(st.c.effective);
    const live = !!n;
    return `<section class="card site-card">
  <div class="site-head"><div><h2>${esc(st.name)}</h2><p class="small muted">${st.main ? 'Your own site · all features' : `${esc(st.c.planName)} plan · ${esc(st.c.contact_name)} · ${esc(st.c.phone)}`}</p></div>${status}</div>
  <p class="small"><a href="${esc(b)}/" target="_blank" rel="noopener">${esc(host + b)}/</a></p>
  ${live ? `<div class="sec-group"><h3>Customer side</h3><div class="sec-links">
    ${link(b + '/', 'Voucher sign-in page')}${link(b + '/status', 'Check time left')}${link(b + '/buy', 'Buy with mobile money', f.mobile_money)}${link(b + '/agent', 'Reseller portal', f.agents)}${link(b + '/qr.svg', 'QR code')}
  </div></div>
  <div class="sec-group"><h3>Admin</h3><div class="sec-links">
    ${link(b + '/admin', 'Dashboard')}${link(b + '/admin/vouchers', 'Vouchers')}${link(b + '/admin/batches', 'Batches & printing')}
    ${link(b + '/admin/payments', 'Payments', f.mobile_money, n.pending ? ` <span class="nav-count">${n.pending}</span>` : '')}${link(b + '/admin/announcements', 'Announcements', f.announcements)}
    ${link(b + '/admin/plans', 'Prices & plans')}${link(b + '/admin/router', 'Routers')}${link(b + '/admin/branding', 'Branding')}
    ${link(b + '/admin/team', `Cashiers (${n.cashiers})`, f.staff)}${link(b + '/admin/team/agents', `Resellers (${n.agents})`, f.agents)}${link(b + '/admin/team/activity', 'Activity log', f.staff)}
    ${st.main ? '' : link(b + '/admin/account', 'Account')}${link(b + '/admin/export.csv', 'Export vouchers (CSV)')}
  </div></div>` : `<p class="muted">This site isn't live yet (${esc(st.c.effective === 'pending' ? 'awaiting approval' : st.c.effective)}).</p>`}
  ${st.main ? '' : `<div class="sec-group"><h3>Control Panel</h3><div class="sec-links">${link('/owner/clients/' + st.c.id, 'Client, billing & plan')}</div></div>`}
</section>`;
  };
  return page('Sites', `
<h1>Sites</h1>
<p class="muted lead">Every part of every site. You're signed in as the owner, so admin pages open straight away without their passwords. A yellow banner at the top reminds you when you're inside a site.</p>
<section class="card site-card"><h2>Platform</h2><div class="sec-links">
  ${link('/owner', 'Overview')}${link('/owner/activity', 'Activity, all sites')}${link('/owner/billing', 'Billing')}${link('/owner/plans', 'Plans & settings')}${link('/owner/backup', 'Backup & restore')}${link('/demo/', 'Demo site: customer page')}${link('/demo/admin/try', 'Demo site: admin area')}${link('/business', 'Business landing page')}${link('/contact', 'Contact page')}${link('/owner/messages', 'Contact messages')}${link('/signup', 'Client sign-up page')}${link('/admin/login', 'Admin sign-in page')}
</div></section>
${sites.map(card).join('')}`, { pending });
}

function activity({ rows, sites, site, pending }) {
  return page('Activity', `
<h1>Activity, all sites</h1>
<form class="filters" method="get"><select name="site" aria-label="Site"><option value="">All sites</option>${sites.map(x => `<option value="${esc(x.key)}"${x.key === site ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select><button class="btn">Show</button></form>
<div class="card table-card"><table>
  <thead><tr><th>When</th><th>Site</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
  <tbody>${rows.map(r => `<tr><td class="small">${fmtDate(r.at)}</td><td><a href="${esc(r.base)}/admin/team/activity">${esc(r.site)}</a></td><td>${esc(V.actorLabel(r.actor))}</td><td>${esc(r.action)}</td><td class="small act-detail">${esc(r.detail || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nothing logged yet.</td></tr>'}</tbody>
</table></div>`, { pending });
}

function messages({ rows, show, topics, flash, pending }) {
  const tab = (k, l) => `<a href="/owner/messages${k ? '?show=' + k : ''}" class="${show === k ? 'on' : ''}">${l}</a>`;
  const waNum = p => p ? '231' + p.slice(1) : '';
  return page('Messages', `
<h1>Messages</h1>
<p class="muted">Messages sent from your <a href="/contact" target="_blank" rel="noopener">contact page</a>.</p>
<div class="team-tabs">${tab('', 'All')}${tab('new', 'New')}${tab('done', 'Handled')}</div>
<div class="msg-list">
${rows.map(m => `<article class="card msg ${m.status === 'new' ? 'msg-new' : ''}">
  <header class="msg-head"><div><b>${esc(m.name)}</b>${m.business ? ` <span class="muted">· ${esc(m.business)}</span>` : ''}</div>
    <div class="msg-meta">${m.status === 'new' ? '<span class="badge unused">New</span>' : '<span class="badge active">Handled</span>'}<span class="badge">${esc(topics[m.topic] || m.topic)}</span><span class="small muted">${fmtDate(m.at)}</span></div></header>
  <p class="msg-body">${esc(m.message)}</p>
  <div class="msg-actions">
    ${m.phone ? `<a class="btn primary" href="tel:${esc(m.phone)}">Call ${esc(m.phone)}</a><a class="btn" href="https://wa.me/${esc(waNum(m.phone))}?text=${encodeURIComponent(`Hello ${m.name}, thanks for contacting ${V.BRAND}. `)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
    ${m.email ? `<a class="btn" href="mailto:${esc(m.email)}?subject=${encodeURIComponent('Your message to ' + V.BRAND)}">Email ${esc(m.email)}</a>` : ''}
    <form method="post" action="/owner/messages/${m.id}/${m.status === 'new' ? 'done' : 'new'}"><button class="btn">${m.status === 'new' ? 'Mark handled' : 'Mark as new'}</button></form>
    <form method="post" action="/owner/messages/${m.id}/delete" onsubmit="return confirm('Delete this message?')"><button class="btn reject">Delete</button></form>
  </div>
</article>`).join('') || `<div class="card"><p class="muted">${show === 'new' ? 'No new messages.' : 'No messages yet. Share your contact page: /contact'}</p></div>`}
</div>`, { flash, pending });
}

// ---------- renewals: payments to confirm, clients due soon ----------
const intlOf = p => { const d = String(p || '').replace(/\D/g, ''); return d.startsWith('0') ? '231' + d.slice(1) : d; };
function renewalsPanel(list, settings, back) {
  if (!list.length) return '';
  return `<section class="card renew-panel" id="renewals">
  <h2>Payments to confirm <span class="nav-count">${list.length}</span></h2>
  <p class="muted small">Check your MoMo, Orange Money or bank for each reference before you confirm. Confirming renews the site straight away.</p>
  <div class="renew-list">${list.map(r => `<article class="renew-item">
    <div class="renew-main"><b><a href="/owner/clients/${r.client_id}">${esc(r.business)}</a></b>
      <span class="renew-amt">${cash(r.currency || settings.currency, r.amount)}</span>
      <span class="pm-tag">${esc(P().methodLabel(r.method || 'mtn'))}</span>
      <span class="small muted">${r.months} month${r.months > 1 ? 's' : ''} · ${esc(planName(r.plan))}${r.plan !== r.current_plan ? ` <b>(change from ${esc(planName(r.current_plan))})</b>` : ''}</span></div>
    <dl class="renew-dl"><dt>Reference</dt><dd><code>${esc(r.txn)}</code></dd><dt>Paid from</dt><dd><a href="tel:${esc(r.payer_phone)}">${esc(r.payer_phone)}</a></dd><dt>Sent</dt><dd>${fmtDate(r.created_at)}</dd></dl>
    <div class="renew-actions">
      <form method="post" action="/owner/renewals/${r.id}/approve"><input type="hidden" name="back" value="${esc(back)}"><button class="btn approve">Confirm payment</button></form>
      <details><summary class="btn reject">Reject</summary><form method="post" action="/owner/renewals/${r.id}/reject" class="stack"><input type="hidden" name="back" value="${esc(back)}">
        <label>Reason (the client sees this)<input name="note" maxlength="200" placeholder="e.g. Payment not received"></label><button class="btn reject">Reject payment</button></form></details>
    </div></article>`).join('')}</div>
</section>`;
}
function planName(id) { try { return require('./platform').planById(id).name; } catch { return id; } }
function reminderText(c, settings, host) {
  const ended = c.effective === 'expired';
  const plan = (() => { try { return P().planById(c.plan); } catch { return { price: 0 }; } })();
  return `Hello ${c.contact_name.split(' ')[0]}, this is ${V.BRAND}. Your WiFi voucher site ${c.business} (${host}/${c.slug}) ${ended ? 'ended' : 'ends'} on ${day(c.expires_at)}. ` +
    `The plan is ${priceBoth(settings, plan).replace(/&amp;/g, '&')} per month. You can pay by ${P().payMethods().filter(m => m.on).map(m => m.label).join(', ')}. ` +
    `Sign in at ${host}/${c.slug}/admin/account to see how, then enter your payment reference. Thank you!`;
}
function duePanel(due, settings, host) {
  if (!due.length) return '';
  return `<section class="card due-panel" id="due">
  <h2>Due for renewal</h2>
  <p class="muted small">Sites ending in the next 7 days, and sites that ended in the last 30 days. Send a reminder on WhatsApp in one tap.</p>
  <div class="due-list">${due.map(c => { const d = daysLeft(c.expires_at); return `<div class="due-item">
    <div><b><a href="/owner/clients/${c.id}">${esc(c.business)}</a></b><small>${esc(c.contact_name)} · ${esc(c.phone)}</small></div>
    <span class="badge ${d <= 0 ? 'expired' : 'unused'}">${d <= 0 ? `Ended ${day(c.expires_at)}` : d === 1 ? 'Ends tomorrow' : `${d} days left`}</span>
    <div class="due-actions">${c.phone ? `<a class="btn primary" href="${waLink(intlOf(c.phone), reminderText(c, settings, host))}" target="_blank" rel="noopener">Remind on WhatsApp</a>` : ''}<a class="btn" href="/owner/clients/${c.id}#payment">Record payment</a></div>
  </div>`; }).join('')}</div>
</section>`;
}

// ---------- backup & restore ----------
function backupPage({ flash, pending, clients }) {
  return page('Backup', `
<h1>Backup &amp; restore</h1>
<div class="grid2">
  <section class="card">
    <h2>Download a backup</h2>
    <p>One file with <b>everything</b>: your Blue Hub site, all ${clients} client${clients === 1 ? '' : 's'}, their sites, vouchers, sales, team, routers, branding, billing and messages.</p>
    <p class="small muted">On the free hosting plan, data is wiped when the server restarts. Download a backup every day, and after any big change, and keep it somewhere safe such as Google Drive.</p>
    <a class="btn primary" href="/owner/backup/download" download>Download backup</a>
  </section>
  <section class="card">
    <h2>Restore from a backup</h2>
    <p>Puts everything back exactly as it was when the backup was made. <b>Anything added since then is replaced.</b></p>
    <form id="restore-form" class="stack">
      <label>Backup file<input type="file" id="restore-file" accept=".gz,.json,application/gzip" required></label>
      <label class="check"><input type="checkbox" id="restore-ok" required> I understand this replaces all current data</label>
      <button class="btn reject" id="restore-btn">Restore backup</button>
      <p class="small" id="restore-msg" role="status"></p>
    </form>
  </section>
</div>
<script>
(function(){
  var f = document.getElementById('restore-form'), msg = document.getElementById('restore-msg'), btn = document.getElementById('restore-btn');
  f.addEventListener('submit', function(e){
    e.preventDefault();
    var file = document.getElementById('restore-file').files[0];
    if (!file || !document.getElementById('restore-ok').checked) { msg.textContent = 'Choose a backup file and tick the box first.'; return; }
    btn.disabled = true; msg.textContent = 'Restoring… please keep this page open.';
    fetch('/owner/backup/restore', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file })
      .then(function(r){ return r.json(); })
      .then(function(j){ msg.textContent = j.ok ? j.msg : 'Restore failed: ' + j.error; msg.className = 'small ' + (j.ok ? 'ok-text' : 'bad-text'); btn.disabled = false; })
      .catch(function(){ msg.textContent = 'Restore failed. Check your connection and try again.'; btn.disabled = false; });
  });
})();
</script>`, { flash, pending });
}

function ownerSmsCard(sms, settings) {
  let out = '';
  if (sms && !sms.parsed) out = `<p class="sms-none">That doesn't look like a payment message. Paste the whole text.</p>`;
  else if (sms) {
    const p = sms.parsed, tick = (ok, label, val) => `<li class="${ok === true ? 'ok' : ok === false ? 'bad' : 'na'}"><span aria-hidden="true">${ok === true ? '✓' : ok === false ? '✗' : '–'}</span>${label}: <b>${esc(val)}</b></li>`;
    out = `<p class="small muted sms-read">Read from the message: ${[p.amount != null ? `${p.currency || ''} ${p.amount}` : null, p.txn ? `reference ${p.txn}` : null, p.phone ? `from ${p.phone}` : null].filter(Boolean).map(esc).join(' · ') || 'nothing useful'}</p>`
      + (sms.used ? `<p class="sms-warn">This reference was already confirmed for <b>${esc(sms.used.business)}</b>.</p>` : '')
      + (sms.matches.length ? `<p class="sms-found">✓ Found the payment</p>` + sms.matches.slice(0, 3).map(({ item: r, checks }) => `<article class="sms-match">
        <div class="sms-match-head"><b>${esc(r.business)}</b> · ${r.months} month${r.months > 1 ? 's' : ''} of ${esc(planName(r.plan))}</div>
        <ul class="sms-checks">${tick(checks.txn, 'Reference', r.txn)}${tick(checks.amount, 'Amount', cash(r.currency || settings.currency, r.amount))}${tick(checks.phone, 'Paid from', r.payer_phone)}</ul>
        ${checks.amount === false ? '<p class="sms-warn">The amount in the message is different. Only confirm if you\'re sure.</p>' : ''}
        <form method="post" action="/owner/renewals/${r.id}/approve"><input type="hidden" name="back" value="/owner/billing"><button class="btn approve">Confirm payment</button></form></article>`).join('')
        : sms.used ? '' : '<p class="sms-none">No client payment waiting matches this message.</p>');
  }
  return `<section class="card sms-card" id="sms"><h2>Check a payment text message</h2>
  <p class="small muted">Paste the MoMo or Orange Money message you received from a client. We find the renewal it belongs to.</p>
  <form method="post" action="/owner/billing/sms" class="stack"><label class="sr" for="sms-text">Payment message</label>
    <textarea id="sms-text" name="sms" rows="3" maxlength="2000" required placeholder="Paste the message here">${sms ? esc(sms.text) : ''}</textarea>
    <button class="btn primary">Find the payment</button></form>
  ${out ? `<div class="sms-out" role="status" id="sms-out">${out}</div><script>document.getElementById('sms-out').scrollIntoView({ block: 'center' });</script>` : ''}</section>`;
}
function billing({ payments, income, settings, pending, renewals = [], flash, sms }) {
  return page('Billing', `
<h1>Billing</h1>
${renewals.length || sms ? ownerSmsCard(sms, settings) : ''}
${renewalsPanel(renewals, settings, '/owner/billing')}
<div class="tiles">
  <div class="tile"><span>Income this month</span><b>${cashAll(income.month)}</b></div>
  <div class="tile"><span>Income all time</span><b>${cashAll(income.total)}</b></div>
</div>
<div class="card table-card"><table>
  <thead><tr><th>Date</th><th>Client</th><th>Amount</th><th>Covers</th><th>Note</th></tr></thead>
  <tbody>${payments.map(p => `<tr><td class="small">${fmtDate(p.created_at)}</td><td><a href="/owner/clients/${p.client_id}">${esc(p.business)}</a></td><td>${cash(p.currency || settings.currency, p.amount)}</td><td>${p.days} days</td><td class="small">${esc(p.note || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No client payments recorded yet. Record them on each client\'s page.</td></tr>'}</tbody>
</table></div>`, { pending, flash });
}

module.exports = { login2, security, resetDone, rateNote, cashAll, priceBoth, backupPage, renewalsPanel, duePanel, reminderText, messages, signupCard, featureList, SLUG_SCRIPT, cash, sites, activity, billing, login, dashboard, client, plansPage, signup, signupDone, unavailable, account, upgrade };
