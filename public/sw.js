// Service worker for Blue Hub.
// 1. Makes the voucher page installable as an app.
// 2. Shows a branded loading screen instead of Render's "waking up" page when the
//    free server is asleep: if a page doesn't arrive within a few seconds (or the
//    response isn't from our app), the cached /loading page is shown. It waits for
//    the server to wake, then reloads the page the person asked for.
// Pages are never served from cache: voucher status must always be live.
const BASE = '';               // the site's address prefix (set by the server; '' for the main site)
const CACHE = 'bluehub-v16' + BASE;
const PRECACHE = ['/loading'];   // the loading screen inlines its own logo and colours
const SLOW_MS = 3000;          // wait this long for a normal page before showing the loader
let warmUntil = 0;             // after the server answers, skip the loader for a while
const MAIN_PATHS = /^\/(admin|agent|buy|order|status|redeem|loading|offline|healthz|static|brand|qr\.svg)(\/|$|\?)/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k.replace(/^bluehub-v\d+/, '') === BASE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// A redirect from our app arrives as an opaque response (headers hidden): pass it through, don't show the loader
const isOurs = res => res && (res.type === 'opaqueredirect' || res.headers.get('X-App') === 'bluehub');
const loader = () => caches.match('/loading').then(r => r || Response.error());
let loaderRefreshed = false;      // refresh the cached loading screen once per run (picks up branding changes)
const markWarm = res => {
  if (res && res.ok && isOurs(res)) {
    warmUntil = Date.now() + 120000;
    if (!loaderRefreshed) { loaderRefreshed = true; caches.open(CACHE).then(c => c.add('/loading')).catch(() => {}); }
  }
  return res;
};

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                      // form posts go straight through
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // The main site's worker leaves client sites (/<name>/...) and the control panel alone
  if (!BASE && /^\/[^/]+(\/|$)/.test(url.pathname) && !MAIN_PATHS.test(url.pathname)) return;

  if (url.pathname === '/healthz') {                     // the loader polls this
    e.respondWith(fetch(req).then(markWarm));
    return;
  }

  if (req.mode === 'navigate' && url.pathname !== '/loading') {
    const page = fetch(req).then(markWarm);
    if (Date.now() < warmUntil) {                          // server known to be awake: no loader
      e.respondWith(page.catch(loader));
      return;
    }
    const timer = new Promise(resolve => setTimeout(() => resolve('slow'), SLOW_MS));
    e.respondWith(Promise.race([page, timer]).then(r => {
      if (r === 'slow') return loader();                   // asleep or slow: show our loader
      return isOurs(r) ? r : loader();                     // Render's own waking-up page → ours instead
    }).catch(loader));                                     // no connection → loader waits for it
    return;
  }

  if (url.pathname.startsWith('/static/')) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
  }
});
