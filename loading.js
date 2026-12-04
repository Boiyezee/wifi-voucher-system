// Branded loading screen. Fully self-contained (inline styles + logo) so it works
// from the service-worker cache while the server is still asleep.
const fs = require('node:fs');
const path = require('node:path');

// brand: name; colours: { primary, accent }; logoData: PNG bytes for the centre logo (inlined so it works offline)
module.exports = function loadingPage(brand, { primary = '#020560', accent = '#ffcc00', logoData } = {}) {
  let logo = '/static/logo.png';
  try { logo = 'data:image/png;base64,' + (logoData || fs.readFileSync(path.join(__dirname, 'public', 'qr-logo.png'))).toString('base64'); } catch {}
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="${primary}">
<title>${esc(brand)}</title>
<style>
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;background:${primary};color:#fff;
  font-family:Montserrat,"Segoe UI",system-ui,-apple-system,sans-serif;text-align:center}
.wrap{padding:2rem}
.ring{position:relative;width:132px;height:132px;margin:0 auto 1.6rem}
.ring img{position:absolute;inset:16px;width:100px;height:100px;border-radius:50%;animation:pulse 1.8s ease-in-out infinite}
.ring::before{content:"";position:absolute;inset:0;border-radius:50%;border:4px solid rgba(255,255,255,.12);border-top-color:${accent};animation:spin 1s linear infinite}
h1{font-size:1.25rem;letter-spacing:.06em;margin:0 0 .5rem;font-weight:800}
p{color:#b9bde8;margin:0;font-size:.92rem;min-height:1.4em}
.bar{width:180px;height:4px;border-radius:4px;background:rgba(255,255,255,.12);margin:1.4rem auto 0;overflow:hidden}
.bar i{display:block;height:100%;width:0;background:${accent};border-radius:4px;transition:width .8s ease}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(.94)}}
@media (prefers-reduced-motion:reduce){.ring::before,.ring img{animation:none}}
</style></head><body>
<div class="wrap" role="status" aria-live="polite">
  <div class="ring"><img src="${logo}" alt=""></div>
  <h1>${esc(brand.toUpperCase())}</h1>
  <p id="msg">Loading…</p>
  <div class="bar"><i id="bar"></i></div>
</div>
<script>
(function(){
  var start = Date.now(), msg = document.getElementById('msg'), bar = document.getElementById('bar'), wait = 1500;
  function tick(){
    var s = (Date.now() - start) / 1000;
    bar.style.width = Math.min(92, 100 * (1 - Math.exp(-s / 18))) + '%';   // eases toward ~90% over a minute
    if (!navigator.onLine) msg.textContent = 'No connection. Waiting for the network…';
    else if (s > 45) msg.textContent = 'Almost there…';
    else if (s > 6) msg.textContent = 'Starting up. This can take up to a minute.';
    else msg.textContent = 'Loading…';
  }
  function check(){
    fetch('/healthz', { cache: 'no-store' }).then(function(r){
      if (r.ok && r.headers.get('X-App') === 'bluehub') { bar.style.width = '100%'; msg.textContent = 'Ready'; setTimeout(function(){ location.reload(); }, 250); }
      else again();
    }).catch(again);
  }
  function again(){ wait = Math.min(wait * 1.3, 5000); setTimeout(check, wait); }
  setInterval(tick, 500); tick(); check();
})();
</script></body></html>`;
};
