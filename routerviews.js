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

function routersList({ routers, drivers, radius, radiusOn, events, flash, needRadius, locs }) {
  const dn = id => (drivers.find(d => d.id === id) || { name: id }).name.split(' (')[0];
  return layout('Router', `
<div class="owner-head"><h1>Routers</h1><a class="btn primary" href="/admin/router/new">+ Add router</a></div>
<p class="muted lead">Add each hotspot router or access point controller you use. Customers who connect through them go online automatically after entering or buying a code.</p>
${(() => { const g = new Map(); for (const r of routers) { const n = String(r.location || '').trim(); if (!n) continue; const k = n.toLowerCase(); const e = g.get(k) || { name: n, n: 0 }; e.n++; g.set(k, e); }
  if (!g.size) return ''; return `<p class="rc-locs"><b>Locations:</b> ${[...g.values()].map(e => `<span class="chip">📍 ${esc(e.name)} · ${e.n} router${e.n > 1 ? 's' : ''}</span>`).join(' ')}${locs && locs.limit ? ` <small class="muted">Your plan allows ${locs.limit === 1 ? '1 location' : 'up to ' + locs.limit}.</small>` : ''} <a class="small" href="/admin/reports">Sales by location →</a></p>`; })()}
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

// Location box with the client's existing locations to pick from, and their plan's limit
function locField(value, locs = { names: [], limit: 0 }, optional) {
  const n = locs.names.length, full = locs.limit && n >= locs.limit;
  const hint = locs.limit ? `Your plan: ${locs.limit === 1 ? '1 location' : 'up to ' + locs.limit + ' locations'}, ${n} in use.${full ? ' Pick one of yours, or upgrade to add another.' : ''}`
    : 'Routers with the same location are grouped in your sales reports. Vouchers work at every location.';
  return `<label>Location${optional ? ' (optional)' : ''}<input name="location" list="bh-locs" value="${esc(value || '')}" maxlength="80" placeholder="${n ? esc(locs.names[0]) : 'e.g. Broad Street shop'}" autocomplete="off"><small class="muted">${esc(hint)}</small></label>
    <datalist id="bh-locs">${locs.names.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
}
function routerNew({ drivers, values = {}, error, locs }) {
  return layout('Router', `
<p><a href="/admin/router">← All routers</a></p>
<h1>Add a router</h1>
${error ? `<div class="flash error">${esc(error)}</div>` : ''}
<form method="post" action="/admin/router/new" class="card stack router-new">
  <div class="brand-row">
    <label>Name<input name="name" value="${esc(values.name || '')}" maxlength="60" required placeholder="e.g. Main shop router"></label>
    ${locField(values.location, locs, true)}
  </div>
  <fieldset class="router-pick-fs"><legend>Brand / type</legend>
    <div class="router-pick">${drivers.map(x => `<label class="router-opt${x.id === values.type ? ' on' : ''}"><input type="radio" name="type" value="${x.id}"${x.id === values.type ? ' checked' : ''} required>
      <span><b>${esc(x.name)}</b><small>${kindLabel(x.kind)}</small></span></label>`).join('')}</div>
  </fieldset>
  <div class="row-btns"><button class="btn primary">Add router &amp; continue</button><a class="btn" href="/admin/router">Cancel</a></div>
</form>
<script>document.querySelectorAll('.router-opt input').forEach(function(r){ r.addEventListener('change', function(){ document.querySelectorAll('.router-opt').forEach(function(l){ l.classList.toggle('on', l.contains(document.querySelector('.router-opt input:checked'))); }); }); });</script>`, { admin: true });
}

function routerEdit({ r, d, cfg, ctx, radius, radiusOn, events, flash, hasLogin, needsR, wizard, guide, locs }) {
  const field = f => f.showIf ? field({ ...f, showIf: null }).replace('<label', `<label data-show-if="${esc(f.showIf[0])}=${esc(f.showIf[1])}"`) : fieldHtml(f);
  const fieldHtml = f => {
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
        ${locField(r.location, locs)}
      </div>
      ${d.fields.map(field).join('')}
      ${needsR ? `<label>NAS-Identifier (RADIUS)<input name="nas_id" value="${esc(r.nas_id || '')}" maxlength="40" pattern="[A-Za-z0-9._-]{3,40}"><small class="muted">The name this router sends to the RADIUS server. Set the same on the router.</small></label>` : `<input type="hidden" name="nas_id" value="${esc(r.nas_id || '')}">`}
      <label>Notes (optional)<textarea name="notes" rows="2" maxlength="500" placeholder="e.g. model, serial number, admin login location">${esc(r.notes || '')}</textarea></label>
      <details class="router-adv"><summary>Advanced</summary>
        <label>Extra router login addresses allowed (comma separated)<input name="allowed_hosts" value="${esc(cfg.allowed_hosts || '')}" placeholder="e.g. hotspot.mysite.com"><small class="muted">Private network addresses (10.x, 192.168.x, …) are always allowed. Codes are never sent anywhere else.</small></label>
      </details>
      <div class="row-btns"><button class="btn primary">Save router</button></div>
    </form>
    <script>(function(){ var els = document.querySelectorAll('[data-show-if]'); if (!els.length) return;
      function upd(){ els.forEach(function(e){ var p = e.getAttribute('data-show-if').split('='), s = document.querySelector('select[name="' + p[0] + '"]'); e.hidden = !!s && s.value !== p[1]; }); }
      document.querySelectorAll('select').forEach(function(s){ s.addEventListener('change', upd); }); upd(); })();</script>
    <div class="row-btns">
      ${d.test ? `<form method="post" action="/admin/router/${r.id}/test"><button class="btn">Test connection</button></form>` : ''}
      <form method="post" action="/admin/router/${r.id}/toggle"><button class="btn">${r.active ? 'Switch off' : 'Switch on'}</button></form>
      <form method="post" action="/admin/router/${r.id}/delete" onsubmit="return confirm('Remove ${esc(r.name)}? Customers coming through it will no longer be switched on.')"><button class="btn reject">Remove</button></form>
    </div>
  </section>
  ${wizard ? wizardCard(r, wizard) : guide ? guideCard(r, guide) : `<section class="card">
    <h2>2. Set it up</h2>
    <div class="router-copy"><div><span>This router's sign-in page</span><code>${esc(ctx.portal)}</code></div><div><span>Allow before login (walled garden)</span><code>${esc(ctx.host)}</code></div></div>
    <ol class="router-steps">${d.setup(ctx).map(x => `<li>${x}</li>`).join('')}</ol>
    ${hasLogin ? `<p><a class="btn" href="/admin/router/${r.id}/login.html" download="${d.id === 'pfsense' ? 'captiveportal.html' : 'login.html'}">Download ${d.id === 'pfsense' ? 'portal page' : 'login.html'}</a></p>` : ''}
  </section>`}
</div>
${needsR ? radiusBox({ radius, radiusOn, need: true, showSecretBtn: false }) : ''}
${eventsTable(events)}`, { admin: true, flash });
}

// MikroTik "fetch" mode: three steps and a live status light
function statusPill(st) {
  const label = st.state === 'ok' ? `Connected · ${st.codes} code${st.codes === 1 ? '' : 's'} on the router · ${st.online} online` : st.state === 'down' ? 'Not in touch' : 'Waiting for the router';
  return `<div class="sync-status is-${st.state}" id="sync-status" role="status"><span class="sync-dot" aria-hidden="true"></span><div><b>${esc(label)}</b><small>${esc(st.text)}</small></div></div>`;
}
function wizardCard(r, w) {
  const o = w.opts, sel = (k, v) => o.kind === v ? ' checked' : '';
  const qs = `kind=${encodeURIComponent(o.kind)}&lan=${encodeURIComponent(o.lan)}&wan=${encodeURIComponent(o.wan)}&network=${encodeURIComponent(o.network)}`;
  return `<section class="card wiz-card" id="setup">
    <h2>2. Set it up</h2>
    ${statusPill(w.status)}
    <ol class="wiz">
      <li><b>Tell us about your router</b>
        <form method="get" action="/admin/router/${r.id}#setup" class="stack wiz-form">
          <div class="wiz-kind"><label class="check"><input type="radio" name="kind" value="new"${sel('kind', 'new')}> New router: set up the hotspot for me</label>
          <label class="check"><input type="radio" name="kind" value="existing"${sel('kind', 'existing')}> It already has a hotspot</label></div>
          <div class="brand-row wiz-new">
            <label>Port or bridge for customer WiFi<input name="lan" value="${esc(o.lan)}" maxlength="40" placeholder="bridge"><small class="muted">Usually <code>bridge</code>, or <code>wlan1</code>.</small></label>
            <label>Internet port (to Starlink)<input name="wan" value="${esc(o.wan)}" maxlength="40" placeholder="ether1"><small class="muted">Usually <code>ether1</code>.</small></label>
          </div>
          <label class="wiz-new">Customer network<input name="network" value="${esc(o.network)}" maxlength="20" placeholder="10.5.50.0/24"><small class="muted">Leave as it is unless you know you need another range.</small></label>
          <button class="btn">Update the script</button>
        </form></li>
      <li><b>Copy the setup script</b>
        ${w.error ? `<div class="flash error">${esc(w.error)}</div>` : `<textarea class="wiz-script" id="wiz-script" rows="8" readonly spellcheck="false" aria-label="Setup script">${esc(w.script)}</textarea>
        <div class="row-btns"><button type="button" class="btn primary" id="wiz-copy">Copy script</button><a class="btn" href="/admin/router/${r.id}/setup.rsc?${qs}&amp;download=1">Download .rsc</a></div>`}</li>
      <li><b>Paste it into the router</b><p>Open <b>WinBox</b> and connect to the router. Click <b>New Terminal</b>, right-click inside it and choose <b>Paste</b>, then press <b>Enter</b>. It takes about a minute.</p></li>
      <li><b>Check the light above</b><p>Within a minute it turns green. Then connect a phone to the WiFi: the Blue Hub sign-in page opens by itself.</p></li>
    </ol>
    <details class="router-adv"><summary>Problems?</summary>
      <p class="small">Light stays grey: check the router has internet (in the terminal, run <code>/ping 8.8.8.8</code>). Make sure the router's clock is right (<b>System → Clock</b>), as secure downloads fail when it's wrong.</p>
      <p class="small">If you think someone has seen the script, make a new key. The old script stops working.</p>
      <form method="post" action="/admin/router/${r.id}/sync-key" onsubmit="return confirm('Make a new key? You will need to run the new setup script on the router.')"><button class="btn reject">Make a new key</button></form>
    </details>
    <script>(function(){
      var b = document.getElementById('wiz-copy'), t = document.getElementById('wiz-script');
      if (b && t) b.addEventListener('click', function(){ t.select(); var done = function(){ b.textContent = 'Copied ✓'; setTimeout(function(){ b.textContent = 'Copy script'; }, 2500); };
        if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(done, function(){ document.execCommand('copy'); done(); }); else { document.execCommand('copy'); done(); } });
      var kinds = document.querySelectorAll('.wiz-kind input'), news = document.querySelectorAll('.wiz-new');
      function show(){ var n = document.querySelector('.wiz-kind input:checked').value === 'new'; news.forEach(function(e){ e.hidden = !n; }); }
      kinds.forEach(function(k){ k.addEventListener('change', show); }); show();
      var box = document.getElementById('sync-status');
      setInterval(function(){ fetch('/admin/router/${r.id}/status.json', { credentials: 'same-origin' }).then(function(r){ return r.json(); }).then(function(s){
        box.className = 'sync-status is-' + s.state;
        box.querySelector('b').textContent = s.state === 'ok' ? 'Connected · ' + s.codes + ' code' + (s.codes === 1 ? '' : 's') + ' on the router · ' + s.online + ' online' : s.state === 'down' ? 'Not in touch' : 'Waiting for the router';
        box.querySelector('small').textContent = s.text; }).catch(function(){}); }, 15000);
    })();</script>
  </section>`;
}
// ---------- Omada and UniFi: guided setup ----------
// A value with a Copy button next to it
const copyVal = (label, v) => `<div class="cp-row"><span>${esc(label)}</span><code>${esc(v)}</code><button type="button" class="btn cp-btn" data-copy="${esc(v)}">Copy</button></div>`;
const setting = (label, v) => `<div class="cp-row"><span>${esc(label)}</span><b>${v}</b></div>`;
const step = (n, title, body, done) => `<li class="gw-step" data-step="${n}"><div class="gw-head"><b>${title}</b>${done ? '<span class="badge active">Done</span>' : ''}</div>${body}</li>`;
const STARLINK_NOTE = `<p class="gw-warn"><b>Starlink note:</b> Starlink doesn't let the internet reach devices at your site. A controller on your own premises (OC200, OC300, Cloud Key, or software on a PC) can't be reached by Blue Hub there. Use the cloud version of the controller, or a MikroTik router, which needs nothing like this.</p>`;
function guideOmada(r, g) {
  const c = g.ctx, sv = g.saved;
  return [
    step(1, 'Find your Omada controller', `<p>Sign in to your Omada controller in a web browser. Copy the whole address from the browser's address bar and paste it here. We'll fill in the controller address and ID for you.</p>
      <div class="gw-paste"><input id="gw-addr" placeholder="https://…:8043/8d3e1b9c2f…/#dashboard" inputmode="url" autocomplete="off"><button type="button" class="btn primary" id="gw-fill">Fill in for me</button></div>
      <p class="small gw-msg" id="gw-msg" role="status"></p>${STARLINK_NOTE}`, sv.controller_url && sv.controller_id),
    step(2, 'Create a hotspot operator', `<p>In the controller go to <b>Hotspot Manager → Operators → Add</b> (top-right menu). Give it access to this site.</p>
      ${copyVal('Username', 'bluehub')}
      <p>Choose a password, or <button type="button" class="link" id="gw-pw">suggest one for me</button>. Type the same username and password into the form on this page and press <b>Save router</b>.</p>
      <p class="gw-pwshow" id="gw-pwshow" hidden></p>`, sv.operator_user && sv.operator_pass),
    step(3, 'Create the portal', `<p>Go to <b>Site Settings → Authentication → Portal → Create New Portal</b> and set:</p>
      <div class="cp-list">${copyVal('Portal Name', 'Blue Hub')}${setting('SSID &amp; Network', 'your customer WiFi')}${setting('Authentication Type', 'External Portal Server')}${copyVal('Custom Portal Server', c.portal)}${setting('Landing Page', 'The Original URL')}</div>
      <p>Press <b>Apply</b>.</p>`),
    step(4, 'Let customers reach the sign-in page', `<p>In the same portal, open <b>Access Control → Pre-Authentication Access</b>, switch it on and add:</p>
      <div class="cp-list">${setting('Type', 'URL')}${copyVal('URL', 'https://' + c.host)}</div>
      <p class="small muted">This lets customers open the Blue Hub page and pay by MoMo before they're online.</p>`),
    step(5, 'Test it', `<p>Press <b>Test connection</b> on this page. When the light turns green, connect a phone to the WiFi: the Blue Hub page opens. Enter a code to check it lets you online.</p>
      <p class="small muted">Menu names can differ a little between Omada versions. If something doesn't match, look for the same words nearby.</p>`, g.status.state === 'ok'),
  ].join('');
}
function guideUnifi(r, g) {
  const c = g.ctx, sv = g.saved;
  return [
    step(1, 'Find your UniFi console', `<p>Open UniFi Network in a web browser. Copy the whole address from the address bar and paste it here. We'll fill in the address, type and site for you.</p>
      <div class="gw-paste"><input id="gw-addr" placeholder="https://unifi.example.com/network/default/dashboard" inputmode="url" autocomplete="off"><button type="button" class="btn primary" id="gw-fill">Fill in for me</button></div>
      <p class="small gw-msg" id="gw-msg" role="status"></p>${STARLINK_NOTE}`, sv.controller_url),
    step(2, 'Create an API key', `<p>In UniFi go to <b>Settings → Control Plane → Integrations → Create API Key</b>. Name it:</p>${copyVal('Name', 'Blue Hub')}
      <p>Copy the key it shows (it's only shown once), paste it into <b>API key</b> on this page, then press <b>Save router</b>.</p>`, sv.api_key || (sv.admin_user && sv.admin_pass)),
    step(3, 'Turn on the guest portal', `<p>Go to <b>Settings → WiFi</b>, open your customer WiFi and turn on <b>Hotspot Portal</b> (or <b>Guest Hotspot</b>). Then in <b>Hotspot Manager → Settings</b> (or <b>Insights → Hotspot</b>) choose <b>External Portal Server</b>.</p>
      ${c.ip ? `<div class="cp-list">${copyVal('Portal server IP', c.ip)}</div>`
      : `<p class="gw-warn"><b>Not possible yet:</b> UniFi only accepts an IP address for the portal server, and Blue Hub's current hosting doesn't have a fixed one. This step works once Blue Hub runs on a server with a fixed IP. Until then, use a MikroTik or Omada router for this site.</p>`}`),
    step(4, 'Let customers reach the sign-in page', `<p>In the hotspot settings under <b>Pre-Authorization Allowances</b>, add:</p><div class="cp-list">${copyVal('Address', c.host)}</div>`),
    step(5, 'Test it', `<p>Press <b>Test connection</b> on this page. When the light turns green, connect a phone to the WiFi and try a code.</p>
      <p class="small muted">Menu names differ between UniFi versions. If something doesn't match, look for the same words nearby.</p>`, g.status.state === 'ok'),
  ].join('');
}
function guideCard(r, g) {
  return `<section class="card wiz-card gw-card" id="setup">
    <h2>2. Set it up, step by step</h2>
    ${statusPill2(g.status)}
    <ol class="wiz gw">${g.brand === 'omada' ? guideOmada(r, g) : guideUnifi(r, g)}</ol>
    <script>(function(){
      document.querySelectorAll('.cp-btn').forEach(function(b){ b.addEventListener('click', function(){ var v = b.getAttribute('data-copy'), done = function(){ b.textContent = 'Copied ✓'; setTimeout(function(){ b.textContent = 'Copy'; }, 2000); };
        if (navigator.clipboard) navigator.clipboard.writeText(v).then(done, done); else done(); }); });
      var form = document.querySelector('form[action="/admin/router/${r.id}"]');
      function put(name, val){ var el = form && form.querySelector('[name="' + name + '"]'); if (!el || val == null) return false; el.value = val; el.classList.add('gw-filled'); return true; }
      var fill = document.getElementById('gw-fill'), msg = document.getElementById('gw-msg');
      if (fill) fill.addEventListener('click', function(){
        var raw = document.getElementById('gw-addr').value.trim(), u;
        try { u = new URL(/^https?:\\/\\//i.test(raw) ? raw : 'https://' + raw); } catch (e) { msg.textContent = "That doesn't look like a web address. Copy it from the browser's address bar."; msg.className = 'small gw-msg bad'; return; }
        var parts = u.pathname.split('/').filter(Boolean), got = [];
        ${g.brand === 'omada' ? `put('controller_url', u.origin); got.push('address');
        var id = parts.find(function(p){ return /^[0-9a-f]{16,40}$/i.test(p); });
        if (id) { put('controller_id', id); got.push('controller ID'); }`
        : `put('controller_url', u.origin); got.push('address');
        put('controller_type', u.port === '8443' ? 'legacy' : 'unifios'); got.push('type');
        var i = parts.indexOf('site') >= 0 ? parts.indexOf('site') : parts.indexOf('network');
        if (i >= 0 && parts[i + 1] && !/^(dashboard|devices|clients|settings)$/.test(parts[i + 1])) { put('site', parts[i + 1]); got.push('site'); }`}
        msg.className = 'small gw-msg ok';
        msg.textContent = 'Filled in: ' + got.join(', ') + '.' + (${g.brand === 'omada'} && got.indexOf('controller ID') < 0 ? ' No controller ID in that address: open the controller dashboard and copy the address again.' : '') + ' Now press Save router.';
        var f = form.querySelector('.gw-filled'); if (f) f.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      var pw = document.getElementById('gw-pw');
      if (pw) pw.addEventListener('click', function(){ var a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = new Uint8Array(14), out = ''; crypto.getRandomValues(b); for (var i = 0; i < b.length; i++) out += a[b[i] % a.length];
        put('operator_user', 'bluehub'); put('operator_pass', out);
        var s = document.getElementById('gw-pwshow'); s.hidden = false; s.innerHTML = 'Password: <code></code> <button type="button" class="btn cp-btn">Copy</button> (also filled into the form; press Save router)';
        s.querySelector('code').textContent = out; var cb = s.querySelector('button'); cb.addEventListener('click', function(){ if (navigator.clipboard) navigator.clipboard.writeText(out); cb.textContent = 'Copied ✓'; }); });
      var box = document.getElementById('sync-status');
      setInterval(function(){ fetch('/admin/router/${r.id}/status.json', { credentials: 'same-origin' }).then(function(r){ return r.json(); }).then(function(s){
        box.className = 'sync-status is-' + s.state; box.querySelector('b').textContent = s.label; box.querySelector('small').textContent = s.text; }).catch(function(){}); }, 15000);
    })();</script>
  </section>`;
}
const statusPill2 = st => `<div class="sync-status is-${st.state}" id="sync-status" role="status"><span class="sync-dot" aria-hidden="true"></span><div><b>${esc(st.label)}</b><small>${esc(st.text)}</small></div></div>`;
// A code bought a moment ago hasn't reached the router yet: wait and try again by itself
function waitSync({ code }) {
  return layout('Almost ready', `
<div class="v-card">
  <img class="v-logo" src="${V.brand.url('logo.png')}" alt="">
  <h1 class="v-title">ALMOST READY</h1>
  <p class="v-sub">Your code is on its way to the WiFi. This takes up to a minute.</p>
  <div class="v-timer" id="wait-n">30</div>
  <p class="v-small">Code <code>${esc(code)}</code>. Keep this page open; we'll connect you automatically.</p>
  <form method="post" action="/redeem" id="wait-form"><input type="hidden" name="code" value="${esc(code)}"><button class="v-btn">TRY NOW</button></form>
</div>
<script>(function(){ var n = 30, el = document.getElementById('wait-n'); var t = setInterval(function(){ n--; el.textContent = n; if (n <= 0) { clearInterval(t); document.getElementById('wait-form').submit(); } }, 1000); })();</script>`, { bodyClass: 'voucher' });
}

module.exports = { waitSync, connecting, useOnRouter, failed, handoffHtml, routersList, routerNew, routerEdit };
