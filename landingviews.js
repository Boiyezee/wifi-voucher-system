// Public landing page for businesses that want their own WiFi voucher site (main site only, at /business).
const V = require('./views');
const { esc, layout } = V;
const OV = require('./ownerviews');

const ROUTERS = ['MikroTik', 'TP-Link Omada', 'Ubiquiti UniFi', 'Cisco Meraki', 'OpenWrt / OpenNDS', 'CoovaChilli', 'pfSense', 'Fortinet', 'Aruba', 'Ruckus', 'Cambium', 'Any RADIUS router'];

const ico = {
  ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M13 6v12" stroke-dasharray="2 2"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
  brush: '<path d="M18 3l3 3-9 9-3-3z"/><path d="M9 12c-3 0-5 2-5 5 0 1-1 2-2 2 3 2 9 1 10-4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17.5" cy="9" r="2.5"/><path d="M17 14.5c2.4.2 4 1.8 4.5 4.5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="19.5" r="1"/>',
  megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15 8a5 5 0 0 1 0 8M18 5a9 9 0 0 1 0 14"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  chat: '<path d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.2A8.5 8.5 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>',
};
const svg = (k, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ico[k]}</svg>`;

const waHref = (settings, text) => settings.contact_intl ? `https://wa.me/${esc(settings.contact_intl)}?text=${encodeURIComponent(text)}` : '';
// Shared header and footer. `home` is '' on the landing page itself and '/business' elsewhere, so section links still work.
function lpNav(home, current) {
  const L = (h, l) => `<a href="${home}${h}"${current === l ? ' aria-current="page"' : ''}>${l}</a>`;
  return `<header class="lp-nav" id="top">
  <a class="lp-logo" href="/business"><img src="${V.brand.url('logo.png')}" alt="" width="34" height="34"><span>${esc(V.BRAND)}<small>for business</small></span></a>
  <nav class="lp-links" aria-label="Main">${L('#features', 'Features')}${L('#how', 'How it works')}${L('#pricing', 'Pricing')}${L('#demo', 'Demo')}${L('#faq', 'FAQ')}<a href="/contact"${current === 'Contact' ? ' aria-current="page"' : ''}>Contact</a></nav>
  <div class="lp-nav-cta"><a class="lp-signin-link" href="${home}#signin">Sign in</a><a class="lp-btn lp-btn-sm" href="${home}#start">Get started</a></div>
</header>`;
}
function lpFoot(settings, home) {
  const wa = waHref(settings, 'Hello, I would like to know more about getting a WiFi voucher site.');
  return `<footer class="lp-foot">
  <div class="lp-foot-brand"><img src="${V.brand.url('logo.png')}" alt="" width="34" height="34"><b>${esc(V.BRAND)}</b><p>WiFi voucher sites for hotspots, shops, guesthouses and campuses.</p></div>
  <div><h4>Product</h4><a href="${home}#features">Features</a><a href="${home}#routers">Routers</a><a href="${home}#pricing">Pricing</a></div>
  <div><h4>Get started</h4><a href="${home}#start">Create your site</a><a href="${home}#signin">Sign in</a><a href="${home}#faq">FAQ</a></div>
  <div><h4>Legal</h4><a href="/terms">Terms of Service</a><a href="/privacy">Privacy Policy</a></div>
  <div><h4>Contact</h4><a href="/contact">Contact us</a>${settings.contact_local ? `<a href="${V.telHref(settings.contact_local)}">${esc(settings.contact_local)}</a>` : ''}${wa ? `<a href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}<a href="/">${esc(V.BRAND)} WiFi</a></div>
</footer>`;
}

function landing({ plans, settings, host, values = {}, error, signinError, signinSite = '' }) {
  const trial = Number(settings.trial_days) || 0;
  const cur = settings.currency;
  const startLabel = trial ? `Start with ${trial} days free` : 'Create your site';
  const DEMO_ADMIN = '/demo/admin/try', DEMO_SITE = '/demo/';
  const payWays = () => { const l = require('./platform').payMethods().filter(m => m.on).map(m => m.id === 'abroad' ? 'money sent from abroad' : m.label.replace(/^Bank transfer$/, 'bank transfer').replace(/^Cash in person$/, 'cash'));
    return l.length > 1 ? l.slice(0, -1).join(', ') + ' or ' + l[l.length - 1] : l[0] || 'mobile money'; };
  const fromPrice = Math.min(...plans.map(p => Number(p.price) || 0));
  const reco = (plans[1] || plans[0]).id;
  const wa = settings.contact_intl ? `https://wa.me/${esc(settings.contact_intl)}?text=${encodeURIComponent('Hello, I would like to know more about getting a WiFi voucher site.')}` : '';

  const features = [
    ['ticket', 'lp-tile-wide', 'Vouchers', 'Print WiFi vouchers in seconds', 'Make a batch of codes for any plan, such as 1 hour, 1 day or 1 week, and print them as cards with QR codes. Customers type the code and get online.'],
    ['phone', '', 'Mobile money', 'Customers pay by MoMo', 'Customers buy time on their phone with MTN MoMo or Orange Money, and you confirm the payment.'],
    ['brush', '', 'Your brand', 'Your name, colours and logo', 'Customers see your business on every page, not ours. Pick from 22 colour themes or use your own.'],
    ['users', '', 'Team', 'Cashiers and resellers', 'Give staff their own sign-in, and let shops buy vouchers in bulk to resell.'],
    ['chart', '', 'Reports', 'Know what you earned today', 'See sales, active vouchers and payments on one dashboard, by day, by plan and by person.'],
  ];
  const tabs = [
    ['owner', 'For you', 'Run the whole hotspot from your phone', ['Set your own plans and prices', 'See every sale and payment as it happens', 'Turn staff and resellers on or off at any time']],
    ['cashier', 'For cashiers', 'Sell at the counter in seconds', ['Their own sign-in with only what they need', 'Print a voucher and hand it over', 'Every sale is recorded against their name']],
    ['reseller', 'For resellers', 'Shops sell your WiFi for you', ['Resellers buy vouchers in bulk from their balance', 'They print and sell at their own price', 'You track each reseller\'s stock and sales']],
    ['customer', 'For customers', 'Get online without asking anyone', ['Open the WiFi and your page appears', 'Type a voucher code, or pay by mobile money', 'See time left and reconnect with the same code']],
  ];
  const faqs = [
    ['What do I need to get started?', `A WiFi router and an internet connection. Sign up, and once your site is approved you can set your prices and print vouchers the same day. We help you connect your router.`],
    ['Which routers does it work with?', `There is built-in support for ${ROUTERS.slice(0, -1).join(', ')}, and any router that can use RADIUS. You add your router in your admin area by typing in its details.`],
    ['How do my customers pay?', `They can buy a printed voucher from you, a cashier or a reseller with cash. On plans with mobile money, they can also pay by MoMo from your site.`],
    ['Can I try it before I pay?', `Yes. <a href="/demo/admin/try">Open the demo</a> to look around a sample business: the admin area, sales, vouchers and the page customers see. No sign-up needed.`],
    ['How do I pay for my site?', `You pay monthly${trial ? `, after your first ${trial} free days` : ''}, in ${esc(cur)}${cur !== 'USD' ? ' or US dollars' : ''}, by ${esc(payWays())}. We contact you after approval, and you can renew from your admin area. There is no contract.`],
    ['Can I change my plan later?', `Yes. Contact us${settings.contact_local ? ` on ${esc(settings.contact_local)}` : ''} and we move you to another plan. Your vouchers, sales and settings stay as they are.`],
    ['What address will my customers use?', `Your site gets its own address, ${esc(host)}/your-name. You choose the name when you sign up.`],
  ];

  return layout('WiFi voucher software for your business', `
${lpNav('')}

<section class="lp-hero">
  <div class="lp-hero-copy">
    <p class="lp-kicker">WiFi voucher software</p>
    <h1>Turn your WiFi into <span>steady income</span></h1>
    <p class="lp-lead">Sell internet time with printed vouchers and mobile money, from a site with your own name and colours. Manage it all from your phone.</p>
    <div class="lp-cta-row"><a class="lp-btn" href="#start">${esc(startLabel)}</a><a class="lp-btn lp-btn-ghost" href="#demo">Try the demo</a></div>
    <ul class="lp-assure"><li>${svg('check', 16)}Try the demo, no sign-up</li><li>${svg('check', 16)}No contract</li><li>${svg('check', 16)}Pay after approval</li><li>${svg('check', 16)}Plans from ${OV.cash(cur, fromPrice)}/month</li></ul>
  </div>
  <div class="lp-hero-art">
    <span class="lp-halo" aria-hidden="true"></span>
    <img class="lp-mascot" src="/static/mascot.webp?v=${V.MASCOT_V}" width="560" height="1035" alt="The Blue Hub mascot, laughing, in a blue sweater with the Blue Hub logo">
    <div class="lp-float lp-float-a" aria-hidden="true"><span class="lp-float-ico">${svg('ticket', 18)}</span><div><b>Voucher sold</b><small>1 day · ${esc(cur)} 100</small></div></div>
    <div class="lp-float lp-float-b" aria-hidden="true"><span class="lp-float-ico">${svg('phone', 18)}</span><div><b>MoMo payment</b><small>Confirmed</small></div></div>
    <div class="lp-bubble" aria-hidden="true"><span>Get online in seconds!</span></div>
    <div class="lp-float lp-float-c" aria-hidden="true"><small>Sales this week</small><div class="lp-bars"><i style="height:40%"></i><i style="height:62%"></i><i style="height:48%"></i><i style="height:80%"></i><i style="height:66%"></i><i style="height:92%"></i><i style="height:74%"></i></div></div>
  </div>
</section>

<section class="lp-strip" id="routers" aria-labelledby="lp-routers-h">
  <h2 id="lp-routers-h">Works with the routers you already use</h2>
  <ul class="lp-sr">${ROUTERS.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
  ${[ROUTERS.slice(0, 6), ROUTERS.slice(6)].map((row, n) => {
    const item = r => `<li><span class="lp-mq-ico">${svg('wifi', 18)}</span>${esc(r)}</li>`;
    return `<div class="lp-marquee${n ? ' lp-marquee-rev' : ''}" aria-hidden="true"><ul class="lp-mq-track">${row.map(item).join('')}${row.map(item).join('')}${row.map(item).join('')}${row.map(item).join('')}</ul></div>`;
  }).join('')}
  <p class="lp-strip-note">Built-in support. Add your router in your admin area by typing in its details.</p>
</section>

<section class="lp-sec lp-demo" id="demo">
  <div class="lp-sec-head"><p class="lp-kicker">Live demo</p><h2>See it working before you sign up</h2><p>Look around a sample WiFi business with real-looking sales, vouchers and payments. No sign-up and no password.</p></div>
  <div class="lp-demo-cards">
    <a class="lp-demo-card lp-demo-dark" href="${DEMO_ADMIN}"><span class="lp-tile-ico">${svg('chart')}</span><b>Your admin area</b><p>Sales, vouchers, mobile money payments, staff, resellers and router settings.</p><span class="lp-btn lp-btn-sm">Open the admin demo →</span></a>
    <a class="lp-demo-card" href="${DEMO_SITE}"><span class="lp-tile-ico">${svg('wifi')}</span><b>What your customers see</b><p>The WiFi page with your name and prices, where customers type a code or pay by MoMo.</p><span class="lp-btn lp-btn-sm lp-btn-line">Open the customer page →</span></a>
  </div>
</section>

<section class="lp-sec" id="features">
  <div class="lp-sec-head"><p class="lp-kicker">Features</p><h2>Everything you need to sell WiFi</h2><p>One site for selling, collecting payments and keeping track, without spreadsheets or paper lists.</p></div>
  <div class="lp-bento">
    ${features.map(([i, cls, tag, h, d]) => `<article class="lp-tile ${cls}"><span class="lp-tile-ico">${svg(i)}</span><p class="lp-tag">${tag}</p><h3>${h}</h3><p>${d}</p></article>`).join('')}
    <article class="lp-tile lp-tile-wide"><span class="lp-tile-ico">${svg('wifi')}</span><p class="lp-tag">Routers</p><h3>Connects to your router</h3><p>Customers join your WiFi and your page opens by itself. The time on the voucher starts when they connect, and you add your router by typing in its details.</p></article>
    <article class="lp-tile lp-tile-dark"><span class="lp-tile-ico">${svg('megaphone')}</span><p class="lp-tag">Announcements</p><h3>Talk to every customer</h3><p>Post a notice, such as an offer or planned downtime, and it shows on your WiFi page.</p><a class="lp-btn lp-btn-sm" href="${DEMO_ADMIN}">Open the demo</a></article>
  </div>
</section>

<section class="lp-sec lp-sec-tint" aria-labelledby="lp-tabs-h">
  <div class="lp-sec-head"><p class="lp-kicker">One system, four views</p><h2 id="lp-tabs-h">Built for everyone in your business</h2></div>
  <div class="lp-tabs" role="tablist">${tabs.map(([id, l], n) => `<button type="button" role="tab" id="lp-tab-${id}" aria-controls="lp-pane-${id}" aria-selected="${n === 0}"${n ? ' tabindex="-1"' : ''}>${l}</button>`).join('')}</div>
  ${tabs.map(([id, l, h, items], n) => `<div class="lp-pane" role="tabpanel" id="lp-pane-${id}" aria-labelledby="lp-tab-${id}"${n ? ' hidden' : ''}>
    <div><h3>${h}</h3><ul>${items.map(x => `<li>${svg('check', 18)}${esc(x)}</li>`).join('')}</ul></div>
    <div class="lp-pane-art" aria-hidden="true">${svg(['chart', 'ticket', 'users', 'wifi'][n], 64)}</div>
  </div>`).join('')}
</section>

<section class="lp-sec" id="how">
  <div class="lp-sec-head"><p class="lp-kicker">How it works</p><h2>Up and running in three steps</h2></div>
  <ol class="lp-steps">
    <li><b>Sign up</b><p>Choose your site name and plan. It takes about 2 minutes.</p></li>
    <li><b>We approve your site</b><p>We check every new site, usually the same day, and help you connect your router.</p></li>
    <li><b>Start selling</b><p>Set your prices, print vouchers and turn on mobile money.</p></li>
  </ol>
</section>

<section class="lp-sec lp-sec-tint" id="pricing">
  <div class="lp-sec-head"><p class="lp-kicker">Pricing</p><h2>Simple monthly plans</h2><p>${trial ? `Every plan starts with ${trial} days free. ` : `<a href="${DEMO_ADMIN}">Try the demo</a> first. `}Pay in ${esc(cur)}${cur !== 'USD' && plans.some(p => Number(p.price_usd) > 0) ? ' or US dollars' : ''}. Change plan whenever you need to.</p>
  ${cur !== 'USD' && plans.some(p => Number(p.price_usd) > 0) ? `<div class="lp-cur" role="group" aria-label="Show prices in"><button type="button" data-cur="LRD" aria-pressed="true">${esc(cur)}</button><button type="button" data-cur="USD" aria-pressed="false">USD</button></div>${OV.rateNote(require('./platform').fx()) ? `<p class="lp-fx">${esc(OV.rateNote(require('./platform').fx()))}</p>` : ''}` : ''}</div>
  <div class="lp-plans">
    ${plans.map(p => `<article class="lp-plan${p.id === reco ? ' lp-plan-reco' : ''}">
      ${p.id === reco ? '<span class="lp-plan-flag">Recommended</span>' : ''}
      <h3>${esc(p.name)}</h3>
      ${(() => { const hasUsd = cur !== 'USD' && Number(p.price_usd) > 0, l = OV.cash(cur, p.price), u = hasUsd ? OV.cash('USD', p.price_usd) : l;
        return `<p class="lp-plan-price" data-LRD="${l}" data-USD="${u}">${l}<small>/month</small></p>
      ${cur !== 'USD' ? `<p class="lp-plan-usd" data-LRD="${hasUsd ? `or ${u} a month` : ''}" data-USD="${hasUsd ? `or ${l} a month` : `Paid in ${esc(cur)} only`}">${hasUsd ? `or ${u} a month` : ''}</p>` : ''}`; })()}
      <a class="lp-btn${p.id === reco ? '' : ' lp-btn-line'}" href="#start" data-plan="${esc(p.id)}">Choose ${esc(p.name)}</a>
      ${OV.featureList(p)}
    </article>`).join('')}
  </div>
</section>

<section class="lp-sec" id="faq">
  <div class="lp-sec-head"><p class="lp-kicker">Questions</p><h2>Frequently asked questions</h2></div>
  <div class="lp-faq">${faqs.map(([q, a], n) => `<details${n === 0 ? ' open' : ''}><summary>${esc(q)}</summary><p>${a}</p></details>`).join('')}</div>
  <p class="lp-faq-more">Still have questions? <a href="/contact">Contact us</a></p>
</section>

<section class="lp-join" id="start">
  <div class="lp-join-copy">
    <p class="lp-kicker">Get started</p>
    <h2>Create your WiFi voucher site today</h2>
    <p>${trial ? `Your first ${trial} days are free. ` : ''}Fill in the form and we will contact you when your site is approved. Want to look around first? <a class="lp-inline" href="${DEMO_ADMIN}">Open the demo</a>.</p>
    <ul class="lp-assure lp-assure-col"><li>${svg('check', 16)}Your own address: ${esc(host)}/your-name</li><li>${svg('check', 16)}Help connecting your router</li><li>${svg('check', 16)}Pay monthly in LRD or USD</li></ul>
    ${wa ? `<a class="lp-btn lp-btn-ghost lp-wa" href="${wa}" target="_blank" rel="noopener">Questions? Message us on WhatsApp</a>` : ''}
    <form class="lp-signin" id="signin" method="get" action="/business/signin">
      <label for="lp-site">Already have a site? Sign in</label>
      ${signinError ? `<p class="lp-signin-err" role="alert">${esc(signinError)}</p>` : ''}
      <div class="lp-signin-row"><span>${esc(host)}/</span><input id="lp-site" name="site" value="${esc(signinSite)}" placeholder="your-site" autocapitalize="none" spellcheck="false" required><button class="lp-btn lp-btn-sm">Go</button></div>
    </form>
  </div>
  ${OV.signupCard({ plans, settings, values: { plan: reco, ...values }, error, host, from: 'landing', title: startLabel })}
</section>

${lpFoot(settings, '')}
${OV.SLUG_SCRIPT}
<script>
(function(){
  var tabs = document.querySelectorAll('.lp-tabs [role=tab]');
  function pick(t){ tabs.forEach(function(b){ var on = b === t; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; document.getElementById(b.getAttribute('aria-controls')).hidden = !on; }); }
  tabs.forEach(function(t, i){
    t.addEventListener('click', function(){ pick(t); });
    t.addEventListener('keydown', function(e){ var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; var n = tabs[(i + d + tabs.length) % tabs.length]; pick(n); n.focus(); });
  });
  document.querySelectorAll('[data-plan]').forEach(function(a){ a.addEventListener('click', function(){ var r = document.querySelector('.su-plan input[value="' + a.getAttribute('data-plan') + '"]'); if (r) r.checked = true; }); });
})();
</script>
<script>
// Animations: everything is visible without this script, and it does nothing for people who ask for less motion
(function(){
  var reduce = !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // LRD / USD switch on the pricing cards
  var curBtns = document.querySelectorAll('.lp-cur button');
  function showCur(c, animate){
    curBtns.forEach(function(b){ b.setAttribute('aria-pressed', b.getAttribute('data-cur') === c ? 'true' : 'false'); });
    document.querySelectorAll('.lp-plan').forEach(function(card){
      var p = card.querySelector('.lp-plan-price'), u = card.querySelector('.lp-plan-usd');
      if (p && p.firstChild) { p._run = (p._run || 0) + 1; p.firstChild.nodeValue = p.getAttribute('data-' + c); }
      if (u) u.textContent = u.getAttribute('data-' + c);
      if (animate && !reduce && card.classList.contains('in')) countUp(card);
    });
    try { localStorage.setItem('bh-cur', c); } catch (e) {}
  }
  curBtns.forEach(function(b){ b.addEventListener('click', function(){ showCur(b.getAttribute('data-cur'), true); }); });
  try { if (curBtns.length && localStorage.getItem('bh-cur') === 'USD') showCur('USD', false); } catch (e) {}
  if (reduce) return;
  var root = document.documentElement; root.classList.add('lp-anim');
  // hero entrance
  requestAnimationFrame(function(){ setTimeout(function(){ root.classList.add('lp-go'); }, 60); });
  // speech bubble lines
  var lines = ['Get online in seconds!', 'Sell WiFi your way!', 'Try the free demo!', 'Get paid by MoMo!'], li = 0;
  var bubble = document.querySelector('.lp-bubble span');
  if (bubble) setInterval(function(){
    bubble.classList.add('out');
    setTimeout(function(){ li = (li + 1) % lines.length; bubble.textContent = lines[li]; bubble.classList.remove('out'); }, 260);
  }, 3600);
  // reveal on scroll, staggered inside each group
  var groups = ['.lp-sec-head', '.lp-demo-card', '.lp-bento > *', '.lp-tabs', '.lp-pane:not([hidden])', '.lp-steps > *', '.lp-plan', '.lp-faq details', '.lp-faq-more', '.lp-join-copy', '.lp-join .su-card', '.lp-foot > *'];
  groups.forEach(function(sel){ document.querySelectorAll(sel).forEach(function(el, i){ el.classList.add('rv'); el.style.setProperty('--d', Math.min(i, 8) * 70 + 'ms'); }); });
  var io = new IntersectionObserver(function(es){ es.forEach(function(e){ if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); if (e.target.classList.contains('lp-plan')) countUp(e.target); } }); }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
  document.querySelectorAll('.rv').forEach(function(el){ io.observe(el); });
  // never leave something hidden that the visitor has already scrolled past (e.g. after jumping to a link)
  function sweep(){ document.querySelectorAll('.rv:not(.in)').forEach(function(el){ if (el.getBoundingClientRect().top < window.innerHeight) { el.classList.add('in'); io.unobserve(el); if (el.classList.contains('lp-plan')) countUp(el); } }); }
  var st; window.addEventListener('scroll', function(){ clearTimeout(st); st = setTimeout(sweep, 120); }, { passive: true }); setTimeout(sweep, 400);
  // prices count up when they appear
  function countUp(card){
    var p = card.querySelector('.lp-plan-price'); if (!p || !p.firstChild || p.firstChild.nodeType !== 3) return;
    var txt = p.firstChild.nodeValue, m = txt.match(/([0-9][0-9,]*(?:[.][0-9]+)?)([^0-9]*)$/); if (!m) return;
    var dec = (m[1].split('.')[1] || '').length, pre = txt.slice(0, m.index), end = Number(m[1].replace(/,/g, '')), t0 = null, run = (p._run || 0) + 1; p._run = run;
    function step(t){ if (p._run !== run) return; if (!t0) t0 = t; var k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3);
      p.firstChild.nodeValue = pre + (k < 1 ? end * e : end).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + m[2]; if (k < 1) requestAnimationFrame(step); }
    requestAnimationFrame(step);
  }
  // menu bar gets a stronger shadow once you scroll
  var nav = document.querySelector('.lp-nav');
  window.addEventListener('scroll', function(){ if (nav) nav.classList.toggle('lp-nav-scrolled', window.scrollY > 30); }, { passive: true });
})();
</script>`, { bodyClass: 'lp', docTitle: V.BRAND, share: { title: 'Blue Hub: turn your WiFi into steady income', description: 'WiFi voucher software for hotspots, shops and guesthouses. Sell internet time with vouchers and mobile money, under your own name. Try the free demo.', image: V.SHARE_IMG(), wide: true } });
}

// ---------- contact page (/contact) ----------
// Terms of Service / Privacy Policy
function legal({ kind, settings, host }) {
  const L = require('./legal'), doc = kind === 'terms' ? L.TERMS : L.PRIVACY, title = kind === 'terms' ? 'Terms of Service' : 'Privacy Policy';
  const wa = settings.contact_intl ? '0' + String(settings.contact_intl).replace(/^231/, '') : '';
  const fill = t => esc(t).replace(/\{(company|brand|call|whatsapp|contact)\}/g, (m, k) => ({ company: 'Supreme World Corporation', brand: esc(V.BRAND), call: esc(settings.contact_local || ''), whatsapp: esc(wa), contact: `<a href="/contact">${esc(host)}/contact</a>` })[k]);
  const slug = h => h.toLowerCase().replace(/\{brand\}/g, 'blue-hub').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const updated = new Date(L.UPDATED + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return layout(title, `
${lpNav('/business', '')}
<section class="lp-hero lp-hero-slim legal-hero"><div class="lp-hero-copy">
  <p class="lp-kicker">Legal</p><h1>${title}</h1>
  <p class="lp-sub">Last updated ${updated}. Written in plain language. ${kind === 'terms' ? 'Please also read our <a href="/privacy">Privacy Policy</a>.' : 'Please also read our <a href="/terms">Terms of Service</a>.'}</p>
</div></section>
<div class="legal-wrap">
  <nav class="legal-toc" aria-label="On this page"><b>On this page</b><ol>${doc.map(([h]) => `<li><a href="#${slug(h)}">${fill(h)}</a></li>`).join('')}</ol></nav>
  <article class="legal-doc">${doc.map(([h, ...blocks]) => `<section id="${slug(h)}"><h2>${fill(h)}</h2>${blocks.map(b => Array.isArray(b) ? `<ul>${b.map(x => `<li>${fill(x)}</li>`).join('')}</ul>` : `<p>${fill(b)}</p>`).join('')}</section>`).join('')}</article>
</div>
${lpFoot(settings, '/business')}`, { bodyClass: 'lp legal', docTitle: V.BRAND, share: { title: `${title} · ${V.BRAND}`, description: `${title} for ${V.BRAND} WiFi voucher sites, in plain language.`, image: V.SHARE_IMG(), wide: true } });
}

function contact({ settings, topics, values = {}, error, sent }) {
  const v = k => esc(values[k] || '');
  const wa = waHref(settings, 'Hello, I have a question about Blue Hub voucher sites.');
  const topic = values.topic && topics[values.topic] ? values.topic : 'start';
  const cards = [
    settings.contact_local ? ['phone', 'Call us', esc(settings.contact_local), V.telHref(settings.contact_local), 'Call'] : null,
    wa ? ['chat', 'WhatsApp', 'Chat with us on WhatsApp', wa, 'Open WhatsApp'] : null,
    ['users', 'Already a client?', 'Sign in to your site, or ask us for help below.', '/business#signin', 'Find my site'],
  ].filter(Boolean);
  return layout('Contact us', `
${lpNav('/business', 'Contact')}
<section class="lp-hero lp-hero-slim lp-hero-contact">
  <div class="lp-hero-copy">
    <p class="lp-kicker">Contact</p>
    <h1>Let's talk about <span>your WiFi</span></h1>
    <p class="lp-lead">Questions about plans, routers or your site? Send us a message, call or WhatsApp us. We reply to every message.</p>
  </div>
  <div class="lp-contact-art"><span class="lp-halo" aria-hidden="true"></span><img class="lp-mascot" src="/static/mascot.webp?v=${V.MASCOT_V}" width="560" height="1035" alt="The Blue Hub mascot, laughing"></div>
</section>

<section class="lp-sec lp-contact">
  <div class="lp-contact-cards">
    ${cards.map(([i, h, d, href, cta]) => `<article class="lp-tile"><span class="lp-tile-ico">${svg(i)}</span><h3>${h}</h3><p>${d}</p><a class="lp-btn lp-btn-sm lp-btn-line" href="${href}"${href.startsWith('https:') ? ' target="_blank" rel="noopener"' : ''}>${cta}</a></article>`).join('')}
  </div>
  <div class="lp-contact-form" id="message">
    ${sent ? `<div class="lp-sent" role="status"><span class="lp-tile-ico">${svg('check')}</span><h2>Thanks, your message has been sent</h2><p>We'll get back to you soon${settings.contact_local ? `. If it's urgent, call us on <a href="${V.telHref(settings.contact_local)}">${esc(settings.contact_local)}</a>` : ''}.</p><a class="lp-btn" href="/contact#message">Send another message</a></div>` : `
    <h2>Send us a message</h2>
    ${error ? `<div class="lp-error" role="alert">${esc(error)}</div>` : ''}
    <form method="post" action="/contact#message" class="lp-form" novalidate>
      <div class="lp-form-two">
        <div><label for="ct-name">Your name</label><input id="ct-name" name="name" value="${v('name')}" maxlength="60" required autocomplete="name"></div>
        <div><label for="ct-biz">Business name <small>(optional)</small></label><input id="ct-biz" name="business" value="${v('business')}" maxlength="60" autocomplete="organization"></div>
        <div><label for="ct-phone">Mobile number</label><input id="ct-phone" name="phone" value="${v('phone')}" maxlength="20" inputmode="tel" autocomplete="tel" placeholder="0881234567"></div>
        <div><label for="ct-email">Email <small>(optional)</small></label><input id="ct-email" type="email" name="email" value="${v('email')}" maxlength="100" autocomplete="email" placeholder="you@example.com"></div>
      </div>
      <fieldset class="lp-topics"><legend>What is it about?</legend>
        ${Object.entries(topics).map(([k, l]) => `<label><input type="radio" name="topic" value="${k}"${k === topic ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('')}
      </fieldset>
      <label for="ct-msg">Message</label>
      <textarea id="ct-msg" name="message" rows="6" maxlength="2000" required placeholder="How can we help?">${v('message')}</textarea>
      <div class="lp-hp" aria-hidden="true"><label for="ct-web">Website</label><input id="ct-web" name="website" tabindex="-1" autocomplete="off"></div>
      <button class="lp-btn">Send message</button>
      <p class="lp-form-note">We'll reply by phone, WhatsApp or email. Give us at least a mobile number or an email address.</p>
    </form>`}
  </div>
</section>

<section class="lp-sec lp-contact-more">
  <div class="lp-sec-head"><h2>Looking for something else?</h2></div>
  <div class="lp-steps lp-quick">
    <a href="/business#pricing"><b>Plans &amp; pricing</b><p>See what each plan includes and costs.</p></a>
    <a href="/business#faq"><b>Common questions</b><p>Routers, payments and getting started.</p></a>
    <a href="/business#start"><b>Create your site</b><p>Sign up in about 2 minutes.</p></a>
  </div>
</section>
<div class="lp-foot-gap"></div>
${lpFoot(settings, '/business')}`, { bodyClass: 'lp', docTitle: V.BRAND, share: { title: 'Contact Blue Hub', description: 'Questions about WiFi voucher sites, plans or routers? Call, WhatsApp or send us a message.', image: V.SHARE_IMG(), wide: true } });
}

module.exports = { legal, landing, contact, ROUTERS };
