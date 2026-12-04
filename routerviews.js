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
function routerPage({ drivers, current, cfg, radius, portal, host, base, events, flash, radiusOn, hasLogin }) {
  const d = drivers.find(x => x.id === current);
  const ctx = { portal, host, base, radius, s: cfg, ip: radius.ip };
  const field = f => {
    const val = cfg[f.key] ?? f.default ?? '';
    if (f.type === 'select') return `<label>${esc(f.label)}<select name="${f.key}">${f.options.map(([v, l]) => `<option value="${esc(v)}"${String(val) === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>${f.help ? `<small class="muted">${esc(f.help)}</small>` : ''}</label>`;
    if (f.secret) return `<label>${esc(f.label)}<input type="password" name="${f.key}" value="" placeholder="${cfg[f.key] ? '•••••••• (saved, leave empty to keep)' : ''}" autocomplete="new-password">${f.help ? `<small class="muted">${esc(f.help)}</small>` : ''}</label>`;
    return `<label>${esc(f.label)}<input name="${f.key}" value="${esc(val)}" placeholder="${esc(f.placeholder || '')}">${f.help ? `<small class="muted">${esc(f.help)}</small>` : ''}</label>`;
  };
  const needsR = d && d.needsRadiusNow;
  return layout('Router', `
<h1>Router</h1>
<p class="muted lead">Connect your hotspot router or access points so customers go online automatically after entering a voucher code or buying one.</p>
<div class="router-grid">
  <section class="card">
    <h2>1. Your router</h2>
    <form method="post" action="/admin/router" class="stack" id="router-form">
      <div class="router-pick" role="radiogroup" aria-label="Router brand">
        ${drivers.map(x => `<label class="router-opt${x.id === current ? ' on' : ''}"><input type="radio" name="type" value="${x.id}"${x.id === current ? ' checked' : ''}>
          <span><b>${esc(x.name)}</b><small>${x.kind === 'api' ? 'Switched on over the internet' : x.kind === 'browser' ? 'Works on any hosting' : 'Uses RADIUS'}</small></span></label>`).join('')}
      </div>
      ${d && d.fields.length ? `<h3>Settings for ${esc(d.name.split(' (')[0])}</h3>${d.fields.map(field).join('')}` : ''}
      <details class="router-adv"><summary>Advanced</summary>
        <label>Extra router login addresses allowed (comma separated)<input name="allowed_hosts" value="${esc(cfg.allowed_hosts || '')}" placeholder="e.g. hotspot.mysite.com"><small class="muted">Private network addresses (10.x, 192.168.x, …) are always allowed. Codes are never sent anywhere else.</small></label>
      </details>
      <div class="row-btns"><button class="btn primary">Save router</button></div>
    </form>
    ${d && d.test ? `<form method="post" action="/admin/router/test" class="row-btns"><button class="btn">Test connection</button></form>` : ''}
  </section>

  <section class="card">
    <h2>2. Set it up</h2>
    ${d ? `<ol class="router-steps">${d.setup(ctx).map(x => `<li>${x}</li>`).join('')}</ol>
      ${hasLogin ? `<p><a class="btn" href="/admin/router/login.html" download="${d.id === 'pfsense' ? 'captiveportal.html' : 'login.html'}">Download ${d.id === 'pfsense' ? 'portal page' : 'login.html'}</a></p>` : ''}
      <div class="router-copy"><div><span>Your sign-in page</span><code>${esc(portal)}</code></div><div><span>Allow before login (walled garden)</span><code>${esc(host)}</code></div></div>`
      : '<p class="muted">Pick your router brand on the left and save. The exact steps for it appear here.</p>'}
  </section>
</div>

<section class="card${needsR ? ' router-radius-need' : ''}">
  <h2>RADIUS login server</h2>
  <p class="small muted">Routers that use RADIUS ask this system "may this code go online?" each time a customer signs in.</p>
  ${radiusOn ? `<p class="email-state ok">✓ RADIUS is running on this server.</p>`
    : `<div class="email-state off"><p><b>RADIUS isn't running on this hosting.</b> ${needsR ? 'Your router needs it.' : ''}</p><p class="small">Web-only hosting (like Render) can't receive RADIUS. Run this system on a VPS or a PC at the site and set <code>RADIUS_PORT=1812</code>. The other router types work without it.</p></div>`}
  <div class="router-copy">
    <div><span>Server</span><code>${esc(radius.host)}</code></div><div><span>Auth / accounting ports</span><code>${radius.port} / ${radius.port + 1}</code></div>
    <div><span>Shared secret</span><code>${esc(radius.secret)}</code></div><div><span>NAS-Identifier</span><code>${esc(radius.nasId)}</code></div>
  </div>
  <form method="post" action="/admin/router/radius-secret" onsubmit="return confirm('Make a new shared secret? You must then enter it on the router again.')"><button class="btn">New shared secret</button></form>
</section>

<section class="card table-card"><h2>Recent router events</h2><table>
  <thead><tr><th>When</th><th>What</th><th>Details</th></tr></thead>
  <tbody>${events.map(e => `<tr><td class="small">${fmtDate(e.at)}</td><td>${esc(e.action)}</td><td class="small act-detail">${esc(e.detail || '')}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing yet. Events appear when customers sign in through the router.</td></tr>'}</tbody>
</table></section>
<script>document.querySelectorAll('.router-opt input').forEach(function(r){ r.addEventListener('change', function(){ var f = document.getElementById('router-form'); var k = document.createElement('input'); k.type = 'hidden'; k.name = 'switch_only'; k.value = '1'; f.appendChild(k); f.submit(); }); });</script>`, { admin: true, flash });
}

module.exports = { connecting, useOnRouter, failed, routerPage, handoffHtml };
