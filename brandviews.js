// Admin "Branding" page: name, currency, contact, colours, logo and background.
const V = require('./views');
const { esc, layout } = V;

const PRESETS = [
  ['Blue Hub', '#020560', '#ffcc00'], ['Forest', '#0b4d2c', '#f5c542'], ['Royal', '#3b0a63', '#ffb703'],
  ['Crimson', '#7a0c1e', '#ffd166'], ['Ocean', '#064e5a', '#ffd60a'], ['Charcoal', '#1f2937', '#22d3ee'],
  ['Lime', '#1e293b', '#a3e635'], ['Midnight', '#0f172a', '#38bdf8'], ['Emerald', '#065f46', '#fde047'], ['Sunset', '#7c2d12', '#fdba74'],
  ['Plum', '#581c87', '#f0abfc'], ['Ruby', '#9f1239', '#fecdd3'], ['Teal', '#134e4a', '#5eead4'], ['Cocoa', '#3e2723', '#ffb74d'],
  ['Coral', '#1e3a8a', '#fca5a5'], ['Olive', '#3f6212', '#fef08a'], ['Indigo', '#312e81', '#fbbf24'], ['Wine', '#4c0519', '#f9a8d4'],
  ['Deep Sea', '#0c4a6e', '#fde68a'], ['Onyx', '#111111', '#fbbf24'], ['Mint', '#14532d', '#86efac'], ['Lone Star', '#002868', '#ffd700'],
];   // every pair passes the readability check (white on main ≥ 4.5, main on accent ≥ 4.5)

function adminBranding({ b, warnings, hasLogo, hasBg, envDefaults, flash, canColours = true, canLogo = true }) {
  const lock = what => `<p class="brand-lock">🔒 ${what} isn't included in your plan. See <a href="/admin/account">Account</a> to upgrade.</p>`;
  return layout('Branding', `
<h1>Branding</h1>
<p class="muted lead">Change the business name, colours, logo and background for the whole site, including the customer pages, the installed app, the QR code and the loading screen. Changes go live straight away; customers see them the next time a page loads.</p>
<div class="brand-grid">
  <section class="card">
    <h2>Business details &amp; colours</h2>
    <form method="post" action="/admin/branding" class="stack brand-form" id="brand-form">
      <label>Business name<input name="name" value="${esc(b.name)}" maxlength="40" required></label>
      <div class="brand-row">
        <label>Currency<input name="currency" value="${esc(b.currency)}" maxlength="5" required autocapitalize="characters"></label>
        <label>Phone number for calls (shown)<input name="contact_local" value="${esc(b.contact_local)}" maxlength="16" inputmode="tel" placeholder="0555589512"></label>
      </div>
      <label>WhatsApp number with country code (can be a different number)<input name="contact_intl" value="${esc(b.contact_intl)}" maxlength="15" inputmode="numeric" placeholder="231880220132"></label>
      ${canColours ? '' : `<input type="hidden" name="primary" value="${esc(b.primary)}"><input type="hidden" name="accent" value="${esc(b.accent)}">`}
      <fieldset class="brand-colours"${canColours ? '' : ' disabled'}>
        <legend>Colours</legend>${canColours ? '' : lock('Custom colours')}
        <div class="brand-presets" role="group" aria-label="Ready-made colour pairs">
          ${PRESETS.map(([n, p, a]) => `<button type="button" class="brand-preset" data-p="${p}" data-a="${a}" title="${n}" aria-label="${n} colours"><span style="background:${p}"></span><span style="background:${a}"></span><small>${n}</small></button>`).join('')}
        </div>
        <div class="brand-row">
          <label>Main colour<span class="brand-pick"><input type="color" name="primary" value="${esc(b.primary)}" aria-label="Main colour"><input class="brand-hex" data-for="primary" value="${esc(b.primary)}" maxlength="7" aria-label="Main colour hex"></span><small class="muted">Cards, headers, text on buttons</small></label>
          <label>Accent colour<span class="brand-pick"><input type="color" name="accent" value="${esc(b.accent)}" aria-label="Accent colour"><input class="brand-hex" data-for="accent" value="${esc(b.accent)}" maxlength="7" aria-label="Accent colour hex"></span><small class="muted">Buttons, highlights, timers</small></label>
        </div>
        <div class="brand-warn" role="status" aria-live="polite">${warnings.map(w => `<p>⚠ ${esc(w)}</p>`).join('')}</div>
      </fieldset>
      <div class="brand-actions">
        <button class="btn primary">Save details &amp; colours</button>
      </div>
    </form>
    <form method="post" action="/admin/branding/reset" onsubmit="return confirm('Put the name, currency, contact and colours back to the defaults (${esc(envDefaults.name)})?')"><button class="btn brand-reset">Reset to defaults</button></form>
  </section>

  <section class="card brand-preview-card">
    <h2>Preview</h2>
    <div class="brand-preview" id="brand-preview" style="--p:${esc(b.primary)};--a:${esc(b.accent)};background-image:linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.2)),url('${V.brand.url('bg.jpg')}')">
      <div class="bp-card">
        <img src="${V.brand.url('logo.png')}" alt="" class="bp-logo" id="bp-logo">
        <div class="bp-title">SIGN IN</div>
        <div class="bp-sub">Enter your <span id="bp-name">${esc(b.name)}</span> voucher code</div>
        <div class="bp-input">voucher code</div>
        <div class="bp-link">Check my remaining time</div>
        <div class="bp-btn">ENTER</div>
      </div>
      <div class="bp-buy">BUY WITH MOBILE MONEY</div>
      <div class="bp-prices"><div class="bp-h">PRICES</div><div class="bp-price"><span>24 Hours</span><b><span id="bp-cur">${esc(b.currency)}</span> 150</b></div></div>
    </div>
  </section>

  <section class="card">
    <h2>Logo</h2>
    <div class="brand-media">
      <img src="${V.brand.url('logo.png')}" alt="Current logo" class="brand-logo-now">
      <div>
        <p class="small muted">A square PNG with a transparent background works best (at least 512×512). The app icons, iPhone icon and the logo in the middle of the QR code are made from it automatically.</p>
        ${canLogo ? '' : lock('Your own logo')}
        <input type="file" id="logo-file"${canLogo ? '' : ' disabled'} accept="image/png,image/jpeg" aria-label="Choose a logo image">
        <div class="brand-upload-row"><button type="button" class="btn primary" id="logo-upload" disabled>Upload logo</button>
        ${hasLogo ? `<form method="post" action="/admin/branding/reset-images" onsubmit="return confirm('Go back to the built-in logo?')"><input type="hidden" name="which" value="logo"><button class="btn">Use built-in logo</button></form>` : ''}</div>
        <p class="small brand-msg" id="logo-msg" role="status" aria-live="polite"></p>
      </div>
    </div>
  </section>

  <section class="card">
    <h2>Background photo</h2>
    <div class="brand-media">
      <img src="${V.brand.url('bg.jpg')}" alt="Current background" class="brand-bg-now">
      <div>
        <p class="small muted">Shown behind the customer sign-in pages and the admin sign-in. A landscape photo works best; it's resized automatically.</p>
        ${canLogo ? '' : lock('Your own background photo')}
        <input type="file" id="bg-file"${canLogo ? '' : ' disabled'} accept="image/jpeg,image/png" aria-label="Choose a background photo">
        <div class="brand-upload-row"><button type="button" class="btn primary" id="bg-upload" disabled>Upload background</button>
        ${hasBg ? `<form method="post" action="/admin/branding/reset-images" onsubmit="return confirm('Go back to the built-in background?')"><input type="hidden" name="which" value="background"><button class="btn">Use built-in photo</button></form>` : ''}</div>
        <p class="small brand-msg" id="bg-msg" role="status" aria-live="polite"></p>
      </div>
    </div>
  </section>
</div>
<script>
(function(){
  var f = document.getElementById('brand-form'), prev = document.getElementById('brand-preview'), warn = f.querySelector('.brand-warn');
  function lum(h){ return [1,3,5].map(function(i){ var v = parseInt(h.substr(i,2),16)/255; return v <= .03928 ? v/12.92 : Math.pow((v+.055)/1.055, 2.4); })
    .reduce(function(a,v,i){ return a + v*[.2126,.7152,.0722][i]; }, 0); }
  function ratio(a,b){ var x = lum(a), y = lum(b); if (y > x) { var t = x; x = y; y = t; } return (x+.05)/(y+.05); }
  function colour(name){ return f.querySelector('input[name=' + name + ']').value; }
  function update(){
    var p = colour('primary'), a = colour('accent');
    prev.style.setProperty('--p', p); prev.style.setProperty('--a', a);
    document.getElementById('bp-name').textContent = f.elements.namedItem('name').value || '…';
    document.getElementById('bp-cur').textContent = (f.elements.namedItem('currency').value || '').toUpperCase();
    var w = [];
    if (ratio('#ffffff', p) < 4.5) w.push('White text on the main colour is hard to read. Pick a darker main colour.');
    if (ratio(p, a) < 4.5) w.push('Button text (main colour) on the accent colour is hard to read. Pick a lighter accent, or a darker main colour.');
    warn.innerHTML = ''; w.forEach(function(t){ var el = document.createElement('p'); el.textContent = '\\u26A0 ' + t; warn.appendChild(el); });
    f.querySelectorAll('.brand-preset').forEach(function(b){ var on = b.dataset.p === p.toLowerCase() && b.dataset.a === a.toLowerCase(); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  }
  f.querySelectorAll('input[type=color]').forEach(function(c){ c.addEventListener('input', function(){ f.querySelector('.brand-hex[data-for=' + c.name + ']').value = c.value; update(); }); });
  f.querySelectorAll('.brand-hex').forEach(function(h){ h.addEventListener('input', function(){ var v = h.value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) { f.querySelector('input[name=' + h.dataset.for + ']').value = v.toLowerCase(); update(); } }); });
  f.querySelectorAll('.brand-preset').forEach(function(b){ b.addEventListener('click', function(){
    ['primary','accent'].forEach(function(n){ var v = b.dataset[n === 'primary' ? 'p' : 'a']; f.querySelector('input[name=' + n + ']').value = v; f.querySelector('.brand-hex[data-for=' + n + ']').value = v; }); update(); }); });
  f.elements.namedItem('name').addEventListener('input', update); f.elements.namedItem('currency').addEventListener('input', update); update();

  // ---- image uploads: resized in the browser, then sent as PNG/JPEG ----
  function loadImage(file){ return new Promise(function(ok, bad){ var r = new FileReader(); r.onload = function(){ var i = new Image(); i.onload = function(){ ok(i); }; i.onerror = function(){ bad(new Error('That file is not an image we can read.')); }; i.src = r.result; }; r.onerror = bad; r.readAsDataURL(file); }); }
  function canvas(w, h){ var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function fit(img, size, scale, bg){            // logo centred in a square, keeping its shape
    var c = canvas(size, size), x = c.getContext('2d');
    if (bg) { x.fillStyle = bg; x.fillRect(0, 0, size, size); }
    var s = Math.min(size * scale / img.width, size * scale / img.height), w = img.width * s, h = img.height * s;
    x.imageSmoothingQuality = 'high'; x.drawImage(img, (size - w) / 2, (size - h) / 2, w, h); return c.toDataURL('image/png');
  }
  function send(url, body, msg){
    msg.textContent = 'Uploading…';
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function(r){ return r.json(); }).then(function(d){ if (!d.ok) throw new Error(d.error || 'Upload failed'); msg.textContent = 'Saved. Reloading…'; location.reload(); })
      .catch(function(e){ msg.textContent = e.message; });
  }
  var lf = document.getElementById('logo-file'), lb = document.getElementById('logo-upload'), lm = document.getElementById('logo-msg');
  lf.addEventListener('change', function(){ lb.disabled = !lf.files.length; lm.textContent = ''; });
  lb.addEventListener('click', function(){
    var p = colour('primary');
    loadImage(lf.files[0]).then(function(img){
      if (img.width < 128 || img.height < 128) throw new Error('That logo is very small. Use one at least 512×512 pixels.');
      document.getElementById('bp-logo').src = fit(img, 256, 1);
      return send('/admin/branding/logo', { images: {
        'logo.png': fit(img, 256, 1), 'icon-192.png': fit(img, 192, 1), 'icon-512.png': fit(img, 512, 1),
        'icon-maskable-512.png': fit(img, 512, .7, p), 'apple-touch-icon.png': fit(img, 180, .82, p), 'qr-logo.png': fit(img, 160, 1) } }, lm);
    }).catch(function(e){ lm.textContent = e.message; });
  });
  var bf = document.getElementById('bg-file'), bb = document.getElementById('bg-upload'), bm = document.getElementById('bg-msg');
  bf.addEventListener('change', function(){ bb.disabled = !bf.files.length; bm.textContent = ''; });
  bb.addEventListener('click', function(){
    loadImage(bf.files[0]).then(function(img){
      var s = Math.min(1, 1600 / img.width), c = canvas(Math.round(img.width * s), Math.round(img.height * s));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return send('/admin/branding/background', { image: c.toDataURL('image/jpeg', .82) }, bm);
    }).catch(function(e){ bm.textContent = e.message; });
  });
})();
</script>`, { admin: true, flash });
}

module.exports = { adminBranding, PRESETS };
