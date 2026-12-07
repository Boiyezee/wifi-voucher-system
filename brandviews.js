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

function adminBranding({ b, warnings, hasLogo, hasBg, envDefaults, flash, canColours = true, canLogo = true, wallpapers = [], wallpaper = '' }) {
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
        <input type="file" id="logo-file"${canLogo ? '' : ' disabled'} accept="image/png,image/jpeg,image/webp" aria-label="Choose a logo image">
        ${cropBox('logo', 'Drag to move, use the slider to zoom. The circle shows how it looks on round app icons.')}
        <div class="brand-upload-row"><button type="button" class="btn primary" id="logo-upload" disabled>Upload logo</button>
        ${hasLogo ? `<form method="post" action="/admin/branding/reset-images" onsubmit="return confirm('Go back to the built-in logo?')"><input type="hidden" name="which" value="logo"><button class="btn">Use built-in logo</button></form>` : ''}</div>
        <p class="small brand-msg" id="logo-msg" role="status" aria-live="polite"></p>
      </div>
    </div>
  </section>

  <section class="card brand-bg-card" id="background">
    <h2>Background</h2>
    <div class="brand-media">
      <img src="${V.brand.url('bg.jpg')}" alt="Current background" class="brand-bg-now">
      <div>
        <p class="small muted">Shown behind the customer sign-in pages and the admin sign-in. Pick one below, or upload your own photo.</p>
      </div>
    </div>
    ${wallpaperGallery(wallpapers, wallpaper)}
    <h3 class="brand-sub">Your own photo</h3>
    <div class="brand-media">
      <div>
        ${canLogo ? '' : lock('Your own background photo')}
        <input type="file" id="bg-file"${canLogo ? '' : ' disabled'} accept="image/jpeg,image/png,image/webp" aria-label="Choose a background photo">
        ${cropBox('bg', 'Drag to choose the part that shows, use the slider to zoom.')}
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
  // ---- cropper: drag to move, slider or wheel to zoom ----
  function Cropper(kind, onReady){
    var box = document.getElementById(kind + '-crop'), cv = box.querySelector('canvas'), x = cv.getContext('2d'), zoom = box.querySelector('input[type=range]');
    var img = null, s0 = 1, z = 1, ox = 0, oy = 0, drag = null, round = kind === 'logo';
    function draw(){
      x.clearRect(0, 0, cv.width, cv.height);
      if (round) { for (var i = 0; i < cv.width; i += 20) for (var j = 0; j < cv.height; j += 20) { x.fillStyle = ((i + j) / 20) % 2 ? '#eef0f7' : '#ffffff'; x.fillRect(i, j, 20, 20); } }
      if (!img) return; var s = s0 * z;
      x.imageSmoothingQuality = 'high'; x.drawImage(img, ox - img.width * s / 2, oy - img.height * s / 2, img.width * s, img.height * s);
      if (round) { x.save(); x.strokeStyle = 'rgba(2,5,96,.55)'; x.setLineDash([8, 8]); x.lineWidth = 3; x.beginPath(); x.arc(cv.width / 2, cv.height / 2, cv.width / 2 - 3, 0, Math.PI * 2); x.stroke(); x.restore(); }
    }
    function clamp(){ if (round || !img) return; var s = s0 * z, hw = img.width * s / 2, hh = img.height * s / 2;   // a background never shows empty edges
      ox = Math.min(hw, Math.max(cv.width - hw, ox)); oy = Math.min(hh, Math.max(cv.height - hh, oy)); }
    function pos(e){ var r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; }
    cv.addEventListener('pointerdown', function(e){ if (!img) return; cv.setPointerCapture(e.pointerId); var p = pos(e); drag = { x: p.x - ox, y: p.y - oy }; });
    cv.addEventListener('pointermove', function(e){ if (!drag) return; var p = pos(e); ox = p.x - drag.x; oy = p.y - drag.y; clamp(); draw(); });
    cv.addEventListener('pointerup', function(){ drag = null; }); cv.addEventListener('pointercancel', function(){ drag = null; });
    function setZoom(nz){ z = Math.min(Number(zoom.max), Math.max(Number(zoom.min), nz)); zoom.value = z; clamp(); draw(); }
    zoom.addEventListener('input', function(){ setZoom(Number(zoom.value)); });
    cv.addEventListener('wheel', function(e){ if (!img) return; e.preventDefault(); setZoom(z * (e.deltaY < 0 ? 1.06 : 1 / 1.06)); }, { passive: false });
    box.querySelectorAll('[data-crop]').forEach(function(b){ b.addEventListener('click', function(){ if (!img) return;
      var fill = b.getAttribute('data-crop') === 'fill'; z = fill ? Math.max(cv.width / img.width, cv.height / img.height) / s0 : 1; ox = cv.width / 2; oy = cv.height / 2; zoom.value = z; clamp(); draw(); }); });
    return {
      load: function(im){ img = im; s0 = round ? Math.min(cv.width / im.width, cv.height / im.height) : Math.max(cv.width / im.width, cv.height / im.height); z = 1; zoom.value = 1; ox = cv.width / 2; oy = cv.height / 2; box.hidden = false; draw(); onReady && onReady(); },
      reset: function(){ img = null; box.hidden = true; },
      // the chosen area, drawn at w×h
      result: function(w, h){ var c = canvas(w, h), k = w / cv.width, cx = c.getContext('2d'), s = s0 * z * k;
        if (!round) { cx.fillStyle = '#000'; cx.fillRect(0, 0, w, h); }
        cx.imageSmoothingQuality = 'high'; cx.drawImage(img, ox * k - img.width * s / 2, oy * k - img.height * s / 2, img.width * s, img.height * s); return c; }
    };
  }
  var lf = document.getElementById('logo-file'), lb = document.getElementById('logo-upload'), lm = document.getElementById('logo-msg');
  var lc = Cropper('logo', function(){ lb.disabled = false; });
  lf.addEventListener('change', function(){ lb.disabled = true; lm.textContent = ''; if (!lf.files.length) return lc.reset();
    loadImage(lf.files[0]).then(function(img){
      if (img.width < 128 || img.height < 128) throw new Error('That logo is very small. Use one at least 512×512 pixels.');
      lc.load(img);
    }).catch(function(e){ lc.reset(); lm.textContent = e.message; }); });
  lb.addEventListener('click', function(){
    var p = colour('primary'), img = lc.result(512, 512);
    document.getElementById('bp-logo').src = fit(img, 256, 1);
    send('/admin/branding/logo', { images: {
      'logo.png': fit(img, 256, 1), 'icon-192.png': fit(img, 192, 1), 'icon-512.png': fit(img, 512, 1),
      'icon-maskable-512.png': fit(img, 512, .7, p), 'apple-touch-icon.png': fit(img, 180, .82, p), 'qr-logo.png': fit(img, 160, 1) } }, lm);
  });
  var bf = document.getElementById('bg-file'), bb = document.getElementById('bg-upload'), bm = document.getElementById('bg-msg');
  var bc = Cropper('bg', function(){ bb.disabled = false; });
  bf.addEventListener('change', function(){ bb.disabled = true; bm.textContent = ''; if (!bf.files.length) return bc.reset();
    loadImage(bf.files[0]).then(function(img){ if (img.width < 640) throw new Error('That photo is small. Use one at least 1280 pixels wide.'); bc.load(img); })
      .catch(function(e){ bc.reset(); bm.textContent = e.message; }); });
  bb.addEventListener('click', function(){ send('/admin/branding/background', { image: bc.result(1600, 1000).toDataURL('image/jpeg', .82) }, bm); });
})();
</script>`, { admin: true, flash });
}

function cropBox(kind, hint) {
  const logo = kind === 'logo';
  return `<div class="crop" id="${kind}-crop" hidden>
    <canvas width="${logo ? 480 : 640}" height="${logo ? 480 : 400}" class="crop-canvas${logo ? ' is-logo' : ''}" aria-label="${logo ? 'Logo' : 'Background'} crop area. Drag to move."></canvas>
    <p class="small muted">${esc(hint)}</p>
    <label class="crop-zoom">Zoom<input type="range" min="1" max="${logo ? 6 : 4}" step="0.01" value="1"></label>
    <div class="crop-btns">${logo ? '<button type="button" class="btn" data-crop="fit">Show whole logo</button><button type="button" class="btn" data-crop="fill">Fill the square</button>' : '<button type="button" class="btn" data-crop="fill">Reset</button>'}</div>
  </div>`;
}
function wallpaperGallery(list, current) {
  if (!list.length) return '';
  const groups = [...new Set(list.map(w => w.group))];
  return `<div class="wp-gallery">${groups.map(g => `<h3 class="brand-sub">${esc(g)}</h3>
    <div class="wp-grid">${list.filter(w => w.group === g).map(w => `<form method="post" action="/admin/branding/wallpaper">
      <input type="hidden" name="id" value="${esc(w.id)}">
      <button class="wp-item${w.id === current ? ' on' : ''}" aria-pressed="${w.id === current}" title="${esc(w.name)}">
        <img src="/static/wallpapers/thumbs/${esc(w.id)}.jpg" alt="" width="160" height="100" loading="lazy"><span>${esc(w.name)}</span>
      </button></form>`).join('')}</div>`).join('')}</div>`;
}

module.exports = { adminBranding, PRESETS };
