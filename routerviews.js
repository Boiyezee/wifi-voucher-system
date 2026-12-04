// Admin "Router" page and the customer pages shown while handing a customer back to their router.
const V = require('./views');
const { esc, layout, fmtDate } = V;

// ---------- customer side ----------
function handoffHtml(result) {
  if (result.kind === 'form') {
    return `<form id="rl" method="post" action="${esc(result.action)}">${Object.entries(result.fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}
      <button class="v-btn">START BROWSING</button></form>
      <script>setTimeout(function(){ document.getElementById('rl').submit(); }, 1200)</script>`;
  }
  if (result.kind === 'redirect') return `<a class="v-btn" id="rl" href="${esc(result.url)}">START BROWSING</a><script>setTimeout(function(){ location.href = document.getElementById('rl').href; }, 1200)</script>`;
  return '';
}
function connecting({ voucher, result }) {
  return layout('Connecting', `
<div class="v-card">
  <img class="v-logo" src="${V.brand.url('logo.png')}" alt="">
  <h1 class="v-title">CONNECTING…</h1>
  <p class="v-sub">Code accepted. Switching on your internet for <b>${esc(voucher.plan_name)}</b>.</p>
  <p class="v-small">Code <code>${esc(voucher.code)}</code> · keep it to reconnect</p>
  ${handoffHtml(result)}
</div>`, { bodyClass: 'voucher' });
}
function useOnRouter({ voucher }) {
  return layout('Your code', `
<div class="v-card">
  <img class="v-logo" src="${V.brand.url('logo.png')}" alt="">
  <h1 class="v-title">CODE READY</h1>
  <p class="v-sub">Enter this on the WiFi login page as both <b>username</b> and <b>password</b>:</p>
  <div class="v-timer">${esc(voucher.code)}</div>
  <p class="v-small">${esc(voucher.plan_name)}. The time starts when you first sign in.</p>
</div>`, { bodyClass: 'voucher' });
}
function failed({ message, code }) {
  return layout('Not connected', `
<div class="v-card">
  <img class="v-logo" src="${V.brand.url('logo.png')}" alt="">
  <h1 class="v-title">NOT CONNECTED YET</h1>
  <div class="v-error">${esc(message)}</div>
  <p class="v-sub">Your code${code ? ` <b>${esc(code)}</b>` : ''} has not been used, so you can try again. If it keeps happening, please contact us on <b>${esc(V.CONTACT_LOCAL)}</b>.</p>
  <a class="v-btn" href="/">TRY AGAIN</a>
</div>`, { bodyClass: 'voucher' });
}

// ---------- admin ----------
const kindLabel = k => k === 'api' ? 'Switched on over the internet' : k === 'browser' ? 'Works on any hosting' : 'Uses RADIUS';
const ago = iso => { if (!iso) return 'Not seen yet'; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
function radiusBox({ radius, radiusOn, need, showSecretBtn = true }) {
  return `<section class="card${need ? ' router-radius-need' : ''}">
  <h2>RADIUS login server</h2>
  <p class="small muted">Routers that use RADIUS ask this system "may this code go online?" each time a customer signs in.</p>
  ${radiusOn ? `<p class="email-state ok">✓ RADIUS is running on this server.</p>`
    : `<div class="email-state off"><p><b>RADIUS isn't running on this hosting.</b> ${need ? 'A router below needs it.' : ''}</p><p class="small">Web-only hosting (like Render) can't receive RADIUS. Run this system on a VPS or a PC at the site and set <code>RADIUS_PORT=1812</code>. Routers that don't use RADIUS work without it.</p></div>`}
  <div class="router-copy">
    <div><span>Server</span><code>${esc(radius.host)}</code></div><div><span>Auth / accounting ports</span><code>${radius.port} / ${radius.port + 1}</code></div>
    <div><span>Shared secret (all your routers)</span><code>${esc(radius.secret)}</code></div>
  </div>
  ${showSecretBtn ? `<form method="post" action="/admin/router/radius-secret" onsubmit="return confirm('Make a new shared secret? You must then enter it on every RADIUS router again.')"><button class="btn">New shared secret</button></form>` : ''}
</section>`;
}
const eventsTable = events => `<section class="card table-card"><h2>Recent router events</h2><table>
  <thead><tr><th>When</th><th>What</th><th>Details</th></tr></thead>
  <tbody>${events.map(e => `<tr><td class="small">${fmtDate(e.at)}</td><td>${esc(e.action)}</td><td class="small act-detail">${esc(e.detail || '')}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing yet. Events appear when customers sign in through a router.</td></tr>'}</tbody>
</table></section>`;

function routersList({ routers, drivers, radius, radiusOn, events, flash, needRadius }) {
  const dn = id => (drivers.find(d => d.id === id) || { name: id }).name.split(' (')[0];
  return layout('Router', `
<div class="owner-head"><h1>Routers</h1><a class="btn primary" href="/admin/router/new">+ Add router</a></div>
<p class="muted lead">Add each hotspot router or access point controller you use. Customers who connect through them go online automatically after entering or buying a code.</p>
${routers.length ? `<div class="router-list">${routers.map(r => `<article class="router-card${r.active ? '' : ' off'}">
  <div class="rc-head"><span class="rc-ico" aria-hidden="true">📶</span><div><b>${esc(r.name)}</b><small>${esc(dn(r.type))}${r.location ? ' · ' + esc(r.location) : ''}</small></div>${r.active ? '<span class="badge active">on</span>' : '<span class="badge expired">off</span>'}</div>
  <dl class="rc-meta"><div><dt>Last activity</dt><dd>${esc(ago(r.last_seen_at))}</dd></div><div><dt>NAS-Identifier</dt><dd><code>${esc(r.nas_id || '—')}</code></dd></div></dl>
  ${r.last_event ? `<p class="small muted rc-ev">${esc(r.last_event)}</p>` : ''}
  <div class="rc-actions"><a class="btn" href="/admin/router/${r.id}">Settings &amp; setup</a></div>
</article>`).join('')}</div>`
  : `<section class="card router-empty"><h2>No routers yet</h2><p class="muted">Add your first router. You'll pick the brand, give it a name, enter its connection details, and get step-by-step setup instructions with your exact addresses.</p><a class="btn primary" href="/admin/router/new">+ Add router</a></section>`}
${radiusBox({ radius, radiusOn, need: needRadius })}
${eventsTable(events)}`, { admin: true, flash });
}

function routerNew({ drivers, values = {}, error }) {
  return layout('Router', `
<p><a href="/admin/router">← All routers</a></p>
<h1>Add a router</h1>
${error ? `<div class="flash error">${esc(error)}</div>` : ''}
<form method="post" action="/admin/router/new" class="card stack router-new">
  <div class="brand-row">
    <label>Name<input name="name" value="${esc(values.name || '')}" maxlength="60" required placeholder="e.g. Main shop router"></label>
    <label>Location (optional)<input name="location" value="${esc(values.location || '')}" maxlength="80" placeholder="e.g. Broad Street, Monrovia"></label>
  </div>
  <fieldset class="router-pick-fs"><legend>Brand / type</legend>
    <div class="router-pick">${drivers.map(x => `<label class="router-opt${x.id === values.type ? ' on' : ''}"><input type="radio" name="type" value="${x.id}"${x.id === values.type ? ' checked' : ''} required>
      <span><b>${esc(x.name)}</b><small>${kindLabel(x.kind)}</small></span></label>`).join('')}</div>
  </fieldset>
  <div class="row-btns"><button class="btn primary">Add router &amp; continue</button><a class="btn" href="/admin/router">Cancel</a></div>
</form>
<script>document.querySelectorAll('.router-opt input').forEach(function(r){ r.addEventListener('change', function(){ document.querySelectorAll('.router-opt').forEach(function(l){ l.classList.toggle('on', l.contains(document.querySelector('.router-opt input:checked'))); }); }); });</script>`, { admin: true });
}

function routerEdit({ r, d, cfg, ctx, radius, radiusOn, events, flash, hasLogin, needsR }) {
  const field = f => {
    const val = cfg[f.key] ?? f.default ?? '';
    const help = f.help ? `<small class="muted">${esc(f.help)}</small>` : '';
    if (f.type === 'select') return `<label>${esc(f.label)}<select name="${f.key}">${f.options.map(([v, l]) => `<option value="${esc(v)}"${String(val) === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>${help}</label>`;
    if (f.secret) return `<label>${esc(f.label)}<input type="password" name="${f.key}" value="" placeholder="${cfg[f.key] ? '•••••••• (saved, leave empty to keep)' : ''}" autocomplete="new-password">${help}</label>`;
    return `<label><span>${esc(f.label)}${f.required ? ' <span class="req">*</span>' : ''}</span><input name="${f.key}" value="${esc(val)}" placeholder="${esc(f.placeholder || '')}">${help}</label>`;
  };
  return layout('Router', `
<p><a href="/admin/router">← All routers</a></p>
<div class="owner-head"><h1>${esc(r.name)}</h1>${r.active ? '<span class="badge active">on</span>' : '<span class="badge expired">off</span>'}</div>
<p class="muted">${esc(d.name)}${r.location ? ' · ' + esc(r.location) : ''}</p>
<div class="router-grid">
  <section class="card">
    <h2>1. Router information</h2>
    <form method="post" action="/admin/router/${r.id}" class="stack">
      <div class="brand-row">
        <label>Name<input name="name" value="${esc(r.name)}" maxlength="60" required></label>
        <label>Location<input name="location" value="${esc(r.location || '')}" maxlength="80"></label>
      </div>
      ${d.fields.map(field).join('')}
      <label>NAS-Identifier (RADIUS)<input name="nas_id" value="${esc(r.nas_id || '')}" maxlength="40" pattern="[A-Za-z0-9._-]{3,40}"><small class="muted">The name this router sends to the RADIUS server. Set the same on the router.</small></label>
      <label>Notes (optional)<textarea name="notes" rows="2" maxlength="500" placeholder="e.g. model, serial number, admin login location">${esc(r.notes || '')}</textarea></label>
      <details class="router-adv"><summary>Advanced</summary>
        <label>Extra router login addresses allowed (comma separated)<input name="allowed_hosts" value="${esc(cfg.allowed_hosts || '')}" placeholder="e.g. hotspot.mysite.com"><small class="muted">Private network addresses (10.x, 192.168.x, …) are always allowed. Codes are never sent anywhere else.</small></label>
      </details>
      <div class="row-btns"><button class="btn primary">Save router</button></div>
    </form>
    <div class="row-btns">
      ${d.test ? `<form method="post" action="/admin/router/${r.id}/test"><button class="btn">Test connection</button></form>` : ''}
      <form method="post" action="/admin/router/${r.id}/toggle"><button class="btn">${r.active ? 'Switch off' : 'Switch on'}</button></form>
      <form method="post" action="/admin/router/${r.id}/delete" onsubmit="return confirm('Remove ${esc(r.name)}? Customers coming through it will no longer be switched on.')"><button class="btn reject">Remove</button></form>
    </div>
  </section>
  <section class="card">
    <h2>2. Set it up</h2>
    <div class="router-copy"><div><span>This router's sign-in page</span><code>${esc(ctx.portal)}</code></div><div><span>Allow before login (walled garden)</span><code>${esc(ctx.host)}</code></div></div>
    <ol class="router-steps">${d.setup(ctx).map(x => `<li>${x}</li>`).join('')}</ol>
    ${hasLogin ? `<p><a class="btn" href="/admin/router/${r.id}/login.html" download="${d.id === 'pfsense' ? 'captiveportal.html' : 'login.html'}">Download ${d.id === 'pfsense' ? 'portal page' : 'login.html'}</a></p>` : ''}
  </section>
</div>
${needsR ? radiusBox({ radius, radiusOn, need: true, showSecretBtn: false }) : ''}
${eventsTable(events)}`, { admin: true, flash });
}

module.exports = { connecting, useOnRouter, failed, handoffHtml, routersList, routerNew, routerEdit };
