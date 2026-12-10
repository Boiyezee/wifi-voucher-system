// WiFi Voucher System — standalone, zero npm dependencies (Node 22.5+)
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const db = require('./db');
const V = require('./views');
const { qrSvg } = require('./qr');
const TOTP = require('./totp');
const loadingPage = require('./loading');
const brand = require('./brand');
const P = require('./payviews');
const SMS = require('./smsparse');
const REPORTS = require('./reports');
const REPV = require('./reportviews');
const AV = require('./annviews');
const BV = require('./brandviews');
const tenant = require('./tenant');
const platform = require('./platform');
const OV = require('./ownerviews');
const LV = require('./landingviews');
const backup = require('./backup');
const mikrotik = require('./mikrotik');
const demo = require('./demo');
const SV = require('./staffviews');
const auth = require('./auth');
const emails = require('./emails');
const mailer = require('./mailer');
const routers = require('./routers');
const RV = require('./routerviews');
const radiusServer = require('./radius');
V.pendingCount = () => { try { return db.pendingOrderCount(); } catch { return 0; } };

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || ADMIN_PASSWORD;   // Control Panel
const OWNER_USERNAME = (process.env.OWNER_USERNAME || 'owner').trim().toLowerCase();
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const API_KEY = process.env.API_KEY || '';            // for router / external integrations
const PORTAL_URL = process.env.PORTAL_URL || 'wifi.login';
// Public address of the voucher page, used for the QR code (override with PUBLIC_URL)
const origin = req => (process.env.PUBLIC_URL || `${(req.headers['x-forwarded-proto'] || 'http').split(',')[0]}://${req.headers.host}`).replace(/\/+$/, '');
const publicUrl = req => origin(req) + tenant.base() + '/';
const hostLabel = req => origin(req).replace(/^https?:\/\//, '');
if (!process.env.ADMIN_PASSWORD) console.warn('⚠  ADMIN_PASSWORD not set — using default "admin123". Set it before going live.');

// ---------- helpers ----------
const sign = v => v + '.' + crypto.createHmac('sha256', SESSION_SECRET).update(v).digest('base64url');
const unsign = s => { if (!s) return null; const i = s.lastIndexOf('.'); const v = s.slice(0, i);
  const a = Buffer.from(sign(v)), b = Buffer.from(s); return a.length === b.length && crypto.timingSafeEqual(a, b) ? v : null; };
const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => { const i = c.indexOf('='); return i < 0 ? [] : [c.slice(0, i).trim(), safeDecode(c.slice(i + 1).trim())]; }).filter(p => p[0]));
const CK = tenant.cookieName;
const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
// Admin session: signed "admin:<site>:<expiry>", cookie named and scoped per site
// uid: '0' = the site's admin, 'o' = you (platform owner) via "Open their admin", a number = a cashier
function sessionUser(req) {
  const v = unsign(cookies(req)[CK('sid')]); if (!v) return null;
  const [k, site, exp, uid = '0'] = v.split(':');
  if (k !== 'admin' || site !== tenant.slug() || !(Number(exp) > Date.now())) return null;
  if (uid === '0') return { id: 0, role: 'admin', name: 'Admin', actor: 'admin' };
  if (uid === 'o') return { id: 0, role: 'admin', name: 'Platform owner', actor: 'owner' };
  if (!tenant.has('staff')) return null;
  const u = db.getUser(Number(uid));
  return u && u.role === 'cashier' && u.active ? { id: u.id, role: 'cashier', name: u.name, username: u.username, actor: 'cashier:' + u.username } : null;
}
// You (the platform owner) are admin on every site while signed in to the Control Panel
const OWNER_USER = { id: 0, role: 'admin', name: 'Platform owner', actor: 'owner' };
function isAdmin(req) { const u = sessionUser(req) || (isOwner(req) ? OWNER_USER : null); if (u) tenant.ctx().user = { ...u }; return !!u; }
const adminCookie = (uid = '0') => `${CK('sid')}=${encodeURIComponent(sign(`admin:${tenant.slug()}:${Date.now() + 12 * 3600e3}:${uid}`))}; Path=${tenant.cookiePath()}; HttpOnly; SameSite=Strict; Max-Age=43200${secure}`;
// Reseller (agent) session
function sessionAgent(req) {
  const v = unsign(cookies(req)[CK('asid')]); if (!v || !tenant.has('agents')) return null;
  const [k, site, exp, uid] = v.split(':');
  if (k !== 'agent' || site !== tenant.slug() || !(Number(exp) > Date.now())) return null;
  const u = db.getUser(Number(uid)); return u && u.role === 'agent' && u.active ? u : null;
}
const agentCookie = uid => `${CK('asid')}=${encodeURIComponent(sign(`agent:${tenant.slug()}:${Date.now() + 12 * 3600e3}:${uid}`))}; Path=${tenant.cookiePath()}; HttpOnly; SameSite=Strict; Max-Age=43200${secure}`;
// Activity log
const actor = () => (tenant.ctx().user || {}).actor || 'admin';
function act(req, action, detail, who) { try { db.logActivity(who || actor(), action, detail, clientIp(req)); } catch (e) { console.error(e); } }
function isOwner(req) { const v = unsign(cookies(req).osid); return !!v && v.startsWith('owner::') && Number(v.slice(7)) > Date.now(); }

const REWRITE = /^(text\/html|text\/css|text\/javascript|application\/manifest)/;
const send = (res, status, body, type = 'text/html; charset=utf-8', headers = {}) => {
  if (tenant.base() && REWRITE.test(type) && body != null) body = tenant.prefixUrls(Buffer.isBuffer(body) ? body.toString('utf8') : body);
  res.writeHead(status, { 'Content-Type': type, 'X-App': 'bluehub', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(body); };
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json');
const redirect = (res, to, headers = {}) => { res.writeHead(303, { Location: to.startsWith('/') && !to.startsWith('//') ? tenant.base() + to : to, 'X-App': 'bluehub', ...headers }); res.end(); };
const clientIp = req => { const parts = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
  return parts[parts.length - 1] || req.socket.remoteAddress; };
// A per-browser id (cookie) so limits apply per device: all hotspot customers share ONE public IP
function deviceId(req, res) {
  let id = cookies(req)[CK('did')];
  if (!/^[A-Za-z0-9_-]{16,32}$/.test(id || '')) {
    id = crypto.randomBytes(12).toString('base64url');
    res.appendHeader('Set-Cookie', `${CK('did')}=${id}; Path=${tenant.cookiePath()}; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  }
  return id;
}

function readBody(req, max = 1e5) {
  return new Promise((resolve, reject) => {
    let data = ''; req.on('data', c => { data += c; if (data.length > max) { req.destroy(); resolve({}); } });
    req.on('end', () => {
      try { const isJson = (req.headers['content-type'] || '').includes('json'); let b = isJson ? JSON.parse(data || '{}') : Object.fromEntries(new URLSearchParams(data));
        if (!b || typeof b !== 'object' || Array.isArray(b)) b = {}; resolve(b); }
      catch { resolve({}); }            // malformed body: treat as empty, never crash
    }); req.on('error', reject);
  });
}

// Flash message via short-lived cookie
const flashCookie = (type, msg) => ({ 'Set-Cookie': `${CK('flash')}=${encodeURIComponent(JSON.stringify({ type, msg }))}; Path=${tenant.cookiePath()}; HttpOnly; SameSite=Lax; Max-Age=10` });
function takeFlash(req, res) { const f = cookies(req)[CK('flash')]; if (!f) return null;
  res.setHeader('Set-Cookie', `${CK('flash')}=; Path=${tenant.cookiePath()}; Max-Age=0`); try { return JSON.parse(f); } catch { return null; } }

// Brute-force protection for code guessing: 10 failed attempts / 10 min per IP
const attempts = new Map();
function limited(key, max = 10) { key = tenant.slug() + '|' + key; const now = Date.now(); const a = (attempts.get(key) || []).filter(t => now - t < 600000);
  if (a.length) attempts.set(key, a); else attempts.delete(key); return a.length >= max; }
function failed(key) { key = tenant.slug() + '|' + key; (attempts.get(key) || attempts.set(key, []).get(key)).push(Date.now()); }
// Code guessing: 10 misses per device, 100 per public IP, per 10 minutes
const guessLimited = (req, res) => limited('dev:' + deviceId(req, res)) || limited('ip:' + clientIp(req), 100);
const guessFailed = (req, res) => { failed('dev:' + deviceId(req, res)); failed('ip:' + clientIp(req)); };
setInterval(() => { const now = Date.now();                 // housekeeping so the maps can't grow forever
  for (const [k, a] of attempts) if (!a.some(t => now - t < 600000)) attempts.delete(k);
  for (const [k, a] of orderLimit) if (!a.some(t => now - t < 3600e3)) orderLimit.delete(k); }, 600000).unref();

// ---------- router integration ----------
// Router settings live in each site's settings; passwords/keys are stored encrypted.
const RKEY = crypto.createHash('sha256').update('router:' + (process.env.ROUTER_KEY || SESSION_SECRET)).digest();
const encS = v => { if (!v) return ''; const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', RKEY, iv);
  const ct = Buffer.concat([c.update(String(v), 'utf8'), c.final()]); return 'enc:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
const decS = v => { if (!String(v || '').startsWith('enc:')) return v || ''; try { const b = Buffer.from(v.slice(4), 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', RKEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch { return ''; } };
// A router's saved settings, with passwords decrypted
function routerCfg(row) {
  const d = row && routers.get(row.type); let raw = {}; try { raw = JSON.parse(row.cfg || '{}'); } catch {}
  const cfg = { ...raw }; if (d) for (const f of d.fields) if (f.secret) cfg[f.key] = decS(raw[f.key]);
  if (d && d.id === 'mikrotik' && !cfg.mode) cfg.mode = 'radius';     // routers added before "fetch" mode existed
  return cfg;
}
// Sites set up before routers became a list: turn the old single router setting into a router entry
function migrateLegacyRouter() {
  const st = db.getSettings(); if (!st.router_type || st.router_migrated === '1') return;
  if (routers.get(st.router_type) && !db.listRouters().length)
    db.createRouter({ name: 'Main router', type: st.router_type, cfg: st['router_cfg_' + st.router_type] || '{}', nas_id: st.router_nas_id || (tenant.slug() || 'bluehub') });
  db.setSettings({ router_migrated: '1' });
}
const defaultNas = id => `${tenant.slug() || 'bluehub'}-${id}`;
// Which saved router did this customer come through?
function pickRouter(rc) {
  if (!rc) return null;
  if (rc.rid) { const r = db.getRouter(rc.rid); return r && r.active && r.type === rc.driver.id ? r : null; }
  const same = db.listRouters().filter(r => r.active && r.type === rc.driver.id); return same[0] || null;
}
function radiusInfo(req) {
  const st = db.getSettings(); let secret = st.router_radius_secret;
  if (!secret) { secret = crypto.randomBytes(15).toString('base64url'); db.setSettings({ router_radius_secret: secret }); }
  let host = process.env.RADIUS_PUBLIC_HOST || ''; if (!host && req) host = hostLabel(req).replace(/:\d+$/, '');
  return { secret, nasId: st.router_nas_id || (tenant.slug() || 'bluehub'), host, port: Number(process.env.RADIUS_PORT) || 1812, ip: process.env.PUBLIC_IP || '' };
}
const routerLog = (req, action, detail) => act(req, action, detail, 'router');
// The router's details travel with the customer (cookie) so they still apply after buying with mobile money
const RCTX_MAX = 3500;
function saveRouterCtx(res, found) {
  const v = Buffer.from(JSON.stringify({ d: found.driver.id, p: found.params, m: found.mac, i: found.ip, r: found.rid || null })).toString('base64url');
  if (v.length > RCTX_MAX) return;
  res.appendHeader('Set-Cookie', `${CK('rctx')}=${encodeURIComponent(sign(v))}; Path=${tenant.cookiePath()}; HttpOnly; SameSite=Lax; Max-Age=3600`);
}
function readRouterCtx(req) {
  const v = unsign(cookies(req)[CK('rctx')]); if (!v) return null;
  try { const o = JSON.parse(Buffer.from(v, 'base64url').toString('utf8')); const d = routers.get(o.d); return d ? { driver: d, params: o.p || {}, mac: o.m || null, ip: o.i || '', rid: o.r || null } : null; } catch { return null; }
}
function noteRouterParams(req, res, query, rid) {
  if (!query || !Object.keys(query).length) return;
  const row = rid ? db.getRouter(rid) : null;
  const found = routers.detect(query, row ? row.type : (db.listRouters()[0] || {}).type); if (!found) return;
  if (row && row.type === found.driver.id) found.rid = row.id;
  saveRouterCtx(res, found);
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, ...opts });

// Public captive portal
route('GET', '/', (req, res, { query }) => { noteRouterParams(req, res, query); send(res, 200, V.portal({ plans: db.listPlans(), params: query, publicUrl: publicUrl(req), payMethods: P.enabledMethods(db.getSettings()) })); });

// Each router has its own sign-in address: /r/<id>/ (the router adds its details to it)
route('GET', '/r/:rid/', (req, res, { params, query }) => {
  noteRouterParams(req, res, query, Number(params.rid) || null);
  send(res, 200, V.portal({ plans: db.listPlans(), params: query, publicUrl: publicUrl(req), payMethods: P.enabledMethods(db.getSettings()) }));
});
// UniFi sends customers to http://SERVER-IP/guest/s/SITE/ : find the router (on any site) using that UniFi site
route('GET', '/guest/s/:usite/', (req, res, { params, query }) => {
  const find = () => db.listRouters().find(r => r.active && r.type === 'unifi' && (routerCfg(r).site || 'default') === params.usite);
  if (tenant.ctx().main) {
    const mine = find(); if (mine) return redirect(res, `/r/${mine.id}/?${new URLSearchParams(query)}`);
    for (const c of platform.list()) {
      if (c.effective !== 'active') continue;
      const hit = tenant.run(siteCtx(c), find);
      if (hit) return redirect(res, `/${c.slug}/r/${hit.id}/?${new URLSearchParams(query)}`);
    }
  }
  noteRouterParams(req, res, query);
  send(res, 200, V.portal({ plans: db.listPlans(), params: query, publicUrl: publicUrl(req), payMethods: P.enabledMethods(db.getSettings()) }));
});

// ---------- mobile money purchases (manual confirmation) ----------
const orderLimit = new Map();     // max 6 new orders per IP per hour
function countOrders(key) { key = tenant.slug() + '|' + key; const now = Date.now(); const a = (orderLimit.get(key) || []).filter(t => now - t < 3600e3); orderLimit.set(key, a); return a; }
function tooManyOrders(req, res) { return countOrders('dev:' + deviceId(req, res)).length >= 6 || countOrders('ip:' + clientIp(req)).length >= 40; }
function noteOrder(req, res) { countOrders('dev:' + deviceId(req, res)).push(Date.now()); countOrders('ip:' + clientIp(req)).push(Date.now()); }
function normPhone(p) {
  let d = String(p || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+231')) d = '0' + d.slice(4); else if (d.startsWith('231') && d.length >= 11) d = '0' + d.slice(3);
  return /^0\d{8,9}$/.test(d) ? d : null;
}
route('GET', '/buy', (req, res, { query }) => send(res, 200, P.buyPage({ plans: db.listPlans(), settings: db.getSettings(),
  values: { plan_id: query.plan_id, method: query.method, payer_phone: String(query.payer_phone || '').slice(0, 16) } })));
route('POST', '/buy', async (req, res) => {
  const b = await readBody(req); const settings = db.getSettings(); const plans = db.listPlans();
  const fail = (error) => send(res, 400, P.buyPage({ plans, settings, error, values: b }));
  if (!P.enabledMethods(settings).includes(b.method)) return fail('Please choose how you will pay.');
  const phone = normPhone(b.payer_phone);
  if (!phone) return fail('Please enter a valid Liberian mobile number, e.g. 0881234567.');
  if (tooManyOrders(req, res)) return fail('Too many purchases started from this device. Please try again later or contact us.');
  let order;
  try { order = db.createOrder({ planId: Number(b.plan_id), method: b.method, payerPhone: phone, ip: clientIp(req) }); }
  catch (e) { return fail(e.message); }
  noteOrder(req, res);
  redirect(res, '/order/' + encodeURIComponent(order.token));
});
route('GET', '/order/:token', (req, res, { params }) => {
  const order = db.getOrderByToken(safeDecode(params.token));
  if (!order) return send(res, 404, V.portal({ error: 'Purchase not found.', plans: db.listPlans(), params: {}, payMethods: P.enabledMethods(db.getSettings()) }));
  send(res, 200, P.orderPage({ order, settings: db.getSettings() }), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
});
route('GET', '/order/:token/status', (req, res, { params }) => {
  const o = db.getOrderByToken(safeDecode(params.token));
  json(res, o ? 200 : 404, o ? { status: o.status } : { error: 'not found' });
});
route('POST', '/order/:token/txn', async (req, res, { params }) => {
  const token = safeDecode(params.token); const b = await readBody(req);
  if (limited('txn:' + deviceId(req, res)) || limited('txnip:' + clientIp(req), 100)) return send(res, 429, 'Too many attempts. Try again in a few minutes.', 'text/plain');
  const r = db.submitTxn(token, b.txn_id);
  if (!r.ok) {
    failed('txn:' + deviceId(req, res)); failed('txnip:' + clientIp(req));
    const order = db.getOrderByToken(token);
    if (!order) return redirect(res, '/');
    if (order.status === 'submitted' || order.status === 'approved') return redirect(res, '/order/' + encodeURIComponent(token));  // already sent: just show its status
    return send(res, 400, P.orderPage({ order, settings: db.getSettings(), error: r.error }));
  }
  redirect(res, '/order/' + encodeURIComponent(token));
});
route('GET', '/qr.svg', (req, res, { query }) => send(res, 200, qrSvg(publicUrl(req), { dark: brand.get().primary, logoData: brand.getAsset('qr-logo.png')?.data }), 'image/svg+xml',
  { 'Cache-Control': 'public, max-age=86400', ...(query.download ? { 'Content-Disposition': 'attachment; filename="voucher-page-qr.svg"' } : {}) }));
route('GET', '/offline', (req, res) => send(res, 200, V.offline()));
const loadingCache = new Map();
function loadingHtml() { const b = brand.get(); const key = tenant.slug() + ':' + b.version; let h = loadingCache.get(key);
  if (!h) { h = loadingPage(b.name, { primary: b.primary, accent: b.accent, logoData: brand.getAsset('qr-logo.png')?.data }); loadingCache.set(key, h); if (loadingCache.size > 200) loadingCache.delete(loadingCache.keys().next().value); }
  return h; }
route('GET', '/loading', (req, res) => send(res, 200, loadingHtml(), 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' }));
route('GET', '/sw.js', (req, res) => send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'sw.js'), 'utf8').replace("const BASE = '';", `const BASE = ${JSON.stringify(tenant.base())};`), 'text/javascript', { 'Cache-Control': 'no-cache' }));
route('GET', '/manifest.webmanifest', (req, res) => send(res, 200, JSON.stringify({
  name: V.BRAND + ' WiFi', short_name: V.BRAND, description: 'Sign in to ' + V.BRAND + ' WiFi with your voucher code',
  start_url: tenant.base() + '/', scope: tenant.base() + '/', id: tenant.base() + '/', display: 'standalone', background_color: brand.get().primary, theme_color: brand.get().primary,
  icons: [
    { src: brand.url('icon-192.png'), sizes: '192x192', type: 'image/png' },
    { src: brand.url('icon-512.png'), sizes: '512x512', type: 'image/png' },
    { src: brand.url('icon-maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}), 'application/manifest+json'));

route('POST', '/redeem', async (req, res) => {
  const body = await readBody(req); const ip = clientIp(req);
  if (guessLimited(req, res)) return send(res, 429, V.portal({ error: 'Too many attempts. Try again in a few minutes.', plans: db.listPlans(), params: body }));
  migrateLegacyRouter();
  const saved = db.listRouters().filter(r => r.active);
  const rc = routers.detect(body, (saved[0] || {}).type) || readRouterCtx(req);   // router details from the form, or remembered
  if (!rc && saved.length) {                                         // routers are set up, but this visit didn't come through one
    const chk = db.redeem(body.code, { mac: body.mac, ip, dryRun: true });
    if (!chk.ok) { guessFailed(req, res); return send(res, 400, V.portal({ error: chk.error, plans: db.listPlans(), params: body })); }
    if (saved.every(r => r.type === 'radius')) return send(res, 200, RV.useOnRouter({ voucher: chk.voucher }));
    return send(res, 400, RV.failed({ message: 'Connect to our WiFi first, then enter your code on the sign-in page that pops up (or open any website to bring it up).', code: chk.voucher.code }));
  }
  if (!rc) {                                                         // no router set up: just start the voucher
    const r = db.redeem(body.code, { mac: body.mac, ip });
    if (!r.ok) { guessFailed(req, res); return send(res, 400, V.portal({ error: r.error, plans: db.listPlans(), params: body })); }
    return send(res, 200, V.connected({ voucher: r.voucher, firstUse: r.firstUse, dst: /^https?:\/\//.test(body.dst || '') ? body.dst : '' }));
  }
  const d = rc.driver, row = pickRouter(rc), cfg = row ? routerCfg(row) : {};
  // If this router checks codes with our RADIUS server, only check here: the router's RADIUS request starts the clock
  const viaRadius = !!row && ((routers.needsRadius(d, cfg) && !(d.id === 'mikrotik' && cfg.mode === 'users')) || !!(d.routerStartsClock && d.routerStartsClock(cfg)));
  const rname = row ? row.name : d.name.split(' (')[0];
  const check = db.redeem(body.code, { mac: rc.mac, ip: rc.ip || ip, dryRun: true });
  if (!check.ok) { guessFailed(req, res); return send(res, 400, V.portal({ error: check.error, plans: db.listPlans(), params: body })); }
  if (d.kind === 'api' && !rc.mac) return send(res, 400, RV.failed({ message: 'Your device was not recognised by the WiFi. Disconnect from the WiFi, connect again and open this page from the pop-up.', code: check.voucher.code }));
  // "Fetch" mode: the router must already hold this code. A code bought a moment ago arrives within a minute.
  if (row && d.routerStartsClock && d.routerStartsClock(cfg)) {
    if (!row.sync_at) return send(res, 503, RV.failed({ message: 'This WiFi is still being set up. Please ask the attendant.', code: check.voucher.code }));
    if (check.voucher.id > row.sync_cursor) return send(res, 200, RV.waitSync({ code: check.voucher.code }));
  }
  let result;
  try {
    if (d.before) await d.before({ s: cfg, code: check.voucher.code, v: check.voucher });
    result = await d.handoff({ q: rc.params, code: check.voucher.code, v: check.voucher, s: cfg });
  } catch (e) {
    routerLog(req, 'Router hand-off failed', `${rname}: ${e.message} · code ${check.voucher.code}`); if (row) db.touchRouter(row.id, 'Hand-off failed: ' + e.message);
    return send(res, 502, RV.failed({ message: "We couldn't switch on your internet right now.", code: check.voucher.code }));
  }
  if (result.kind === 'error') { routerLog(req, 'Router hand-off refused', `${rname}: ${result.message} · code ${check.voucher.code}`); return send(res, 400, RV.failed({ message: result.message, code: check.voucher.code })); }
  let voucher = check.voucher, firstUse = check.firstUse;
  if (!viaRadius) {                                     // start the voucher now
    const r = db.redeem(body.code, { mac: rc.mac, ip: rc.ip || ip, routerId: row ? row.id : null });
    if (!r.ok) return send(res, 400, V.portal({ error: r.error, plans: db.listPlans(), params: body }));
    voucher = r.voucher; firstUse = r.firstUse;
  }
  routerLog(req, 'Customer sent to router', `${rname} · code ${voucher.code}${rc.mac ? ' · ' + rc.mac : ''}`); if (row) db.touchRouter(row.id, `Customer signed in (${voucher.code})`);
  if (result.kind === 'done') return send(res, 200, V.connected({ voucher, firstUse, dst: result.url || '' }));
  if (result.kind === 'none') return send(res, 200, RV.useOnRouter({ voucher }));
  if (viaRadius) return send(res, 200, RV.connecting({ voucher, result }));
  send(res, 200, V.connected({ voucher, firstUse, dst: '', routerLogin: RV.handoffHtml(result) }));
});

route('GET', '/status', (req, res, { query }) => {
  if (!query.code) return send(res, 200, V.status({}));
  if (guessLimited(req, res)) return send(res, 429, V.status({ error: 'Too many attempts. Try again later.' }));
  const v = db.getVoucher(query.code);
  if (!v) guessFailed(req, res);
  if (v && v.data_limit_mb) v.data_used_mb = Math.round(db.dataUsed(v.code) / 1048576);
  send(res, 200, V.status({ voucher: v, code: query.code, error: v ? null : 'Voucher not found.' }));
});

// Router / integration API (send header X-API-Key)
const sha = v => crypto.createHash('sha256').update(String(v)).digest();
const siteApiKey = () => tenant.ctx().main ? API_KEY : (tenant.ctx().record.api_key || '');
const apiAuth = req => { const k = siteApiKey(); return !!k && !!req.headers['x-api-key'] && crypto.timingSafeEqual(sha(req.headers['x-api-key']), sha(k)); };
route('POST', '/api/redeem', async (req, res) => {
  if (!apiAuth(req)) return json(res, 401, { ok: false, error: 'Unauthorized' });
  const b = await readBody(req); const r = db.redeem(b.code, { mac: b.mac, ip: b.ip });
  json(res, r.ok ? 200 : 400, r.ok ? { ok: true, code: r.voucher.code, plan: r.voucher.plan_name, remaining_seconds: r.voucher.remaining_seconds,
    expires_at: r.voucher.expires_at, data_limit_mb: r.voucher.data_limit_mb } : r);
});
route('GET', '/api/vouchers/:code', (req, res, { params }) => {
  if (!apiAuth(req)) return json(res, 401, { ok: false, error: 'Unauthorized' });
  const v = db.getVoucher(params.code); v ? json(res, 200, { ok: true, code: v.code, status: v.status, remaining_seconds: v.remaining_seconds, expires_at: v.expires_at, device_mac: v.device_mac }) : json(res, 404, { ok: false, error: 'Not found' });
});
// Active announcements for customer pages (polled every ~30s)
route('GET', '/announcements.json', (req, res) => send(res, 200, JSON.stringify((tenant.has('announcements') ? db.activeAnnouncements() : []).map(a => ({ id: a.id, message: a.message, level: a.level }))),
  'application/json', { 'Cache-Control': 'no-store' }));
// Brand images (uploaded on the Branding page, or the built-in defaults)
route('GET', '/brand/:file', (req, res, { params, query }) => {
  const a = brand.getAsset(params.file);
  if (!a) return send(res, 404, 'Not found', 'text/plain');
  send(res, 200, a.data, a.mime, { 'Cache-Control': query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300' });
});
route('GET', '/healthz', (req, res) => json(res, 200, { ok: true }));

// Admin auth
route('GET', '/admin/login', (req, res) => isAdmin(req) ? redirect(res, '/admin') : send(res, 200, V.login({})));
route('POST', '/admin/login', async (req, res) => {
  const { password = '', username = '' } = await readBody(req);
  if (limited('admin:' + clientIp(req))) return send(res, 429, V.login({ error: 'Too many attempts. Wait 10 minutes.' }));
  const t = tenant.ctx();
  if (String(username).trim()) {                       // cashier sign-in
    const u = tenant.has('staff') ? db.getUserByUsername(username) : null;
    const ok = u && u.role === 'cashier' && u.active && auth.checkPassword(password, u.pw_hash);
    if (!ok) { failed('admin:' + clientIp(req)); if (u) act(req, 'Failed sign-in', null, 'cashier:' + u.username); return send(res, 401, V.login({ error: 'Wrong username or password.' })); }
    act(req, 'Signed in', null, 'cashier:' + u.username);
    return redirect(res, '/admin', { 'Set-Cookie': adminCookie(String(u.id)) });
  }
  const good = t.main ? crypto.timingSafeEqual(sha(password), sha(ADMIN_PASSWORD)) : platform.checkPassword(password, platform.get(t.slug)?.pw_hash);
  if (!good) { failed('admin:' + clientIp(req)); return send(res, 401, V.login({ error: 'Wrong password.' })); }
  act(req, 'Signed in', null, 'admin');
  redirect(res, '/admin', { 'Set-Cookie': adminCookie() });
});
route('POST', '/admin/logout', (req, res) => redirect(res, '/admin/login', { 'Set-Cookie': `${CK('sid')}=; Path=${tenant.cookiePath()}; Max-Age=0` }));

// Admin pages
const A = { admin: true }, C = { admin: true, cashier: true };
route('GET', '/admin', (req, res) => { const u = tenant.ctx().user;
  send(res, 200, V.dashboard({ stats: db.stats(), plans: db.listPlans(), flash: takeFlash(req, res), mine: u.role === 'cashier' ? db.countBatchesBy(u.actor, new Date().toISOString().slice(0, 10) + 'T00:00:00') : 0,
    setup: u.role === 'cashier' ? null : setupSteps() })); }, C);
// First-day checklist on the admin dashboard. Each step ticks itself when the thing is done.
function setupSteps() {
  const s = db.getSettings(); if (s.setup_hidden === '1') return null;
  const did = (...actions) => !!db.db.prepare(`SELECT 1 FROM activity WHERE action IN (${actions.map(() => '?').join(',')}) LIMIT 1`).get(...actions);
  const steps = [
    { key: 'plans', title: 'Set your prices', text: 'Check the plans your customers can buy, or add the usual ones in one click.', href: '/admin/plans', done: did('Added plan', 'Added usual plans', 'Changed plan price', 'Changed plan limits', 'Hid plan') },
    { key: 'brand', title: 'Add your name and logo', text: 'Customers see your business name, logo and colours on the sign-in page.', href: '/admin/branding', done: did('Changed branding', 'Changed logo', 'Changed background') || brand.hasCustom('logo.png') },
    { key: 'router', title: 'Connect your router', text: 'Follow the step-by-step setup so customers can sign in with a voucher.', href: '/admin/router', done: db.listRouters().some(r => r.last_seen_at || r.sync_at) },
    { key: 'sell', title: 'Sell your first voucher', text: 'Use Quick sell at the counter, or print a sheet of vouchers.', href: '/admin/sell', done: db.listBatches().length > 0 },
  ];
  if (tenant.has('mobile_money')) steps.push({ key: 'momo', title: 'Take mobile money', text: 'Let customers pay with MTN MoMo or Orange Money from their phone.', href: '/admin/payments', done: s.mtn_enabled === '1' || s.orange_enabled === '1' });
  return steps;
}
route('POST', '/admin/setup/hide', (req, res) => { db.setSettings({ setup_hidden: '1' }); redirect(res, '/admin', flashCookie('ok', 'Checklist hidden. Everything is still under the menu at the top.')); }, A);
// Quick sell: one tap makes one voucher, marks it sold and shows it ready to print
route('GET', '/admin/sell', (req, res) => send(res, 200, V.quickSell({ plans: db.listPlans(), recent: db.listBatches().filter(b => b.note === QUICK_NOTE).slice(0, 8), flash: takeFlash(req, res) })), C);
const QUICK_NOTE = 'Quick sell';
route('POST', '/admin/sell', async (req, res) => {
  const b = await readBody(req); const plan = db.getPlan(Number(b.plan_id));
  if (!plan || !plan.active) return redirect(res, '/admin/sell', flashCookie('error', 'Pick a plan to sell.'));
  const id = db.generateBatch(plan.id, 1, QUICK_NOTE, actor());
  const v = db.listVouchers({ batch: id, limit: 1 })[0]; db.markSold(v.id);
  db.db.prepare('UPDATE vouchers SET sale_price = ? WHERE id = ?').run(plan.price, v.id);   // keeps today's price if the plan price changes later
  act(req, 'Sold voucher', `${v.code} · ${plan.name} · ${plan.price}`);
  redirect(res, `/admin/sell/${id}`);
}, C);
route('GET', '/admin/sell/:id', (req, res, { params }) => {
  const batch = db.listBatches().find(b => b.id === Number(params.id));
  if (!batch) return redirect(res, '/admin/sell');
  const v = db.listVouchers({ batch: batch.id, limit: 1 })[0];
  send(res, 200, V.soldTicket({ v, portalUrl: tenant.ctx().main ? PORTAL_URL : hostLabel(req) + tenant.base() }));
}, C);
route('GET', '/admin/vouchers', (req, res, { query }) => {
  const filters = { q: query.q, status: query.status, batch: query.batch };
  send(res, 200, V.vouchers({ rows: db.listVouchers(filters), filters, flash: takeFlash(req, res) }));
}, C);
route('POST', '/admin/vouchers/:id/:action', (req, res, { params }) => {
  const fn = { revoke: db.revoke, restore: db.restore, reset: db.resetDevice, sold: db.markSold }[params.action];
  if (!fn) return send(res, 404, 'Not found');
  if (tenant.ctx().user.role === 'cashier' && !['reset', 'sold'].includes(params.action)) return redirect(res, '/admin/vouchers', flashCookie('error', 'Only the admin can disable or restore vouchers.'));
  fn(Number(params.id));
  // a restored code goes back onto routers that keep their own copy
  if (params.action === 'restore') db.db.prepare('UPDATE routers SET sync_cursor = MIN(sync_cursor, ?)').run(Number(params.id) - 1);
  const code = db.db.prepare('SELECT code FROM vouchers WHERE id = ?').get(Number(params.id))?.code;
  act(req, { revoke: 'Disabled voucher', restore: 'Restored voucher', reset: 'Reset voucher device', sold: 'Marked voucher sold' }[params.action], code);
  let back = '/admin/vouchers'; try { const r = new URL(req.headers.referer || ''); const b = tenant.base(); if (r.host === req.headers.host && r.pathname.startsWith(b + '/admin')) back = r.pathname.slice(b.length) + r.search; } catch {}
  redirect(res, back, flashCookie('ok', 'Voucher updated.'));
}, C);
route('GET', '/admin/batches', (req, res) => send(res, 200, V.batches({ batches: db.listBatches(), plans: db.listPlans(), flash: takeFlash(req, res) })), C);
route('POST', '/admin/batches', async (req, res) => {
  const b = await readBody(req);
  try { const id = db.generateBatch(Number(b.plan_id), b.quantity, b.note, actor()); const bt = db.listBatches().find(x => x.id === id);
    act(req, 'Generated vouchers', `${bt.quantity} × ${bt.plan_name} (batch #${id})`); redirect(res, `/admin/batches/${id}/print`); }
  catch (e) { redirect(res, '/admin/batches', flashCookie('error', e.message)); }
}, C);
route('GET', '/admin/batches/:id/print', (req, res, { params }) => {
  const batch = db.listBatches().find(b => b.id === Number(params.id));
  if (!batch) return send(res, 404, 'Batch not found');
  send(res, 200, V.print({ batch, rows: db.listVouchers({ batch: batch.id, limit: 5000 }).reverse(), portalUrl: tenant.ctx().main ? PORTAL_URL : hostLabel(req) + tenant.base() }));
}, C);
route('GET', '/admin/batches/:id/mikrotik.rsc', (req, res, { params }) => {
  // Optional: load a batch into a MikroTik hotspot as users (username = password = code)
  const rows = db.listVouchers({ batch: Number(params.id), limit: 5000 });
  const rsc = t => String(t).replace(/[\\"$]/g, c => '\\' + c).replace(/[\r\n]/g, ' ');
  const id = Number(params.id) || 0;
  const lines = rows.map(v => `/ip hotspot user add name="${v.code}" password="${v.code}" limit-uptime=${v.duration_minutes}m comment="${rsc(`batch ${id} ${v.plan_name}`)}"`);
  send(res, 200, lines.join('\n') + '\n', 'text/plain', { 'Content-Disposition': `attachment; filename="batch-${id}.rsc"` });
}, A);
const MM = { admin: true, feature: 'mobile_money', title: 'Payments' }, MMC = { ...MM, cashier: true }, AN = { admin: true, feature: 'announcements', title: 'Announce' };
route('GET', '/admin/payments', (req, res) => send(res, 200, P.adminPayments({ orders: db.listOrders({ limit: 300 }), settings: db.getSettings(), flash: takeFlash(req, res) })), MMC);
route('POST', '/admin/payments/settings', async (req, res) => {
  const b = await readBody(req); const out = {};
  for (const m of ['mtn', 'orange']) {
    out[`${m}_enabled`] = b[`${m}_enabled`] === '1' ? '1' : '0';
    out[`${m}_number`] = String(b[`${m}_number`] || '').trim().slice(0, 20);
    out[`${m}_name`] = String(b[`${m}_name`] || '').trim().slice(0, 60);
    if (out[`${m}_enabled`] === '1' && !out[`${m}_number`]) return redirect(res, '/admin/payments', flashCookie('error', `Add a receiving number before switching on ${m === 'mtn' ? 'MTN MoMo' : 'Orange Money'}.`));
  }
  db.setSettings(out); act(req, 'Changed mobile money settings', ['mtn', 'orange'].map(m => `${m}: ${out[m + '_enabled'] === '1' ? out[m + '_number'] : 'off'}`).join(', '));
  redirect(res, '/admin/payments', flashCookie('ok', 'Mobile money settings saved.'));
}, MM);
// Sales reports and their Excel download
route('GET', '/admin/reports', (req, res, { query }) => send(res, 200, REPV.reportsPage({ R: REPORTS.build(db.db, query.p, V.actorLabel, Date.now(), query.loc), flash: takeFlash(req, res) })), A);
route('GET', '/admin/reports.xlsx', (req, res, { query }) => {
  const R = REPORTS.build(db.db, query.p, V.actorLabel, Date.now(), query.loc), b = brand.get();
  const buf = REPORTS.toXlsx(R, { business: b.name, currency: b.currency });
  const name = `${(tenant.slug() || 'bluehub').replace(/[^a-z0-9-]/gi, '')}-sales-${R.location ? R.location.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' : ''}${R.period.key}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(buf);
}, A);
// Paste the payment text message: we read it and find the payment it belongs to
route('POST', '/admin/payments/sms', async (req, res) => {
  const b = await readBody(req), text = String(b.sms || '').slice(0, 2000);
  const sms = SMS.parse(text);
  const orders = db.listOrders({ limit: 300 });
  let result = { text, parsed: sms, matches: [], waiting: [], used: null };
  if (sms) {
    const fit = o => ({ ...o, txn: o.txn_id, phone: o.payer_phone, currency: null });
    result.matches = SMS.match(sms, orders.filter(o => o.status === 'submitted').map(fit));
    // paid, but the customer has not typed the transaction ID yet
    result.waiting = SMS.match({ ...sms, txn: null }, orders.filter(o => o.status === 'awaiting_payment' && Date.now() - Date.parse(o.created_at) < 3 * 86400e3).map(fit)).filter(r => r.checks.amount && r.checks.phone);
    if (sms.txn) result.used = orders.find(o => o.status === 'approved' && SMS.normTxn(o.txn_id) === SMS.normTxn(sms.txn)) || null;
  }
  send(res, 200, P.adminPayments({ orders, settings: db.getSettings(), sms: result }));
}, MMC);
route('POST', '/admin/orders/:id/:action', async (req, res, { params }) => {
  const b = await readBody(req);
  try {
    if (params.action === 'approve') {
      // From a pasted SMS: the customer paid but never typed the transaction ID, so it is filled in from the message
      const before = db.getOrder(Number(params.id));
      if (before && b.txn && (before.status === 'awaiting_payment' || before.status === 'rejected')) { const r = db.submitTxn(before.token, b.txn); if (!r.ok) throw new Error(r.error); }
      const o = db.approveOrder(Number(params.id)); act(req, 'Approved payment', `${o.ref} · ${o.plan_name} · ${o.amount} · txn ${o.txn_id}`); return redirect(res, '/admin/payments', flashCookie('ok', `${o.ref} approved. Voucher ${o.voucher_code} is now showing on the customer's screen.`)); }
    if (params.action === 'reject') { db.rejectOrder(Number(params.id), b.reason); act(req, 'Rejected payment', `${db.getOrder(Number(params.id))?.ref} ${b.reason ? '· ' + b.reason : ''}`); return redirect(res, '/admin/payments', flashCookie('ok', 'Payment rejected. The customer can correct the transaction ID and resubmit.')); }
    send(res, 404, 'Not found');
  } catch (e) { redirect(res, '/admin/payments', flashCookie('error', e.message)); }
}, MMC);
route('GET', '/admin/announcements', (req, res) => send(res, 200, AV.adminAnnouncements({ list: db.listAnnouncements(40), activeNow: db.stats().active, flash: takeFlash(req, res) })), AN);
route('POST', '/admin/announcements', async (req, res) => {
  const b = await readBody(req);
  try { db.createAnnouncement({ message: b.message, level: b.level, minutes: b.minutes }); act(req, 'Sent announcement', String(b.message).slice(0, 120)); }
  catch (e) { return redirect(res, '/admin/announcements', flashCookie('error', e.message)); }
  redirect(res, '/admin/announcements', flashCookie('ok', b.level === 'flash' ? 'Flash popup sent.' : 'Banner sent.'));
}, AN);
route('POST', '/admin/announcements/:id/end', (req, res, { params }) => { db.endAnnouncement(Number(params.id)); redirect(res, '/admin/announcements', flashCookie('ok', 'Announcement taken down.')); }, AN);
// ---------- branding ----------
const brandPage = (req, res) => { const b = brand.get();
  send(res, 200, BV.adminBranding({ b, warnings: brand.checkColours(b.primary, b.accent), hasLogo: brand.hasCustom('logo.png'), hasBg: brand.hasCustom('bg.jpg') || !!brand.get().wallpaper, wallpapers: brand.WALLPAPERS, wallpaper: brand.get().wallpaper, envDefaults: brand.defaultsFor(tenant.ctx()), flash: takeFlash(req, res), canColours: tenant.has('custom_colours'), canLogo: tenant.has('custom_logo') })); };
route('GET', '/admin/branding', brandPage, A);
route('POST', '/admin/branding', async (req, res) => {
  const b = await readBody(req);
  try { brand.saveSettings(b); } catch (e) { return redirect(res, '/admin/branding', flashCookie('error', e.message)); }
  act(req, 'Changed branding', `${brand.get().name} · ${brand.get().currency}`);
  const w = brand.checkColours(brand.get().primary, brand.get().accent);
  redirect(res, '/admin/branding', flashCookie(w.length ? 'error' : 'ok', w.length ? 'Saved, but check the colour warning below.' : 'Branding saved. It is live now.'));
}, A);
route('POST', '/admin/branding/reset', (req, res) => { brand.resetSettings(); redirect(res, '/admin/branding', flashCookie('ok', 'Name, contact and colours reset to defaults.')); }, A);
route('POST', '/admin/branding/logo', async (req, res) => {
  if (!tenant.has('custom_logo')) return json(res, 403, { ok: false, error: 'Your own logo is not included in your plan.' });
  const b = await readBody(req, 8e6);
  try { brand.saveLogoSet((b && b.images) || {}); json(res, 200, { ok: true }); } catch (e) { json(res, 400, { ok: false, error: e.message }); }
}, A);
route('POST', '/admin/branding/background', async (req, res) => {
  if (!tenant.has('custom_logo')) return json(res, 403, { ok: false, error: 'Your own background photo is not included in your plan.' });
  const b = await readBody(req, 5e6);
  try { brand.saveBackground(b && b.image); json(res, 200, { ok: true }); } catch (e) { json(res, 400, { ok: false, error: e.message }); }
}, A);
route('POST', '/admin/branding/wallpaper', async (req, res) => {
  const b = await readBody(req);
  try { brand.setWallpaper(String(b.id || '')); } catch (e) { return redirect(res, '/admin/branding#background', flashCookie('error', e.message)); }
  const w = brand.WALLPAPERS.find(x => x.id === b.id); act(req, 'Changed background', w ? w.name : b.id);
  redirect(res, '/admin/branding#background', flashCookie('ok', `Background changed to "${w ? w.name : b.id}". It is live now.`));
}, A);
route('POST', '/admin/branding/reset-images', async (req, res) => {
  const b = await readBody(req); brand.resetImages(b.which === 'background' ? 'background' : 'logo');
  redirect(res, '/admin/branding', flashCookie('ok', b.which === 'background' ? 'Background reset.' : 'Logo reset.'));
}, A);
route('GET', '/admin/plans', (req, res) => send(res, 200, V.plans({ plans: db.listPlans(true), flash: takeFlash(req, res) })), A);
route('POST', '/admin/plans', async (req, res) => {
  const b = await readBody(req); const mins = Math.round(Number(b.duration) * Number(b.unit));
  if (!String(b.name || '').trim() || String(b.name).length > 60 || !(mins > 0) || mins > 525600 || !(Number(b.price) >= 0) || Number(b.price) > 1e7) return redirect(res, '/admin/plans', flashCookie('error', 'Check the plan details.'));
  db.createPlan({ name: b.name.trim(), duration_minutes: mins, price: Number(b.price), ...planLimits(b) });
  act(req, 'Added plan', `${b.name.trim()} · ${Number(b.price)}`);
  redirect(res, '/admin/plans', flashCookie('ok', `Plan "${b.name}" added.`));
}, A);
// The plans most hotspots sell. Ones whose length the site already has are skipped.
const USUAL_PLANS = [
  { name: '1 Hour', duration_minutes: 60, price: 25, down_kbps: 3000, up_kbps: 1000 },
  { name: '1 Day', duration_minutes: 1440, price: 100, down_kbps: 5000, up_kbps: 2000 },
  { name: '1 Week', duration_minutes: 10080, price: 500, down_kbps: 5000, up_kbps: 2000 },
  { name: '1 Month', duration_minutes: 43200, price: 1500, down_kbps: 10000, up_kbps: 3000 },
];
route('POST', '/admin/plans/usual', (req, res) => {
  const have = new Set(db.listPlans(true).map(p => p.duration_minutes));
  const add = USUAL_PLANS.filter(p => !have.has(p.duration_minutes));
  for (const p of add) db.createPlan(p);
  if (!add.length) return redirect(res, '/admin/plans', flashCookie('ok', 'You already have 1 hour, 1 day, 1 week and 1 month plans.'));
  act(req, 'Added usual plans', add.map(p => p.name).join(', '));
  redirect(res, '/admin/plans', flashCookie('ok', `Added ${add.map(p => p.name).join(', ')}. Change any price with "Edit" next to the plan.`));
}, A);
// Speed and data limits: Mbps and MB/GB in the form, kbps and MB in the database
function planLimits(b) {
  const mbps = x => { const n = Number(x); return n > 0 && n <= 10000 ? Math.round(n * 1000) : null; };
  const data = Number(b.data_amount ?? b.data_limit_mb), mb = data > 0 ? Math.round(data * (b.data_unit === 'GB' ? 1024 : 1)) : null;
  return { down_kbps: mbps(b.down_mbps), up_kbps: mbps(b.up_mbps), data_limit_mb: mb && mb <= 10485760 ? mb : null };
}
route('POST', '/admin/plans/:id/limits', async (req, res, { params }) => {
  const p = db.getPlan(Number(params.id)); if (!p) return redirect(res, '/admin/plans');
  const b = await readBody(req); const lim = planLimits(b); db.setPlanLimits(p.id, lim);
  if (b.price !== undefined && b.price !== '') {
    const price = Number(b.price);
    if (!(price >= 0) || price > 1e7) return redirect(res, '/admin/plans', flashCookie('error', 'Check the price.'));
    if (price !== p.price) { db.setPlanPrice(p.id, price); act(req, 'Changed plan price', `${p.name}: ${p.price} → ${price}`); }
  }
  act(req, 'Changed plan limits', `${p.name}: ${V.fmtLimits(lim) || 'no limits'}`);
  redirect(res, '/admin/plans', flashCookie('ok', `"${p.name}" saved. New sales and connections use it straight away.`));
}, A);
route('POST', '/admin/plans/:id/toggle', (req, res, { params }) => { db.togglePlan(Number(params.id)); const pl = db.getPlan(Number(params.id)); if (pl) act(req, pl.active ? 'Showed plan' : 'Hid plan', pl.name); redirect(res, '/admin/plans'); }, A);
route('GET', '/admin/export.csv', (req, res, { query }) => {
  const rows = db.listVouchers({ q: query.q, status: query.status, batch: query.batch, limit: 5000 });
  const cols = ['code', 'plan_name', 'price', 'status', 'batch_id', 'device_mac', 'device_ip', 'first_used_at', 'expires_at', 'created_at'];
  const csv = [cols.join(','), ...rows.map(r => cols.map(c => { let v = String(r[c] ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; }).join(','))].join('\n');
  act(req, 'Exported vouchers', `${rows.length} rows`);
  send(res, 200, csv, 'text/csv', { 'Content-Disposition': 'attachment; filename="vouchers.csv"' });
}, A);

// ---------- Team: cashiers, resellers, activity log (site admin only) ----------
const show = () => ({ staff: tenant.has('staff'), agents: tenant.has('agents') });
const fx = (req, res) => takeFlash(req, res);
route('GET', '/admin/team', (req, res) => {
  const users = db.listUsers('cashier'); const since = new Date().toISOString().slice(0, 10) + 'T00:00:00';
  const madeToday = Object.fromEntries(users.map(u => [u.username, db.countBatchesBy('cashier:' + u.username, since)]));
  send(res, 200, SV.cashiers({ users, madeToday, show: show(), flash: fx(req, res), host: hostLabel(req) + tenant.base() }));
}, A);
route('GET', '/admin/team/agents', (req, res) => send(res, 200, SV.agents({ list: tenant.has('agents') ? db.agentSummary() : [], show: show(), flash: fx(req, res), host: hostLabel(req) + tenant.base() })), A);
route('GET', '/admin/team/activity', (req, res, { query }) => {
  const actorQ = String(query.actor || '');
  send(res, 200, SV.activity({ rows: tenant.has('staff') ? db.listActivity({ actor: actorQ || null }) : [], actors: db.activityActors(), actor: actorQ, show: show() }));
}, A);
route('POST', '/admin/team/users', async (req, res) => {
  const b = await readBody(req); const role = b.role === 'agent' ? 'agent' : 'cashier';
  const back = role === 'agent' ? '/admin/team/agents' : '/admin/team';
  const err = m => redirect(res, back, flashCookie('error', m));
  if (!tenant.has(role === 'agent' ? 'agents' : 'staff')) return err(`${tenant.FEATURES[role === 'agent' ? 'agents' : 'staff']} isn't included in your plan.`);
  const name = String(b.name || '').trim(), username = String(b.username || '').trim().toLowerCase();
  if (!name || name.length > 60) return err('Enter a name.');
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) return err('Username: 3–30 letters, numbers, dots, dashes or underscores, no spaces.');
  if (db.getUserByUsername(username)) return err(`The username "${username}" is already used.`);
  if (String(b.password || '').length < 6) return err('Password must be at least 6 characters.');
  const commission = role === 'agent' ? Number(b.commission) : 0;
  if (!(commission >= 0 && commission <= 90)) return err('Commission must be between 0 and 90%.');
  db.createUser({ role, name, username, pwHash: auth.hashPassword(b.password), phone: String(b.phone || '').trim().slice(0, 20), commission });
  act(req, role === 'agent' ? 'Added reseller' : 'Added cashier', `${name} (${username})${role === 'agent' ? ` · ${commission}%` : ''}`);
  redirect(res, back, flashCookie('ok', `${name} added. Give them their username "${username}" and password.`));
}, A);
route('POST', '/admin/team/users/:id/:action', async (req, res, { params }) => {
  const u = db.getUser(Number(params.id)); const b = await readBody(req);
  if (!u) return redirect(res, '/admin/team', flashCookie('error', 'Not found.'));
  const back = u.role === 'agent' ? `/admin/team/agents/${u.id}` : '/admin/team';
  const who = `${u.name} (${u.username})`;
  if (params.action === 'deactivate' || params.action === 'activate') {
    db.updateUser(u.id, { active: params.action === 'activate' ? 1 : 0 });
    act(req, params.action === 'activate' ? 'Switched on' : 'Switched off', `${u.role === 'agent' ? 'Reseller' : 'Cashier'} ${who}`);
    return redirect(res, back, flashCookie('ok', `${u.name} switched ${params.action === 'activate' ? 'on' : 'off'}.`));
  }
  if (params.action === 'password') {
    if (String(b.password || '').length < 6) return redirect(res, back, flashCookie('error', 'Password must be at least 6 characters.'));
    db.updateUser(u.id, { pw_hash: auth.hashPassword(b.password) }); act(req, 'Set new password', who);
    return redirect(res, back, flashCookie('ok', `New password set for ${u.name}.`));
  }
  send(res, 404, 'Not found', 'text/plain');
}, A);
route('GET', '/admin/team/agents/:id', (req, res, { params }) => {
  const a = db.getUser(Number(params.id));
  if (!a || a.role !== 'agent') return redirect(res, '/admin/team/agents', flashCookie('error', 'Reseller not found.'));
  send(res, 200, SV.agentDetail({ a, ledger: db.agentLedger(a.id), batches: db.agentBatches(a.id), flash: fx(req, res) }));
}, { ...A, feature: 'agents', title: 'Team' });
route('POST', '/admin/team/agents/:id/:action', async (req, res, { params }) => {
  const a = db.getUser(Number(params.id)); const b = await readBody(req);
  if (!a || a.role !== 'agent') return redirect(res, '/admin/team/agents', flashCookie('error', 'Reseller not found.'));
  const back = (t, m) => redirect(res, `/admin/team/agents/${a.id}`, flashCookie(t, m));
  const amount = Math.round(Number(b.amount) * 100) / 100, note = String(b.note || '').trim().slice(0, 120);
  try {
    if (params.action === 'topup') {
      if (!(amount > 0 && amount < 1e8)) return back('error', 'Enter the amount you received.');
      db.agentCredit(a.id, amount, 'topup', note, tenant.ctx().user.name); act(req, 'Topped up reseller', `${a.name}: +${amount}${note ? ' · ' + note : ''}`);
      return back('ok', `Added ${V.money(amount)}. New balance ${V.money(db.getUser(a.id).balance)}.`);
    }
    if (params.action === 'adjust') {
      if (!amount || Math.abs(amount) >= 1e8) return back('error', 'Enter an amount.');
      if (!note) return back('error', 'Give a reason for the correction.');
      db.agentCredit(a.id, amount, 'adjust', note, tenant.ctx().user.name); act(req, 'Corrected reseller balance', `${a.name}: ${amount} · ${note}`);
      return back('ok', 'Balance corrected.');
    }
    if (params.action === 'commission') {
      const c = Number(b.commission); if (!(c >= 0 && c <= 90)) return back('error', 'Commission must be between 0 and 90%.');
      db.updateUser(a.id, { commission: c }); act(req, 'Changed commission', `${a.name}: ${a.commission}% → ${c}%`);
      return back('ok', 'Commission saved.');
    }
  } catch (e) { return back('error', e.message); }
  send(res, 404, 'Not found', 'text/plain');
}, { ...A, feature: 'agents', title: 'Team' });

// ---------- reseller (agent) portal ----------
const agentOff = res => send(res, 404, V.portal({ error: 'Page not found.', plans: [], params: {} }));
route('GET', '/agent/login', (req, res) => tenant.has('agents') ? send(res, 200, SV.agentLogin({})) : agentOff(res));
route('POST', '/agent/login', async (req, res) => {
  if (!tenant.has('agents')) return agentOff(res);
  const { username = '', password = '' } = await readBody(req);
  if (limited('agent:' + clientIp(req))) return send(res, 429, SV.agentLogin({ error: 'Too many attempts. Wait 10 minutes.' }));
  const u = db.getUserByUsername(username);
  if (!(u && u.role === 'agent' && u.active && auth.checkPassword(password, u.pw_hash))) {
    failed('agent:' + clientIp(req)); return send(res, 401, SV.agentLogin({ error: u && u.role === 'agent' && !u.active ? 'Your account is switched off. Contact us.' : 'Wrong username or password.' }));
  }
  act(req, 'Signed in', null, 'agent:' + u.username);
  redirect(res, '/agent', { 'Set-Cookie': agentCookie(u.id) });
});
route('POST', '/agent/logout', (req, res) => redirect(res, '/agent/login', { 'Set-Cookie': `${CK('asid')}=; Path=${tenant.cookiePath()}; Max-Age=0` }));
route('GET', '/agent', (req, res) => {
  if (!tenant.has('agents')) return agentOff(res);
  const a = sessionAgent(req); if (!a) return redirect(res, '/agent/login');
  send(res, 200, SV.agentHome({ a, plans: db.listPlans(), batches: db.agentBatches(a.id), ledger: db.agentLedger(a.id, 30), flash: takeFlash(req, res) }));
});
route('POST', '/agent/buy', async (req, res) => {
  const a = sessionAgent(req); if (!a) return redirect(res, '/agent/login');
  const b = await readBody(req);
  try {
    const r = db.agentBuy(a.id, Number(b.plan_id), b.quantity);
    act(req, 'Bought vouchers', `${b.quantity} × ${db.getPlan(Number(b.plan_id))?.name} for ${r.cost} (batch #${r.batchId})`, 'agent:' + a.username);
    redirect(res, `/agent/batches/${r.batchId}/print`);
  } catch (e) { redirect(res, '/agent', flashCookie('error', e.message)); }
});
route('GET', '/agent/batches/:id/print', (req, res, { params }) => {
  const a = sessionAgent(req); if (!a) return redirect(res, '/agent/login');
  const batch = db.listBatches().find(x => x.id === Number(params.id) && x.agent_id === a.id);
  if (!batch) return redirect(res, '/agent', flashCookie('error', 'Batch not found.'));
  send(res, 200, V.print({ batch, rows: db.listVouchers({ batch: batch.id, limit: 5000 }).reverse(), portalUrl: tenant.ctx().main ? PORTAL_URL : hostLabel(req) + tenant.base(), back: '/agent' }));
});

// ---------- Routers (list, add, settings) ----------
// ---------- MikroTik "fetch" mode: the router calls these every minute ----------
const syncApiBase = (req, row) => publicUrl(req) + `api/mikrotik/${row.sync_token}/`;
function ensureSyncToken(row) { if (!row.sync_token) { row.sync_token = crypto.randomBytes(24).toString('base64url'); db.setRouterSync(row.id, { sync_token: row.sync_token }); } return row.sync_token; }
route('GET', '/api/mikrotik/:token/login.html', (req, res, { params }) => {
  const r = db.routerBySyncToken(params.token); if (!r) return send(res, 404, 'Not found', 'text/plain');
  send(res, 200, routers.get('mikrotik').loginHtml({ portal: publicUrl(req) + `r/${r.id}/` }), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
});
route('POST', '/api/mikrotik/:token/sync', async (req, res, { params }) => {
  const r = db.routerBySyncToken(params.token);
  const reply = (code, text) => send(res, code, text, 'text/plain; charset=utf-8', { 'Cache-Control': 'no-store' });
  if (!r) return reply(404, ':log warning "Blue Hub: this router key is not valid any more. Run the setup script again."\r\n');
  if (!r.active) return reply(200, ':log info "Blue Hub: this router is switched off in Blue Hub."\r\n');
  const b = await readBody(req), now = new Date().toISOString(), kick = [], remove = new Set();
  let started = 0;
  // 1. Who is online: start their voucher's clock, count their data, and end sessions that shouldn't be there
  const online = mikrotik.parseReport(b.s);
  for (const s of online) {
    const v = db.getVoucher(s.code); if (!v) { kick.push({ code: s.code, mac: s.mac }); continue; }
    const res1 = db.redeem(v.code, { mac: routers.normMac(s.mac), routerId: r.id });
    if (!res1.ok) { kick.push({ code: v.code, mac: s.mac }); if (/expired|disabled/.test(res1.error)) remove.add(v.code); continue; }
    if (res1.firstUse) { started++; db.logActivity('router', 'Code started on router', `${r.name} · code ${v.code} · device ${routers.normMac(s.mac) || s.mac}`); }
    db.recordUsage(`mt${r.id}-${s.id}-${v.code}`, v.code, s.bytes);
    if (v.data_limit_mb && db.dataUsed(v.code) >= v.data_limit_mb * 1048576) { kick.push({ code: v.code }); remove.add(v.code); }
  }
  // 2. Codes that stopped working since the last sync
  const since = r.sync_at ? new Date(Date.parse(r.sync_at) - 10 * 60e3).toISOString() : new Date(Date.now() - 2 * 86400e3).toISOString();
  for (const c of db.vouchersEndedSince(since)) remove.add(c);
  // 3. New codes the router doesn't have yet (up to 400 at a time; the rest come next minute)
  const add = db.vouchersForRouter(r.sync_cursor || 0, 400);
  const cursor = add.length === 400 ? add[add.length - 1].id : Math.max(r.sync_cursor || 0, db.maxVoucherId());
  const plans = db.listPlans(true);
  const text = mikrotik.syncReply({ plans, add: add.map(v => ({ ...v, seconds: v.first_used_at ? routers.secondsLeft(v) : v.duration_minutes * 60 })), remove: [...remove], kick,
    note: `Blue Hub: ${add.length} new code(s), ${online.length} online` });
  const info = { online: online.length, added: add.length, removed: remove.size, started };
  db.setRouterSync(r.id, { sync_cursor: cursor, sync_at: now, sync_info: JSON.stringify(info) });
  db.touchRouter(r.id, `Synced: ${add.length} new code(s), ${online.length} online${started ? `, ${started} started` : ''}`);
  reply(200, text);
});
route('GET', '/admin/router/:rid/setup.rsc', (req, res, { params, query }) => {
  const r = routerRow(res, params.rid); if (!r) return; ensureSyncToken(r);
  try {
    const text = mikrotik.setupScript({ name: r.name, apiBase: syncApiBase(req, r), host: hostLabel(req).replace(/:\d+$/, ''), kind: query.kind === 'existing' ? 'existing' : 'new', lan: query.lan || 'bridge', wan: query.wan || 'ether1', network: query.network || '10.5.50.0/24' });
    send(res, 200, text, 'text/plain; charset=utf-8', query.download ? { 'Content-Disposition': `attachment; filename="bluehub-setup.rsc"` } : {});
  } catch (e) { send(res, 400, e.message, 'text/plain; charset=utf-8'); }
}, A);
route('POST', '/admin/router/:rid/sync-key', (req, res, { params }) => {
  const r = routerRow(res, params.rid); if (!r) return;
  db.setRouterSync(r.id, { sync_token: crypto.randomBytes(24).toString('base64url'), sync_cursor: 0, sync_at: null, sync_info: null });
  act(req, 'Made a new router key', r.name);
  redirect(res, `/admin/router/${r.id}`, flashCookie('ok', 'New key made. Copy the new setup script and run it on the router again.'));
}, A);
const routerSetupCtx = (req, row) => { const radius = radiusInfo(req);
  return { portal: publicUrl(req) + `r/${row.id}/`, host: hostLabel(req).replace(/:\d+$/, ''), base: tenant.base() + `/r/${row.id}`, radius: { ...radius, nasId: row.nas_id || defaultNas(row.id) }, s: routerCfg(row), ip: radius.ip }; };
const routerEvents = row => db.listActivity({ actor: 'router', limit: 200 }).filter(e => !row || String(e.detail || '').startsWith(row.name)).slice(0, 30);
route('GET', '/admin/router', (req, res) => {
  migrateLegacyRouter(); const list = db.listRouters();
  send(res, 200, RV.routersList({ routers: list, locs: locInfo(), drivers: routers.list(), radius: radiusInfo(req), radiusOn: !!radiusRunning,
    needRadius: list.some(r => r.active && routers.needsRadius(routers.get(r.type), routerCfg(r))), events: routerEvents(null), flash: takeFlash(req, res) }));
}, A);
// Locations = the places a client's routers are in (the router's "Location" name). Vouchers work at all of them.
// The client's Blue Hub plan says how many they may have (0 = no limit).
const locInfo = (exceptId = null) => { const seen = new Map();
  for (const r of db.listRouters()) { const n = String(r.location || '').trim(); if (n && r.id !== exceptId && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n); }
  return { names: [...seen.values()], limit: tenant.locLimit() }; };
// "broad street" typed later is saved as the existing "Broad Street", so one place is never split in two
const sameLocation = (loc, exceptId = null) => { const v = String(loc || '').trim().slice(0, 80); return locInfo(exceptId).names.find(n => n.toLowerCase() === v.toLowerCase()) || v; };
function locationProblem(loc, exceptId = null) {
  const key = String(loc || '').trim().toLowerCase(), L = locInfo(exceptId);
  if (!key || !L.limit || L.names.some(n => n.toLowerCase() === key) || L.names.length < L.limit) return '';
  return `Your plan allows ${L.limit === 1 ? '1 location' : L.limit + ' locations'} (${L.names.join(', ')}). Pick ${L.names.length === 1 ? 'that location' : 'one of those'} for this router, or upgrade your plan on the Account page to add another location.`;
}
route('GET', '/admin/router/new', (req, res) => send(res, 200, RV.routerNew({ drivers: routers.list(), locs: locInfo() })), A);
route('POST', '/admin/router/new', async (req, res) => {
  const b = await readBody(req); const d = routers.get(b.type);
  const name = String(b.name || '').trim().slice(0, 60), location = String(b.location || '').trim().slice(0, 80);
  if (!name) return send(res, 400, RV.routerNew({ drivers: routers.list(), values: b, locs: locInfo(), error: 'Give the router a name, e.g. "Main shop router".' }));
  if (!d) return send(res, 400, RV.routerNew({ drivers: routers.list(), values: b, locs: locInfo(), error: 'Pick the router brand.' }));
  { const why = locationProblem(location); if (why) return send(res, 400, RV.routerNew({ drivers: routers.list(), values: b, locs: locInfo(), error: why })); }
  const cfg = {}; for (const f of d.fields) if (f.default != null) cfg[f.key] = f.default;
  const id = db.createRouter({ name, location: sameLocation(location), type: d.id, cfg: JSON.stringify(cfg) });
  db.updateRouter(id, { nas_id: defaultNas(id) }); radiusSites.at = 0;
  act(req, 'Added router', `${name} (${d.name.split(' (')[0]})`);
  redirect(res, `/admin/router/${id}`, flashCookie('ok', `${name} added. Fill in its connection details and follow the steps.`));
}, A);
route('POST', '/admin/router/radius-secret', (req, res) => {
  db.setSettings({ router_radius_secret: crypto.randomBytes(15).toString('base64url') }); radiusSites.at = 0; act(req, 'Made a new RADIUS secret');
  redirect(res, '/admin/router', flashCookie('ok', 'New shared secret made. Enter it on each RADIUS router.'));
}, A);
const routerRow = (res, id) => { const r = db.getRouter(Number(id)); if (!r || !routers.get(r.type)) { redirect(res, '/admin/router', flashCookie('error', 'Router not found.')); return null; } return r; };
// Is the router in touch? (fetch mode)
function syncStatus(r) {
  if (!r.sync_at) return { state: 'wait', text: 'Waiting for the router. Run the setup script on it.' };
  const mins = (Date.now() - Date.parse(r.sync_at)) / 60e3; let info = {}; try { info = JSON.parse(r.sync_info || '{}'); } catch {}
  const ago = mins < 1 ? 'less than a minute ago' : mins < 90 ? Math.round(mins) + ' min ago' : Math.round(mins / 60) + ' h ago';
  const codes = r.sync_cursor ? db.vouchersForRouter(0, 100000).filter(v => v.id <= r.sync_cursor).length : 0;
  return { state: mins <= 3 ? 'ok' : 'down', ago, online: info.online || 0, codes,
    text: mins <= 3 ? `Connected. Last contact ${ago}.` : `No contact since ${ago}. Check the router is switched on and online.` };
}
// Controllers we call (Omada, UniFi): judged by the last thing that happened
const GUIDED = ['omada', 'unifi'];
function apiStatus(r) {
  const ev = String(r.last_event || ''), at = r.last_seen_at ? Date.parse(r.last_seen_at) : 0;
  const mins = at ? (Date.now() - at) / 60e3 : 0, ago = mins < 1 ? 'less than a minute ago' : mins < 90 ? Math.round(mins) + ' min ago' : mins < 2880 ? Math.round(mins / 60) + ' h ago' : Math.round(mins / 1440) + ' days ago';
  if (!at || !ev) return { state: 'wait', label: 'Not tested yet', text: 'Save the details, then press "Test connection".' };
  if (/^Hand-off failed|failed/i.test(ev)) return { state: 'down', label: 'Something went wrong', text: `${ev.replace(/^Hand-off failed: /, '')} (${ago})` };
  if (/^Customer signed in/.test(ev)) return { state: 'ok', label: 'Working', text: `Last customer let in ${ago}.` };
  return { state: 'ok', label: 'Connected to the controller', text: `Test passed ${ago}. Now connect a phone to the WiFi and try a code.` };
}
route('GET', '/admin/router/:rid/status.json', (req, res, { params }) => { const r = routerRow(res, params.rid); if (!r) return;
  if (GUIDED.includes(r.type)) return json(res, 200, apiStatus(r));
  const st = syncStatus(r); json(res, 200, { ...st, label: st.state === 'ok' ? `Connected · ${st.codes} code${st.codes === 1 ? '' : 's'} on the router · ${st.online} online` : st.state === 'down' ? 'Not in touch' : 'Waiting for the router' }); }, A);
route('GET', '/admin/router/:rid', (req, res, { params, query }) => {
  const r = routerRow(res, params.rid); if (!r) return; const d = routers.get(r.type); const cfg = routerCfg(r);
  let wizard = null;
  if (d.wizard && d.wizard(cfg)) {
    ensureSyncToken(r);
    const opts = { kind: query.kind === 'existing' ? 'existing' : 'new', lan: String(query.lan || 'bridge').slice(0, 40), wan: String(query.wan || 'ether1').slice(0, 40), network: String(query.network || '10.5.50.0/24').slice(0, 20) };
    let script = '', error = '';
    try { script = mikrotik.setupScript({ name: r.name, apiBase: syncApiBase(req, r), host: hostLabel(req).replace(/:\d+$/, ''), ...opts }); } catch (e) { error = e.message; }
    wizard = { opts, script, error, status: syncStatus(r) };
  }
  const ctx = routerSetupCtx(req, r);
  const guide = GUIDED.includes(r.type) ? { brand: r.type, ctx, status: apiStatus(r), saved: Object.fromEntries(d.fields.map(f => [f.key, !!cfg[f.key]])) } : null;
  send(res, 200, RV.routerEdit({ r, d, cfg, ctx, locs: locInfo(), radius: radiusInfo(req), radiusOn: !!radiusRunning, events: routerEvents(r),
    flash: takeFlash(req, res), hasLogin: !!d.loginHtml, needsR: routers.needsRadius(d, cfg), wizard, guide }));
}, A);
route('POST', '/admin/router/:rid', async (req, res, { params }) => {
  const r = routerRow(res, params.rid); if (!r) return; const d = routers.get(r.type); const b = await readBody(req);
  const back = (t, m) => redirect(res, `/admin/router/${r.id}`, flashCookie(t, m));
  let out = {}; try { out = JSON.parse(r.cfg || '{}'); } catch {}
  for (const f of d.fields) {
    const v = String(b[f.key] ?? '').trim().slice(0, 500);
    if (f.secret) { if (v) out[f.key] = encS(v); }
    else if (f.type === 'select') { if (f.options.some(([o]) => o === v)) out[f.key] = v; }
    else out[f.key] = v;
    if (f.key.endsWith('_url') && out[f.key] && !/^https?:\/\/[^\s]+$/i.test(out[f.key])) return back('error', `${f.label}: start the address with http:// or https://`);
  }
  out.allowed_hosts = String(b.allowed_hosts || '').toLowerCase().replace(/[^a-z0-9.,\-]/g, '').slice(0, 300);
  const name = String(b.name || '').trim().slice(0, 60) || r.name;
  const nas = String(b.nas_id || '').trim();
  if (nas && !/^[A-Za-z0-9._-]{3,40}$/.test(nas)) return back('error', 'NAS-Identifier: 3–40 letters, numbers, dots, dashes or underscores.');
  if (nas && db.listRouters().some(x => x.id !== r.id && (x.nas_id || '').toLowerCase() === nas.toLowerCase())) return back('error', 'Another router already uses that NAS-Identifier.');
  { const why = locationProblem(b.location, r.id); if (why) return back('error', why); }
  db.updateRouter(r.id, { name, location: sameLocation(b.location, r.id) || null, cfg: JSON.stringify(out), nas_id: nas || defaultNas(r.id), notes: String(b.notes || '').trim().slice(0, 500) || null });
  radiusSites.at = 0; act(req, 'Saved router settings', name);
  const missing = d.fields.filter(f => f.required && !out[f.key]).map(f => f.label);
  back(missing.length ? 'error' : 'ok', missing.length ? `Saved. Still needed: ${missing.join(', ')}.` : 'Router saved.');
}, A);
route('POST', '/admin/router/:rid/test', async (req, res, { params }) => {
  const r = routerRow(res, params.rid); if (!r) return; const d = routers.get(r.type);
  const back = (t, m) => redirect(res, `/admin/router/${r.id}`, flashCookie(t, m));
  if (!d.test) return back('error', 'Nothing to test for this router.');
  try { const msg = await d.test(routerCfg(r)); routerLog(req, 'Connection test passed', `${r.name}: ${msg}`); db.touchRouter(r.id, 'Connection test passed'); back('ok', msg); }
  catch (e) { routerLog(req, 'Connection test failed', `${r.name}: ${e.message}`); db.touchRouter(r.id, 'Connection test failed: ' + e.message); back('error', `Test failed: ${e.message}`); }
}, A);
route('POST', '/admin/router/:rid/toggle', (req, res, { params }) => {
  const r = routerRow(res, params.rid); if (!r) return; db.updateRouter(r.id, { active: r.active ? 0 : 1 }); radiusSites.at = 0;
  act(req, r.active ? 'Switched off router' : 'Switched on router', r.name); redirect(res, `/admin/router/${r.id}`, flashCookie('ok', `${r.name} switched ${r.active ? 'off' : 'on'}.`));
}, A);
route('POST', '/admin/router/:rid/delete', (req, res, { params }) => {
  const r = routerRow(res, params.rid); if (!r) return; db.deleteRouter(r.id); radiusSites.at = 0;
  act(req, 'Removed router', r.name); redirect(res, '/admin/router', flashCookie('ok', `${r.name} removed.`));
}, A);
route('GET', '/admin/router/:rid/login.html', (req, res, { params }) => {
  const r = routerRow(res, params.rid); if (!r) return; const d = routers.get(r.type); if (!d.loginHtml) return send(res, 404, 'Not found', 'text/plain');
  send(res, 200, Buffer.from(d.loginHtml({ portal: routerSetupCtx(req, r).portal })), 'application/octet-stream', { 'Content-Disposition': `attachment; filename="${d.id === 'pfsense' ? 'captiveportal.html' : 'login.html'}"` });
}, A);

// ---------- client site: Account (plan, renewal, password) ----------
const TONLY = { admin: true, clientOnly: true };
const record = () => platform.get(tenant.slug());
route('GET', '/admin/account', (req, res) => { const c = record();
  send(res, 200, OV.account({ c: { ...c, effective: platform.effectiveStatus(c) }, plan: platform.planById(c.plan), plans: platform.plans(), settings: platform.settings(),
    pending: platform.pendingRenewal(c.id), history: platform.renewalsFor(c.id), periods: platform.RENEW_PERIODS, flash: takeFlash(req, res),
    pay: { currencies: platform.currencies(), methods: platform.payMethods().filter(m => m.on), paypal: require('./paypal').ready() } })); }, TONLY);
route('POST', '/admin/account/renew', async (req, res) => {
  const c = record(), b = await readBody(req);
  if (limited('renew:' + c.id, 8)) return redirect(res, '/admin/account#renew', flashCookie('error', 'Too many attempts. Wait 10 minutes.'));
  const wallet = (platform.PAY_METHODS.find(m => m.id === (b.method || 'mtn')) || {}).wallet;
  const phone = wallet ? normPhone(b.payer_phone) : String(b.payer_phone || '').trim();
  try { platform.requestRenewal(c.id, { ...b, payer_phone: phone }); } catch (e) { failed('renew:' + c.id); return redirect(res, '/admin/account#renew', flashCookie('error', e.message)); }
  const r = platform.pendingRenewal(c.id);
  act(req, 'Sent renewal payment', `${r.months} month(s), ${r.currency} ${r.amount}, ${platform.methodLabel(r.method)} ${r.txn}`);
  redirect(res, '/admin/account#renew', flashCookie('ok', 'Payment details sent. Your site will be renewed as soon as we confirm the payment.'));
}, TONLY);
// PayPal checkout: off until PAYPAL_CLIENT_ID + PAYPAL_SECRET are set
const PAYPAL = require('./paypal');
route('POST', '/admin/account/renew/paypal', async (req, res) => {
  const c = record(), b = await readBody(req);
  if (!PAYPAL.ready()) return redirect(res, '/admin/account#renew', flashCookie('error', 'PayPal checkout is not set up yet. Please pay another way.'));
  if (limited('paypal:' + c.id, 10)) return redirect(res, '/admin/account#renew', flashCookie('error', 'Too many attempts. Wait 10 minutes.'));
  let q; try { q = platform.paypalQuote(c.id, b); } catch (e) { return redirect(res, '/admin/account#renew', flashCookie('error', e.message)); }
  const back = origin(req) + tenant.base() + '/admin/account/renew/paypal/';
  try {
    const o = await PAYPAL.createOrder({ amount: q.amount, reference: `${c.slug}-${Date.now()}`, description: `Blue Hub ${q.plan.name}, ${q.months} month${q.months > 1 ? 's' : ''} (${c.slug})`, returnUrl: back + 'return', cancelUrl: back + 'cancel' });
    platform.savePaypalOrder(o.id, q);
    act(req, 'Started PayPal payment', `${q.months} month(s), USD ${q.amount}`);
    redirect(res, o.approveUrl);
  } catch (e) { failed('paypal:' + c.id); console.error('PayPal create:', e.message); redirect(res, '/admin/account#renew', flashCookie('error', "Couldn't open PayPal: " + e.message)); }
}, TONLY);
route('GET', '/admin/account/renew/paypal/return', async (req, res, { query }) => {
  const c = record(), id = String(query.token || '');
  if (!/^[A-Z0-9-]{5,40}$/i.test(id)) return redirect(res, '/admin/account#renew', flashCookie('error', 'That PayPal link is not valid.'));
  try {
    const cap = await PAYPAL.capture(id);
    const r = platform.finishPaypal(id, c.id, cap);
    if (!r.already) act(req, 'Paid with PayPal', `USD ${r.amount}, ${cap.captureId}`);
    redirect(res, '/admin/account#renew', flashCookie('ok', 'Thank you! Your PayPal payment went through and your site is renewed.'));
  } catch (e) { console.error('PayPal capture:', e.message); redirect(res, '/admin/account#renew', flashCookie('error', e.message)); }
}, TONLY);
route('GET', '/admin/account/renew/paypal/cancel', (req, res) => redirect(res, '/admin/account#renew', flashCookie('error', 'PayPal payment cancelled. Nothing was charged.')), TONLY);
route('POST', '/admin/account/renew/cancel', (req, res) => {
  platform.cancelRenewal(record().id); act(req, 'Cancelled renewal payment');
  redirect(res, '/admin/account#renew', flashCookie('ok', 'Cancelled. You can send the payment details again.'));
}, TONLY);
route('POST', '/admin/account/password', async (req, res) => {
  const b = await readBody(req); const c = record();
  if (limited('pw:' + clientIp(req))) return redirect(res, '/admin/account', flashCookie('error', 'Too many attempts. Wait 10 minutes.'));
  if (!platform.checkPassword(b.current || '', c.pw_hash)) { failed('pw:' + clientIp(req)); return redirect(res, '/admin/account', flashCookie('error', 'Your current password is wrong.')); }
  if (b.password !== b.password2) return redirect(res, '/admin/account', flashCookie('error', 'The new passwords do not match.'));
  try { platform.setPassword(c.id, b.password); } catch (e) { return redirect(res, '/admin/account', flashCookie('error', e.message)); }
  act(req, 'Changed admin password'); redirect(res, '/admin/account', flashCookie('ok', 'Password changed.'));
}, TONLY);

// ---------- public sign-up for new client sites ----------
// Landing page for businesses, with the sign-up form built in
route('GET', '/business', (req, res) => send(res, 200, LV.landing({ plans: platform.plans(), settings: platform.settings(), host: hostLabel(req) })), { mainOnly: true });
route('GET', '/business/signin', (req, res, { query }) => {
  const site = String(query.site || '').trim().toLowerCase().replace(/^https?:\/\/[^/]+\//, '').replace(/^\/+|\/.*$/g, '');
  const c = site && platform.get(site);
  if (c) return redirect(res, `/${c.slug}/admin/login`);
  send(res, 404, LV.landing({ plans: platform.plans(), settings: platform.settings(), host: hostLabel(req), signinSite: site,
    signinError: site ? `We couldn't find a site called "${site}". Check the spelling, or create a new site below.` : 'Type your site name.' }));
}, { mainOnly: true });
// Public contact page: messages land in the Control Panel inbox
// Terms of Service and Privacy Policy (one copy, for Blue Hub and every client site)
route('GET', '/terms', (req, res) => send(res, 200, LV.legal({ kind: 'terms', settings: platform.settings(), host: hostLabel(req) })), { mainOnly: true });
route('GET', '/privacy', (req, res) => send(res, 200, LV.legal({ kind: 'privacy', settings: platform.settings(), host: hostLabel(req) })), { mainOnly: true });
route('GET', '/contact', (req, res, { query }) => send(res, 200, LV.contact({ settings: platform.settings(), topics: platform.TOPICS, sent: query.sent === '1' })), { mainOnly: true });
route('POST', '/contact', async (req, res) => {
  const b = await readBody(req);
  const again = (error, code = 400) => send(res, code, LV.contact({ settings: platform.settings(), topics: platform.TOPICS, values: b, error }));
  if (b.website) return redirect(res, '/contact?sent=1#message');          // honeypot: bots fill the hidden field
  if (limited('contact:' + clientIp(req), 5)) return again('You have sent several messages already. Please wait a few minutes, or call us.', 429);
  if (b.phone && !normPhone(b.phone)) return again('Please check the mobile number, for example 0881234567.');
  try { platform.addMessage({ ...b, phone: b.phone ? normPhone(b.phone) : '' }); } catch (e) { return again(e.message); }
  failed('contact:' + clientIp(req));
  redirect(res, '/contact?sent=1#message');
}, { mainOnly: true });
route('GET', '/signup', (req, res) => send(res, 200, OV.signup({ plans: platform.plans(), settings: platform.settings(), host: hostLabel(req) })), { mainOnly: true });
route('POST', '/signup', async (req, res) => {
  const b = await readBody(req); const plans = platform.plans(), settings = platform.settings();
  const again = error => send(res, 400, b.from === 'landing'
    ? LV.landing({ plans, settings, values: b, error, host: hostLabel(req) })
    : OV.signup({ plans, settings, values: b, error, host: hostLabel(req) }));
  if (limited('signup:' + clientIp(req), 5)) return again('Too many sign-ups from this connection. Please try again later.');
  let c;
  try { c = platform.signup({ ...b, phone: normPhone(b.phone) }); } catch (e) { return again(e.message); }
  failed('signup:' + clientIp(req));             // counts towards the hourly limit
  emails.onSignup(c, { origin: origin(req), brand: brand.get().name });
  send(res, 200, OV.signupDone({ c, settings, host: hostLabel(req) }));
}, { mainOnly: true });

// ---------- owner Control Panel ----------
const O = { owner: true, mainOnly: true };
const siteCtx = c => ({ slug: c.slug, base: '/' + c.slug, main: false, record: c, features: platform.featuresFor(c) });
const siteSummary = c => tenant.run(siteCtx(c), () => ({ stats: db.stats(), currency: brand.get().currency }));
const ownerFlash = (req, res) => takeFlash(req, res);
route('GET', '/owner/login', (req, res) => isOwner(req) ? redirect(res, '/owner') : send(res, 200, OV.login({})), { mainOnly: true });
route('POST', '/owner/login', async (req, res) => {
  const { username = '', password = '' } = await readBody(req);
  if (limited('owner:' + clientIp(req), 5)) return send(res, 429, OV.login({ error: 'Too many attempts. Wait 10 minutes.' }));
  const userOk = crypto.timingSafeEqual(sha(String(username).trim().toLowerCase()), sha(OWNER_USERNAME));
  const passOk = crypto.timingSafeEqual(sha(password), sha(OWNER_PASSWORD));
  if (!(userOk && passOk)) { failed('owner:' + clientIp(req)); return send(res, 401, OV.login({ error: 'Wrong username or password.' })); }
  // 2-step sign-in: password is right, now the code from the app (unless this device is remembered)
  if (platform.ownerSec().on && !trustedDevice(req)) return redirect(res, '/owner/login/code', { 'Set-Cookie': `o2fa=${encodeURIComponent(sign('o2fa::' + (Date.now() + 5 * 60e3)))}; Path=/owner; HttpOnly; SameSite=Strict; Max-Age=300${secure}` });
  redirect(res, '/owner', { 'Set-Cookie': ownerSession() });
}, { mainOnly: true });
const ownerSession = () => `osid=${encodeURIComponent(sign('owner::' + (Date.now() + 8 * 3600e3)))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secure}`;

// ---------- 2-step sign-in for the owner (authenticator app) ----------
// The app's secret is stored encrypted with a key from SESSION_SECRET (or, if that isn't set, the owner password), so it survives restarts.
const K2FA = crypto.createHash('sha256').update('owner-2fa:' + (process.env.SESSION_SECRET || OWNER_PASSWORD)).digest();
const enc2 = v => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', K2FA, iv); const e = Buffer.concat([c.update(v, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), e]).toString('base64'); };
const dec2 = v => { try { const b = Buffer.from(String(v || ''), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', K2FA, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); } catch { return null; } };
const pending2fa = req => { const v = unsign(cookies(req).o2fa); return !!v && v.startsWith('o2fa::') && Number(v.slice(6)) > Date.now(); };
// "Remember this device for 30 days": tied to the current setup, so turning 2-step off and on again forgets all devices
function trustedDevice(req) { const v = unsign(cookies(req).otd) || ''; const [k, ver, exp] = v.split('::'); return k === 'otd' && Number(ver) === platform.ownerSec().ver && Number(exp) > Date.now(); }
const trustCookie = () => `otd=${encodeURIComponent(sign(`otd::${platform.ownerSec().ver}::${Date.now() + 30 * 86400e3}`))}; Path=/owner; HttpOnly; SameSite=Strict; Max-Age=${30 * 86400}${secure}`;
// Checks a code from the app, or a backup code (used once). Returns 'app', 'backup' or null.
function check2fa(code) {
  const sec = platform.ownerSec(), raw = String(code || '').trim();
  if (/^\d[\d\s]{4,8}$/.test(raw)) {
    const secret = dec2(sec.secret); if (!secret) throw new Error("2-step sign-in can't be checked on this server. See the help below.");
    const st = TOTP.verify(secret, raw, { lastStep: sec.last }); if (st == null) return null;
    platform.setOwnerSec({ last: st }); return 'app';
  }
  const h = TOTP.hashCode(raw), i = (sec.backup || []).indexOf(h);
  if (i < 0) return null;
  platform.setOwnerSec({ backup: sec.backup.filter((_, j) => j !== i) }); return 'backup';
}
// Emergency switch: set OWNER_2FA_RESET=1 on the server to turn 2-step sign-in off (then remove it again)
if (process.env.OWNER_2FA_RESET === '1' && platform.ownerSec().on) { platform.setOwnerSec({ on: false, secret: null, pending: null, backup: [], ver: platform.ownerSec().ver + 1 }); console.log('OWNER_2FA_RESET: 2-step sign-in turned off'); }

route('GET', '/owner/login/code', (req, res) => pending2fa(req) && platform.ownerSec().on ? send(res, 200, OV.login2({})) : redirect(res, '/owner/login'), { mainOnly: true });
route('POST', '/owner/login/code', async (req, res) => {
  if (!pending2fa(req) || !platform.ownerSec().on) return redirect(res, '/owner/login');
  const b = await readBody(req), ip = clientIp(req);
  if (limited('owner2fa:' + ip, 6)) return send(res, 429, OV.login2({ error: 'Too many wrong codes. Wait 10 minutes, then sign in again.' }));
  let how; try { how = check2fa(b.code); } catch (e) { return send(res, 500, OV.login2({ error: e.message })); }
  if (!how) { failed('owner2fa:' + ip); return send(res, 401, OV.login2({ error: 'That code is not right. Check the newest code in your app and try again.' })); }
  const ck = [ownerSession(), 'o2fa=; Path=/owner; Max-Age=0']; if (b.remember === '1') ck.push(trustCookie());
  // after a backup code, go to Security so they see how many are left (and can make new ones)
  if (how === 'backup') platform.setOwnerSec({ note: new Date().toISOString() });
  redirect(res, how === 'backup' ? '/owner/security' : '/owner', { 'Set-Cookie': ck });
}, { mainOnly: true });

route('GET', '/owner/security', (req, res) => {
  const sec = platform.ownerSec(); let setup = null;
  if (!sec.on && sec.pending) { const secret = dec2(sec.pending); if (secret) { const u = TOTP.uri(secret, OWNER_USERNAME, 'Blue Hub Control Panel'); setup = { secret, qr: qrSvg(u, { logo: false }) }; } }
  send(res, 200, OV.security({ sec, setup, flash: ownerFlash(req, res), pending: platform.pendingCount(), trusted: trustedDevice(req), keySource: process.env.SESSION_SECRET ? 'session' : 'password' }), undefined, { 'Cache-Control': 'no-store' });
}, O);
route('POST', '/owner/security/:action', async (req, res, { params }) => {
  const b = await readBody(req), sec = platform.ownerSec();
  const back = (t, m) => redirect(res, '/owner/security', flashCookie(t, m));
  const showCodes = (codes, msg) => send(res, 200, OV.security({ sec: platform.ownerSec(), codes, flash: { type: 'ok', msg }, pending: platform.pendingCount() }), undefined, { 'Cache-Control': 'no-store' });
  switch (params.action) {
    case 'start': if (sec.on) return back('error', '2-step sign-in is already on.');
      platform.setOwnerSec({ pending: enc2(TOTP.newSecret()) }); return back('ok', 'Scan the QR code with your authenticator app.');
    case 'cancel': platform.setOwnerSec({ pending: null }); return back('ok', 'Set-up cancelled.');
    case 'confirm': {
      const secret = dec2(sec.pending); if (sec.on || !secret) return back('error', 'Start the set-up again.');
      const st = TOTP.verify(secret, b.code); if (st == null) return back('error', "That code didn't match. Make sure you scanned this QR code, then type the newest code from the app.");
      const codes = TOTP.backupCodes();
      platform.setOwnerSec({ on: true, secret: sec.pending, pending: null, last: st, backup: codes.map(TOTP.hashCode), ver: sec.ver + 1, note: null });
      act(req, 'Turned on 2-step sign-in');
      return showCodes(codes, '2-step sign-in is on. Save your backup codes now.');
    }
    case 'backup': {
      if (!sec.on) return back('error', 'Turn on 2-step sign-in first.');
      let ok; try { ok = check2fa(b.code) === 'app'; } catch (e) { return back('error', e.message); }
      if (!ok) return back('error', 'Enter the current code from your app to make new backup codes.');
      const codes = TOTP.backupCodes(); platform.setOwnerSec({ backup: codes.map(TOTP.hashCode), note: null });
      return showCodes(codes, 'New backup codes made. The old ones no longer work.');
    }
    case 'off': {
      if (!sec.on) return back('error', '2-step sign-in is already off.');
      let ok; try { ok = !!check2fa(b.code); } catch (e) { ok = false; }
      if (!ok) return back('error', 'Enter a code from your app (or a backup code) to turn it off.');
      platform.setOwnerSec({ on: false, secret: null, pending: null, backup: [], ver: sec.ver + 1, note: null }); act(req, 'Turned off 2-step sign-in');
      return back('ok', '2-step sign-in is off. Only your password protects the Control Panel now.');
    }
    case 'forget': return redirect(res, '/owner/security', { 'Set-Cookie': ['otd=; Path=/owner; Max-Age=0', ...[].concat(flashCookie('ok', 'This device will ask for a code next time.')['Set-Cookie'])] });
  }
  back('error', 'Unknown action.');
}, O);
route('POST', '/owner/logout', (req, res) => redirect(res, '/owner/login', { 'Set-Cookie': 'osid=; Path=/; Max-Age=0' }), { mainOnly: true });
route('GET', '/owner', (req, res) => {
  const clients = platform.list();
  const rows = [{ client: null, name: brand.get().name, url: '/', currency: brand.get().currency, stats: db.stats() }];
  for (const c of clients) {
    let sum = null; if (c.status !== 'pending' && c.status !== 'rejected') { try { sum = siteSummary(c); } catch (e) { console.error(e); } }
    rows.push({ client: c, name: c.business, url: `/${c.slug}/`, currency: sum ? sum.currency : '', stats: sum && sum.stats });
  }
  const soon = Date.now() + 7 * 86400e3;
  send(res, 200, OV.dashboard({ rows, income: platform.income(), settings: platform.settings(), pending: platform.pendingCount(),
    expiringSoon: clients.filter(c => c.effective === 'active' && c.expires_at && Date.parse(c.expires_at) < soon).length, flash: ownerFlash(req, res), host: hostLabel(req),
    renewals: platform.pendingRenewals(), resets: platform.resetRequests(), signups: clients.filter(c => c.status === 'pending'),
    due: clients.filter(c => c.status === 'active' && c.expires_at && Date.parse(c.expires_at) < soon && Date.parse(c.expires_at) > Date.now() - 30 * 86400e3)
      .sort((a, b) => a.expires_at.localeCompare(b.expires_at)) }));
}, O);
route('GET', '/owner/clients/:id', (req, res, { params }) => {
  const c = platform.list().find(x => x.id === Number(params.id));
  if (!c) return redirect(res, '/owner', flashCookie('error', 'Client not found.'));
  const sum = c.status === 'pending' || c.status === 'rejected' ? null : siteSummary(c);
  send(res, 200, OV.client({ c, plans: platform.plans(), settings: platform.settings(), stats: sum && sum.stats, currency: sum && sum.currency,
    payments: platform.payments(c.id), flash: ownerFlash(req, res), pending: platform.pendingCount(), host: hostLabel(req) }));
}, O);
route('POST', '/owner/clients/:id/:action', async (req, res, { params }) => {
  const id = Number(params.id); const c = platform.getById(id); const b = await readBody(req);
  const back = (type, msg) => redirect(res, `/owner/clients/${id}`, flashCookie(type, msg));
  if (!c) return redirect(res, '/owner', flashCookie('error', 'Client not found.'));
  try {
    switch (params.action) {
      case 'approve': platform.approve(id, { plan: b.plan, days: b.days }); emails.onApproved(platform.getById(id), { origin: origin(req), brand: brand.get().name });
        if (b.back === '/owner') return redirect(res, '/owner', flashCookie('ok', `${c.business} approved and live at /${c.slug}/. Their admin can sign in now.`));
        return back('ok', `${c.business} is live at /${c.slug}/.${c.email && platform.settings().email_client_approved === '1' ? ` Emailing ${c.email}.` : ''}`);
      case 'reject': platform.setStatus(id, 'rejected'); emails.onRejected(c, { origin: origin(req), brand: brand.get().name }); return back('ok', 'Sign-up rejected.');
      case 'suspend': platform.setStatus(id, 'suspended'); return back('ok', 'Site suspended. Their pages are offline.');
      case 'activate': platform.setStatus(id, 'active'); return back('ok', 'Site reactivated.');
      case 'payment': platform.recordPayment(id, { amount: b.amount, days: b.days, note: b.note, currency: b.currency }); return back('ok', 'Payment saved. Paid-until date extended.');
      case 'expiry': platform.setExpiry(id, b.date); return back('ok', 'Paid-until date changed.');
      case 'plan': platform.setPlan(id, b.plan); return back('ok', 'Plan changed. It applies straight away.');
      case 'notes': platform.setNotes(id, b.notes); return back('ok', 'Notes saved.');
      case 'password': platform.setPassword(id, b.password); return back('ok', 'New admin password set. Send it to the client.');
      case 'loginas': {
        const cookie = tenant.run(siteCtx(c), () => { act(req, 'Opened admin', 'from the Control Panel', 'owner'); return adminCookie('o'); });
        return redirect(res, `/${c.slug}/admin`, { 'Set-Cookie': cookie });
      }
      case 'delete':
        if (String(b.confirm || '').trim().toLowerCase() !== c.slug) return back('error', `Type ${c.slug} to confirm deleting.`);
        db.deleteTenantData(c.slug); platform.remove(id); brand.forget(c.slug);
        return redirect(res, '/owner', flashCookie('ok', `${c.business} deleted.`));
      default: return send(res, 404, 'Not found', 'text/plain');
    }
  } catch (e) { back('error', e.message); }
}, O);

// Every site, with a link to each of its parts
const allSites = () => [{ main: true, name: brand.get().name, base: '', ctx: { ...tenant.MAIN } },
  ...platform.list().map(c => ({ main: false, c, name: c.business, base: '/' + c.slug, ctx: siteCtx(c) }))];
route('GET', '/owner/sites', (req, res) => {
  const sites = allSites().map(st => tenant.run(st.ctx, () => {
    const live = st.main || !['pending', 'rejected'].includes(st.c.status);
    return { ...st, features: Object.fromEntries(Object.keys(tenant.FEATURES).map(f => [f, tenant.has(f)])),
      counts: live ? { pending: db.pendingOrderCount(), cashiers: db.listUsers('cashier').length, agents: db.listUsers('agent').length } : null };
  }));
  send(res, 200, OV.sites({ sites, host: hostLabel(req), pending: platform.pendingCount() }));
}, O);
route('GET', '/owner/activity', (req, res, { query }) => {
  const rows = [];
  for (const st of allSites()) {
    if (!st.main && ['pending', 'rejected'].includes(st.c.status)) continue;
    if (query.site && query.site !== (st.main ? '_main' : st.c.slug)) continue;
    tenant.run(st.ctx, () => { for (const r of db.listActivity({ limit: 200 })) rows.push({ ...r, site: st.name, base: st.base }); });
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));
  send(res, 200, OV.activity({ rows: rows.slice(0, 400), sites: allSites().map(st => ({ key: st.main ? '_main' : st.c.slug, name: st.name })), site: String(query.site || ''), pending: platform.pendingCount() }));
}, O);
route('GET', '/owner/messages', (req, res, { query }) => send(res, 200, OV.messages({ rows: platform.messages(query.show), show: String(query.show || ''), topics: platform.TOPICS,
  flash: ownerFlash(req, res), pending: platform.pendingCount() })), O);
route('POST', '/owner/messages/:id/:action', (req, res, { params }) => {
  const { id, action } = params;
  if (action === 'delete') platform.deleteMessage(id); else platform.setMessageStatus(id, action === 'done' ? 'done' : 'new');
  redirect(res, '/owner/messages', flashCookie('ok', action === 'delete' ? 'Message deleted.' : action === 'done' ? 'Marked as handled.' : 'Marked as new.'));
}, O);
route('POST', '/owner/renewals/:id/:action', async (req, res, { params }) => {
  const b = await readBody(req), back = String(b.back || '/owner').startsWith('/owner') ? String(b.back || '/owner') : '/owner';
  try {
    const r = platform.decideRenewal(params.id, params.action === 'approve', b.note);
    const c = platform.getById(r.client_id); if (c) brand.forget(c.slug);
    redirect(res, back, flashCookie('ok', params.action === 'approve' ? `Payment confirmed. ${c ? c.business : 'The site'} is renewed for ${r.months} month${r.months > 1 ? 's' : ''}.` : 'Payment rejected.'));
  } catch (e) { redirect(res, back, flashCookie('error', e.message)); }
}, O);
// One click into the demo admin area (no password)
route('GET', '/admin/try', (req, res) => {
  if (!demo.isDemo(tenant.slug())) return send(res, 404, V.notFound ? V.notFound() : 'Not found');
  redirect(res, '/admin', { 'Set-Cookie': adminCookie('0') });
}, { clientOnly: true });
// Forgot password: a client asks, you reset it from the Control Panel and send the new one on WhatsApp
route('GET', '/admin/forgot', (req, res) => send(res, 200, V.forgot({})), { clientOnly: true });
route('POST', '/admin/forgot', async (req, res) => {
  const b = await readBody(req), ip = clientIp(req);
  if (limited('forgot:' + ip, 5)) return send(res, 429, V.forgot({ error: 'Too many tries. Wait 10 minutes and try again.' }));
  failed('forgot:' + ip);
  platform.requestReset(tenant.slug(), b.phone);   // same answer either way, so nobody can test numbers
  send(res, 200, V.forgot({ sent: true }));
}, { clientOnly: true });
route('POST', '/owner/resets/:id/:action', (req, res, { params }) => {
  try {
    const r = platform.resolveReset(params.id, params.action === 'reset' ? 'reset' : 'dismiss');
    if (!r.temp) return redirect(res, '/owner', flashCookie('ok', 'Request dismissed.'));
    // shown once, on this page only
    send(res, 200, OV.resetDone({ c: r.client, temp: r.temp, host: hostLabel(req), pending: platform.pendingCount() }), undefined, { 'Cache-Control': 'no-store' });
  } catch (e) { redirect(res, '/owner', flashCookie('error', e.message)); }
}, O);
// Backup and restore of everything
route('GET', '/owner/backup', (req, res) => send(res, 200, OV.backupPage({ flash: ownerFlash(req, res), pending: platform.pendingCount(), clients: platform.list().length })), O);
route('GET', '/owner/backup/download', (req, res) => {
  platform.noteBackup();
  const buf = backup.create(), stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  send(res, 200, buf, 'application/gzip', { 'Content-Disposition': `attachment; filename="bluehub-backup-${stamp}.json.gz"`, 'Cache-Control': 'no-store' });
}, O);
route('POST', '/owner/backup/restore', async (req, res) => {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 150e6) return json(res, 413, { ok: false, error: 'That file is too large.' }); chunks.push(c); }
  try { const r = backup.restore(Buffer.concat(chunks)); brand.forgetAll(); radiusSites.at = 0; demo.reset();
    json(res, 200, { ok: true, msg: `Restored the backup from ${new Date(r.created_at).toUTCString().slice(5, 22)}: ${r.clients} client${r.clients === 1 ? '' : 's'}, ${r.sites} client site${r.sites === 1 ? '' : 's'} with data.` });
  } catch (e) { console.error(e); json(res, 400, { ok: false, error: e.message }); }
}, O);
route('GET', '/owner/billing', (req, res) => send(res, 200, OV.billing({ payments: platform.allPayments(), income: platform.income(), settings: platform.settings(), pending: platform.pendingCount(), renewals: platform.pendingRenewals(), flash: ownerFlash(req, res) })), O);
route('POST', '/owner/billing/sms', async (req, res) => {
  const text = String((await readBody(req)).sms || '').slice(0, 2000), sms = SMS.parse(text), renewals = platform.pendingRenewals();
  const main = platform.settings().currency;
  const result = { text, parsed: sms, matches: sms ? SMS.match(sms, renewals.map(r => ({ ...r, phone: r.payer_phone, currency: r.currency || main }))) : [] };
  if (sms && sms.txn) result.used = platform.pdb.prepare("SELECT r.*, c.business FROM renewals r JOIN clients c ON c.id = r.client_id WHERE r.status = 'approved' AND upper(replace(replace(r.txn, '.', ''), '-', '')) = ?").get(SMS.normTxn(sms.txn)) || null;
  send(res, 200, OV.billing({ payments: platform.allPayments(), income: platform.income(), settings: platform.settings(), pending: platform.pendingCount(), renewals, sms: result }));
}, O);
route('GET', '/owner/plans', (req, res) => send(res, 200, OV.plansPage({ plans: platform.plans(), settings: platform.settings(), flash: ownerFlash(req, res), pending: platform.pendingCount(),
  email: { status: mailer.status(), log: platform.emailLog(30) }, methods: platform.payMethods(), currencies: platform.currencies(), fx: platform.fx() })), O);
// Exchange rate for USD prices
route('POST', '/owner/fx', async (req, res) => {
  platform.saveFx(await readBody(req));
  if (platform.fx().mode === 'cbl' && !platform.fx().rate) await platform.refreshRate();
  redirect(res, '/owner/plans#fx', flashCookie('ok', platform.fx().mode === 'cbl' ? 'Saved. USD prices follow the Central Bank of Liberia rate.' : 'Saved. USD prices are the ones you type in.'));
}, O);
route('POST', '/owner/fx/refresh', async (req, res) => {
  const r = await platform.refreshRate();
  redirect(res, '/owner/plans#fx', flashCookie(r.ok ? 'ok' : 'error', r.ok ? `Rate updated: L$${r.rate.buy} buying, L$${r.rate.sell} selling (CBL, ${r.rate.date}).` : `Couldn't get the rate from the CBL website (${r.error}). The last rate is still in use.`));
}, O);
route('POST', '/owner/paymethods', async (req, res) => {
  try { platform.savePayMethods(await readBody(req)); } catch (e) { return redirect(res, '/owner/plans#pay', flashCookie('error', e.message)); }
  redirect(res, '/owner/plans#pay', flashCookie('ok', 'Ways to pay saved. Clients see them on their Account page.'));
}, O);
route('POST', '/owner/emails', async (req, res) => {
  try { platform.saveEmailSettings(await readBody(req)); } catch (e) { return redirect(res, '/owner/plans#emails', flashCookie('error', e.message)); }
  redirect(res, '/owner/plans#emails', flashCookie('ok', 'Email settings saved.'));
}, O);
route('POST', '/owner/emails/test', async (req, res) => {
  const to = platform.notifyList(); if (!to.length) return redirect(res, '/owner/plans#emails', flashCookie('error', 'Add your email address first, then save.'));
  const r = await emails.sendTest(to, { origin: origin(req), brand: brand.get().name });
  redirect(res, '/owner/plans#emails', flashCookie(r.ok ? 'ok' : 'error', r.ok ? `Test email sent to ${to.join(', ')}. Check your inbox (and spam folder).` : `Test email failed: ${r.error}`));
}, O);
route('POST', '/owner/plans', async (req, res) => {
  try { platform.savePlans(await readBody(req)); } catch (e) { return redirect(res, '/owner/plans', flashCookie('error', e.message)); }
  redirect(res, '/owner/plans', flashCookie('ok', 'Plans saved.'));
}, O);
route('POST', '/owner/settings', async (req, res) => {
  try { platform.saveSettings(await readBody(req)); } catch (e) { return redirect(res, '/owner/plans', flashCookie('error', e.message)); }
  redirect(res, '/owner/plans', flashCookie('ok', 'Settings saved.'));
}, O);

// ---------- server ----------
const STATIC = path.join(__dirname, 'public');
// Requests under /<name>/ belong to that client's site; everything else is the main (Blue Hub) site.
function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  let pathname = url.pathname;
  const m = /^\/([a-z0-9-]+)(\/.*)?$/.exec(pathname);
  if (m && !tenant.RESERVED.has(m[1])) {
    const c = platform.get(m[1]);
    if (c) {
      if (!m[2]) return redirect(res, `/${c.slug}/${url.search}`);
      if (demo.isDemo(c.slug)) { try { demo.ensureFresh(); } catch (e) { console.error('demo seed failed', e); } }
      const t = { slug: c.slug, base: '/' + c.slug, main: false, record: c, features: platform.featuresFor(c), origin: origin(req), path: pathname };
      return tenant.run(t, () => dispatch(req, res, url, m[2]));
    }
  }
  return tenant.run({ ...tenant.MAIN, origin: origin(req), path: pathname }, () => dispatch(req, res, url, pathname));
}
async function dispatch(req, res, url, pathname) {
  const t = tenant.ctx();
  if (pathname === '/static/style.css') return send(res, 200, brand.themedCss(), 'text/css; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
  if (pathname.startsWith('/static/')) {
    const file = path.join(STATIC, path.normalize(pathname.slice(8)).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(STATIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found', 'text/plain');
    return send(res, 200, fs.readFileSync(file), ({'.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.json':'application/json','.svg':'image/svg+xml','.ico':'image/x-icon','.js':'text/javascript','.webmanifest':'application/manifest+json'})[path.extname(file)] || 'application/octet-stream', { 'Cache-Control': 'public, max-age=3600' });
  }
  // A client site that isn't live (awaiting approval, suspended, expired) shows a notice instead. You (the owner) can still look in.
  if (!t.main) {
    const status = platform.effectiveStatus(t.record);
    // An expired client can still sign in to their Account page and renew
    const renewPath = status === 'expired' && /^\/admin\/(login|logout|account)(\/|$)/.test(pathname);
    if (status === 'expired' && !renewPath && !isOwner(req) && pathname.startsWith('/admin') && req.method === 'GET' && isAdmin(req)) return redirect(res, '/admin/account');
    if (status !== 'active' && !renewPath && !isOwner(req) && !pathname.startsWith('/brand/') && pathname !== '/healthz')
      return send(res, pathname.startsWith('/api/') ? 403 : 503, pathname.startsWith('/api/') ? JSON.stringify({ ok: false, error: 'Site not active' }) : OV.unavailable({ c: t.record, status, adminPath: pathname.startsWith('/admin'), settings: platform.settings() }),
        pathname.startsWith('/api/') ? 'application/json' : 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
  }
  // The demo site: anyone can look, nobody (except you, the owner) can change anything
  if (!t.main && demo.isDemo(t.slug) && req.method === 'POST' && !isOwner(req) && !/^\/(admin|agent)\/logout$/.test(pathname)) {
    if (pathname.startsWith('/api/')) return json(res, 403, { ok: false, error: 'This is a demo. Changes are switched off.' });
    if (/^\/(admin|agent)(\/|$)/.test(pathname)) {
      let back = '/admin'; try { const r = new URL(req.headers.referer || ''); if (r.pathname.startsWith(t.base + '/')) back = r.pathname.slice(t.base.length) + r.search; } catch {}
      return redirect(res, back, flashCookie('error', "This is a demo, so changes aren't saved. Create your own site to try everything."));
    }
    return send(res, 200, V.demoBlocked());
  }
  for (const r of routes) {
    const m = (r.method === req.method || (req.method === 'HEAD' && r.method === 'GET')) && pathname.match(r.re);
    if (!m) continue;
    if (r.mainOnly && !t.main) continue;
    if (r.clientOnly && t.main) continue;
    if (r.owner && !isOwner(req)) return redirect(res, '/owner/login');
    if (r.admin && !isAdmin(req)) return redirect(res, '/admin/login');
    if (r.admin && t.user.role === 'cashier' && !r.cashier) return req.method === 'GET'
      ? send(res, 403, V.layout('Admin only', '<h1>Admin only</h1><section class="card upgrade-card"><p>Only the admin can open this page.</p><a class="btn primary" href="/admin">Back to dashboard</a></section>', { admin: true }))
      : redirect(res, '/admin', flashCookie('error', 'Only the admin can do that.'));
    if (r.feature && !tenant.has(r.feature)) return req.method === 'GET'
      ? send(res, 403, OV.upgrade({ feature: r.feature, title: r.title, plans: platform.plans(), settings: platform.settings() }))
      : redirect(res, '/admin/account', flashCookie('error', `${tenant.FEATURES[r.feature]} isn't included in your plan.`));
    return await r.handler(req, res, { params: m.groups || {}, query: Object.fromEntries(url.searchParams) });
  }
  send(res, 404, V.portal({ error: 'Page not found.', plans: [], params: {} }));
}
const server = http.createServer(async (req, res) => {
  try { await handle(req, res); }
  catch (e) { console.error(e); if (!res.headersSent) send(res, 500, 'Something went wrong', 'text/plain'); }
});
// ---------- RADIUS (only where UDP is allowed: set RADIUS_PORT) ----------
let radiusRunning = null;
const radiusSites = { at: 0, map: new Map() };
function radiusSiteMap() {
  if (Date.now() - radiusSites.at < 60e3) return radiusSites.map;
  const m = new Map();
  const add = ctx => tenant.run(ctx, () => { migrateLegacyRouter(); const st = db.getSettings(); if (!st.router_radius_secret) return;
    const entry = rid => ({ secret: st.router_radius_secret, ctx, routerId: rid, run: fn => tenant.run({ ...ctx }, fn) });
    m.set((st.router_nas_id || tenant.slug() || 'bluehub').toLowerCase(), entry(null));
    for (const r of db.listRouters()) if (r.active && r.nas_id) m.set(r.nas_id.toLowerCase(), entry(r.id)); });
  add({ ...tenant.MAIN });
  for (const c of platform.list()) if (c.effective === 'active') { try { add(siteCtx(c)); } catch (e) { console.error(e); } }
  radiusSites.map = m; radiusSites.at = Date.now(); return m;
}
if (process.env.RADIUS_PORT) {
  radiusRunning = radiusServer.start({ port: Number(process.env.RADIUS_PORT),
    findSite: (nasId) => { const m = radiusSiteMap(); return m.get(String(nasId || '').toLowerCase()) || (m.size === 1 ? [...m.values()][0] : null); },
    authorize: (code, mac, ip, commit, site) => {
      const v0 = db.getVoucher(code);
      const left = v0 && v0.data_limit_mb ? v0.data_limit_mb * 1048576 - db.dataUsed(v0.code) : null;
      if (left !== null && left <= 0) return { ok: false, error: 'This voucher has used all its data.' };
      const r = db.redeem(code, { mac: routers.normMac(mac), ip, dryRun: !commit, routerId: site && site.routerId });
      return r.ok ? { ok: true, seconds: routers.secondsLeft(r.voucher), password: r.voucher.code,
        down_kbps: r.voucher.down_kbps, up_kbps: r.voucher.up_kbps, data_left_bytes: left } : r;
    },
    // Interim and Stop records carry the data used so far in that session
    onAccounting: ({ site, user, status, sessionId, bytes }) => { if ((status === 2 || status === 3) && sessionId && user) site.run(() => db.recordUsage(sessionId, user, bytes)); },
    log: (kind, info, site) => { const fn = () => db.logActivity('router', kind === 'accept' ? 'RADIUS: code accepted' : kind === 'reject' ? 'RADIUS: code refused' : 'RADIUS error',
      [site && site.routerId && (db.getRouter(site.routerId) || {}).name, info.user && 'code ' + info.user, info.mac && 'device ' + info.mac, info.seconds && Math.round(info.seconds / 60) + ' min', info.why, info.nasId && 'NAS ' + info.nasId].filter(Boolean).join(' · '));
      const touch = () => { if (site && site.routerId) db.touchRouter(site.routerId, kind === 'accept' ? `RADIUS accepted ${info.user}` : `RADIUS refused ${info.user || ''}: ${info.why || ''}`); };
      try { site ? site.run(() => { fn(); touch(); }) : tenant.run({ ...tenant.MAIN }, fn); } catch {} },
  });
  console.log(`RADIUS listening on UDP ${process.env.RADIUS_PORT} (accounting ${Number(process.env.RADIUS_PORT) + 1})`);
}
try { demo.ensureFresh(); } catch (e) { console.error('demo seed failed', e); }
// Check the CBL rate shortly after starting, then every hour if the last check is more than 6 hours old
if (!process.env.FX_OFF) { setTimeout(() => platform.refreshRate(), 8000).unref(); setInterval(() => { if (platform.rateIsStale()) platform.refreshRate(); }, 3600e3).unref(); }
server.listen(PORT, () => console.log(`WiFi voucher system running on http://localhost:${PORT}  (admin: /admin, control panel: /owner)`));
