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

function routerEdit({ r, d, cfg, ctx, radius, radiusOn, events, flash, hasLogin, needsR, wizard }) {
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
        <label>Location<input name="location" value="${esc(r.location || '')}" maxlength="80"></label>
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
  ${wizard ? wizardCard(r, wizard) : `<section class="card">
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
