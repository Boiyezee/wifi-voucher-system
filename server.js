// WiFi Voucher System — standalone, zero npm dependencies (Node 22.5+)
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const db = require('./db');
const V = require('./views');
const { qrSvg } = require('./qr');
const loadingPage = require('./loading');
const brand = require('./brand');
const P = require('./payviews');
const AV = require('./annviews');
const BV = require('./brandviews');
V.pendingCount = () => { try { return db.pendingOrderCount(); } catch { return 0; } };

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const API_KEY = process.env.API_KEY || '';            // for router / external integrations
const PORTAL_URL = process.env.PORTAL_URL || 'wifi.login';
// Public address of the voucher page, used for the QR code (override with PUBLIC_URL)
const publicUrl = req => (process.env.PUBLIC_URL || `${(req.headers['x-forwarded-proto'] || 'http').split(',')[0]}://${req.headers.host}`).replace(/\/+$/, '') + '/';
if (!process.env.ADMIN_PASSWORD) console.warn('⚠  ADMIN_PASSWORD not set — using default "admin123". Set it before going live.');

// ---------- helpers ----------
const sign = v => v + '.' + crypto.createHmac('sha256', SESSION_SECRET).update(v).digest('base64url');
const unsign = s => { if (!s) return null; const i = s.lastIndexOf('.'); const v = s.slice(0, i);
  const a = Buffer.from(sign(v)), b = Buffer.from(s); return a.length === b.length && crypto.timingSafeEqual(a, b) ? v : null; };
const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => { const i = c.indexOf('='); return i < 0 ? [] : [c.slice(0, i).trim(), safeDecode(c.slice(i + 1).trim())]; }).filter(p => p[0]));
function isAdmin(req) { const v = unsign(cookies(req).sid); return v && Number(v.split(':')[1]) > Date.now(); }

const send = (res, status, body, type = 'text/html; charset=utf-8', headers = {}) => {
  res.writeHead(status, { 'Content-Type': type, 'X-App': 'bluehub', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(body); };
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json');
const redirect = (res, to, headers = {}) => { res.writeHead(303, { Location: to, 'X-App': 'bluehub', ...headers }); res.end(); };
const clientIp = req => { const parts = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
  return parts[parts.length - 1] || req.socket.remoteAddress; };
// A per-browser id (cookie) so limits apply per device: all hotspot customers share ONE public IP
function deviceId(req, res) {
  let id = cookies(req).did;
  if (!/^[A-Za-z0-9_-]{16,32}$/.test(id || '')) {
    id = crypto.randomBytes(12).toString('base64url');
    res.appendHeader('Set-Cookie', `did=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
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
const flashCookie = (type, msg) => ({ 'Set-Cookie': `flash=${encodeURIComponent(JSON.stringify({ type, msg }))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=10` });
function takeFlash(req, res) { const f = cookies(req).flash; if (!f) return null;
  res.setHeader('Set-Cookie', 'flash=; Path=/; Max-Age=0'); try { return JSON.parse(f); } catch { return null; } }

// Brute-force protection for code guessing: 10 failed attempts / 10 min per IP
const attempts = new Map();
function limited(key, max = 10) { const now = Date.now(); const a = (attempts.get(key) || []).filter(t => now - t < 600000);
  if (a.length) attempts.set(key, a); else attempts.delete(key); return a.length >= max; }
function failed(key) { (attempts.get(key) || attempts.set(key, []).get(key)).push(Date.now()); }
// Code guessing: 10 misses per device, 100 per public IP, per 10 minutes
const guessLimited = (req, res) => limited('dev:' + deviceId(req, res)) || limited('ip:' + clientIp(req), 100);
const guessFailed = (req, res) => { failed('dev:' + deviceId(req, res)); failed('ip:' + clientIp(req)); };
setInterval(() => { const now = Date.now();                 // housekeeping so the maps can't grow forever
  for (const [k, a] of attempts) if (!a.some(t => now - t < 600000)) attempts.delete(k);
  for (const [k, a] of orderLimit) if (!a.some(t => now - t < 3600e3)) orderLimit.delete(k); }, 600000).unref();

const ROUTER_HOSTS = (process.env.ROUTER_LOGIN_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
function routerTargetAllowed(target) {
  let u; try { u = new URL(String(target || '')); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const h = u.hostname.toLowerCase();
  return ROUTER_HOSTS.includes(h) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)
    || h.endsWith('.local') || h === 'localhost' || !h.includes('.');      // private IPs, .local, bare names like "hotspot"
}
// Router login hand-off (MikroTik hotspot external login page passes link-login-only / link-login)
function routerLoginForm(params, code) {
  const target = params['link-login-only'] || params['link-login'];
  if (!routerTargetAllowed(target)) return '';
  return `<form id="rl" method="post" action="${V.esc(target)}">
    <input type="hidden" name="username" value="${V.esc(code)}"><input type="hidden" name="password" value="${V.esc(code)}">
    <input type="hidden" name="dst" value="${V.esc(params.dst || '')}"><button class="btn primary">Start browsing</button></form>
    <script>setTimeout(()=>document.getElementById('rl').submit(),1500)</script>`;
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, ...opts });

// Public captive portal
route('GET', '/', (req, res, { query }) => send(res, 200, V.portal({ plans: db.listPlans(), params: query, publicUrl: publicUrl(req), payMethods: P.enabledMethods(db.getSettings()) })));

// ---------- mobile money purchases (manual confirmation) ----------
const orderLimit = new Map();     // max 6 new orders per IP per hour
function countOrders(key) { const now = Date.now(); const a = (orderLimit.get(key) || []).filter(t => now - t < 3600e3); orderLimit.set(key, a); return a; }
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
const buildLoading = b => loadingPage(b.name, { primary: b.primary, accent: b.accent, logoData: brand.getAsset('qr-logo.png')?.data });
let LOADING_HTML = buildLoading(brand.get());
brand.onChange(b => { LOADING_HTML = buildLoading(b); });
route('GET', '/loading', (req, res) => send(res, 200, LOADING_HTML, 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' }));
route('GET', '/sw.js', (req, res) => send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'sw.js')), 'text/javascript', { 'Cache-Control': 'no-cache' }));
route('GET', '/manifest.webmanifest', (req, res) => send(res, 200, JSON.stringify({
  name: V.BRAND + ' WiFi', short_name: V.BRAND, description: 'Sign in to ' + V.BRAND + ' WiFi with your voucher code',
  start_url: '/', scope: '/', display: 'standalone', background_color: brand.get().primary, theme_color: brand.get().primary,
  icons: [
    { src: brand.url('icon-192.png'), sizes: '192x192', type: 'image/png' },
    { src: brand.url('icon-512.png'), sizes: '512x512', type: 'image/png' },
    { src: brand.url('icon-maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}), 'application/manifest+json'));

route('POST', '/redeem', async (req, res) => {
  const body = await readBody(req); const ip = clientIp(req);
  if (guessLimited(req, res)) return send(res, 429, V.portal({ error: 'Too many attempts. Try again in a few minutes.', plans: db.listPlans(), params: body }));
  const r = db.redeem(body.code, { mac: body.mac, ip });
  if (!r.ok) { guessFailed(req, res); return send(res, 400, V.portal({ error: r.error, plans: db.listPlans(), params: body })); }
  send(res, 200, V.connected({ voucher: r.voucher, firstUse: r.firstUse, dst: /^https?:\/\//.test(body.dst || '') ? body.dst : '', routerLogin: routerLoginForm(body, r.voucher.code) }));
});

route('GET', '/status', (req, res, { query }) => {
  if (!query.code) return send(res, 200, V.status({}));
  if (guessLimited(req, res)) return send(res, 429, V.status({ error: 'Too many attempts. Try again later.' }));
  const v = db.getVoucher(query.code);
  if (!v) guessFailed(req, res);
  send(res, 200, V.status({ voucher: v, code: query.code, error: v ? null : 'Voucher not found.' }));
});

// Router / integration API (send header X-API-Key)
const sha = v => crypto.createHash('sha256').update(String(v)).digest();
const apiAuth = req => !!API_KEY && !!req.headers['x-api-key'] && crypto.timingSafeEqual(sha(req.headers['x-api-key']), sha(API_KEY));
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
route('GET', '/announcements.json', (req, res) => send(res, 200, JSON.stringify(db.activeAnnouncements().map(a => ({ id: a.id, message: a.message, level: a.level }))),
  'application/json', { 'Cache-Control': 'no-store' }));
// Brand images (uploaded on the Branding page, or the built-in defaults)
route('GET', '/brand/:file', (req, res, { params, query }) => {
  const a = brand.getAsset(params.file);
  if (!a) return send(res, 404, 'Not found', 'text/plain');
  send(res, 200, a.data, a.mime, { 'Cache-Control': query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300' });
});
route('GET', '/healthz', (req, res) => json(res, 200, { ok: true }));

// Admin auth
route('GET', '/admin/login', (req, res) => send(res, 200, V.login({})));
route('POST', '/admin/login', async (req, res) => {
  const { password = '' } = await readBody(req);
  if (limited('admin:' + clientIp(req))) return send(res, 429, V.login({ error: 'Too many attempts. Wait 10 minutes.' }));
  const a = sha(password), b = sha(ADMIN_PASSWORD);
  if (!crypto.timingSafeEqual(a, b)) { failed('admin:' + clientIp(req)); return send(res, 401, V.login({ error: 'Wrong password.' })); }
  const exp = Date.now() + 12 * 3600e3;
  redirect(res, '/admin', { 'Set-Cookie': `sid=${encodeURIComponent(sign('admin:' + exp))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${process.env.NODE_ENV === 'production' ? '; Secure' : ''}` });
});
route('POST', '/admin/logout', (req, res) => redirect(res, '/admin/login', { 'Set-Cookie': 'sid=; Path=/; Max-Age=0' }));

// Admin pages
const A = { admin: true };
route('GET', '/admin', (req, res) => send(res, 200, V.dashboard({ stats: db.stats(), plans: db.listPlans(), flash: takeFlash(req, res) })), A);
route('GET', '/admin/vouchers', (req, res, { query }) => {
  const filters = { q: query.q, status: query.status, batch: query.batch };
  send(res, 200, V.vouchers({ rows: db.listVouchers(filters), filters, flash: takeFlash(req, res) }));
}, A);
route('POST', '/admin/vouchers/:id/:action', (req, res, { params }) => {
  const act = { revoke: db.revoke, restore: db.restore, reset: db.resetDevice, sold: db.markSold }[params.action];
  if (!act) return send(res, 404, 'Not found');
  act(Number(params.id));
  let back = '/admin/vouchers'; try { const r = new URL(req.headers.referer || ''); if (r.host === req.headers.host && r.pathname.startsWith('/admin')) back = r.pathname + r.search; } catch {}
  redirect(res, back, flashCookie('ok', 'Voucher updated.'));
}, A);
route('GET', '/admin/batches', (req, res) => send(res, 200, V.batches({ batches: db.listBatches(), plans: db.listPlans(), flash: takeFlash(req, res) })), A);
route('POST', '/admin/batches', async (req, res) => {
  const b = await readBody(req);
  try { const id = db.generateBatch(Number(b.plan_id), b.quantity, b.note); redirect(res, `/admin/batches/${id}/print`); }
  catch (e) { redirect(res, '/admin/batches', flashCookie('error', e.message)); }
}, A);
route('GET', '/admin/batches/:id/print', (req, res, { params }) => {
  const batch = db.listBatches().find(b => b.id === Number(params.id));
  if (!batch) return send(res, 404, 'Batch not found');
  send(res, 200, V.print({ batch, rows: db.listVouchers({ batch: batch.id, limit: 5000 }).reverse(), portalUrl: PORTAL_URL }));
}, A);
route('GET', '/admin/batches/:id/mikrotik.rsc', (req, res, { params }) => {
  // Optional: load a batch into a MikroTik hotspot as users (username = password = code)
  const rows = db.listVouchers({ batch: Number(params.id), limit: 5000 });
  const rsc = t => String(t).replace(/[\\"$]/g, c => '\\' + c).replace(/[\r\n]/g, ' ');
  const id = Number(params.id) || 0;
  const lines = rows.map(v => `/ip hotspot user add name="${v.code}" password="${v.code}" limit-uptime=${v.duration_minutes}m comment="${rsc(`batch ${id} ${v.plan_name}`)}"`);
  send(res, 200, lines.join('\n') + '\n', 'text/plain', { 'Content-Disposition': `attachment; filename="batch-${id}.rsc"` });
}, A);
route('GET', '/admin/payments', (req, res) => send(res, 200, P.adminPayments({ orders: db.listOrders({ limit: 300 }), settings: db.getSettings(), flash: takeFlash(req, res) })), A);
route('POST', '/admin/payments/settings', async (req, res) => {
  const b = await readBody(req); const out = {};
  for (const m of ['mtn', 'orange']) {
    out[`${m}_enabled`] = b[`${m}_enabled`] === '1' ? '1' : '0';
    out[`${m}_number`] = String(b[`${m}_number`] || '').trim().slice(0, 20);
    out[`${m}_name`] = String(b[`${m}_name`] || '').trim().slice(0, 60);
    if (out[`${m}_enabled`] === '1' && !out[`${m}_number`]) return redirect(res, '/admin/payments', flashCookie('error', `Add a receiving number before switching on ${m === 'mtn' ? 'MTN MoMo' : 'Orange Money'}.`));
  }
  db.setSettings(out); redirect(res, '/admin/payments', flashCookie('ok', 'Mobile money settings saved.'));
}, A);
route('POST', '/admin/orders/:id/:action', async (req, res, { params }) => {
  const b = await readBody(req);
  try {
    if (params.action === 'approve') { const o = db.approveOrder(Number(params.id)); return redirect(res, '/admin/payments', flashCookie('ok', `${o.ref} approved. Voucher ${o.voucher_code} is now showing on the customer's screen.`)); }
    if (params.action === 'reject') { db.rejectOrder(Number(params.id), b.reason); return redirect(res, '/admin/payments', flashCookie('ok', 'Payment rejected. The customer can correct the transaction ID and resubmit.')); }
    send(res, 404, 'Not found');
  } catch (e) { redirect(res, '/admin/payments', flashCookie('error', e.message)); }
}, A);
route('GET', '/admin/announcements', (req, res) => send(res, 200, AV.adminAnnouncements({ list: db.listAnnouncements(40), activeNow: db.stats().active, flash: takeFlash(req, res) })), A);
route('POST', '/admin/announcements', async (req, res) => {
  const b = await readBody(req);
  try { db.createAnnouncement({ message: b.message, level: b.level, minutes: b.minutes }); }
  catch (e) { return redirect(res, '/admin/announcements', flashCookie('error', e.message)); }
  redirect(res, '/admin/announcements', flashCookie('ok', b.level === 'flash' ? 'Flash popup sent.' : 'Banner sent.'));
}, A);
route('POST', '/admin/announcements/:id/end', (req, res, { params }) => { db.endAnnouncement(Number(params.id)); redirect(res, '/admin/announcements', flashCookie('ok', 'Announcement taken down.')); }, A);
// ---------- branding ----------
const brandPage = (req, res) => { const b = brand.get();
  send(res, 200, BV.adminBranding({ b, warnings: brand.checkColours(b.primary, b.accent), hasLogo: brand.hasCustom('logo.png'), hasBg: brand.hasCustom('bg.jpg'), envDefaults: brand.ENV_DEFAULTS, flash: takeFlash(req, res) })); };
route('GET', '/admin/branding', brandPage, A);
route('POST', '/admin/branding', async (req, res) => {
  const b = await readBody(req);
  try { brand.saveSettings(b); } catch (e) { return redirect(res, '/admin/branding', flashCookie('error', e.message)); }
  const w = brand.checkColours(brand.get().primary, brand.get().accent);
  redirect(res, '/admin/branding', flashCookie(w.length ? 'error' : 'ok', w.length ? 'Saved, but check the colour warning below.' : 'Branding saved. It is live now.'));
}, A);
route('POST', '/admin/branding/reset', (req, res) => { brand.resetSettings(); redirect(res, '/admin/branding', flashCookie('ok', 'Name, contact and colours reset to defaults.')); }, A);
route('POST', '/admin/branding/logo', async (req, res) => {
  const b = await readBody(req, 8e6);
  try { brand.saveLogoSet((b && b.images) || {}); json(res, 200, { ok: true }); } catch (e) { json(res, 400, { ok: false, error: e.message }); }
}, A);
route('POST', '/admin/branding/background', async (req, res) => {
  const b = await readBody(req, 5e6);
  try { brand.saveBackground(b && b.image); json(res, 200, { ok: true }); } catch (e) { json(res, 400, { ok: false, error: e.message }); }
}, A);
route('POST', '/admin/branding/reset-images', async (req, res) => {
  const b = await readBody(req); brand.resetImages(b.which === 'background' ? 'background' : 'logo');
  redirect(res, '/admin/branding', flashCookie('ok', b.which === 'background' ? 'Background reset.' : 'Logo reset.'));
}, A);
route('GET', '/admin/plans', (req, res) => send(res, 200, V.plans({ plans: db.listPlans(true), flash: takeFlash(req, res) })), A);
route('POST', '/admin/plans', async (req, res) => {
  const b = await readBody(req); const mins = Math.round(Number(b.duration) * Number(b.unit));
  if (!String(b.name || '').trim() || String(b.name).length > 60 || !(mins > 0) || mins > 525600 || !(Number(b.price) >= 0) || Number(b.price) > 1e7) return redirect(res, '/admin/plans', flashCookie('error', 'Check the plan details.'));
  db.createPlan({ name: b.name.trim(), duration_minutes: mins, price: Number(b.price), data_limit_mb: Number(b.data_limit_mb) || null });
  redirect(res, '/admin/plans', flashCookie('ok', `Plan "${b.name}" added.`));
}, A);
route('POST', '/admin/plans/:id/toggle', (req, res, { params }) => { db.togglePlan(Number(params.id)); redirect(res, '/admin/plans'); }, A);
route('GET', '/admin/export.csv', (req, res, { query }) => {
  const rows = db.listVouchers({ q: query.q, status: query.status, batch: query.batch, limit: 5000 });
  const cols = ['code', 'plan_name', 'price', 'status', 'batch_id', 'device_mac', 'device_ip', 'first_used_at', 'expires_at', 'created_at'];
  const csv = [cols.join(','), ...rows.map(r => cols.map(c => { let v = String(r[c] ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; }).join(','))].join('\n');
  send(res, 200, csv, 'text/csv', { 'Content-Disposition': 'attachment; filename="vouchers.csv"' });
}, A);

// ---------- server ----------
const STATIC = path.join(__dirname, 'public');
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/static/style.css') return send(res, 200, brand.themedCss(), 'text/css; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
    if (url.pathname.startsWith('/static/')) {
      const file = path.join(STATIC, path.normalize(url.pathname.slice(8)).replace(/^(\.\.[/\\])+/, ''));
      if (!file.startsWith(STATIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found', 'text/plain');
      return send(res, 200, fs.readFileSync(file), ({'.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon','.js':'text/javascript','.webmanifest':'application/manifest+json'})[path.extname(file)] || 'application/octet-stream', { 'Cache-Control': 'public, max-age=3600' });
    }
    for (const r of routes) {
      const m = (r.method === req.method || (req.method === 'HEAD' && r.method === 'GET')) && url.pathname.match(r.re);
      if (!m) continue;
      if (r.admin && !isAdmin(req)) return redirect(res, '/admin/login');
      return await r.handler(req, res, { params: m.groups || {}, query: Object.fromEntries(url.searchParams) });
    }
    send(res, 404, V.portal({ error: 'Page not found.', plans: [], params: {} }));
  } catch (e) { console.error(e); if (!res.headersSent) send(res, 500, 'Something went wrong', 'text/plain'); }
});
server.listen(PORT, () => console.log(`WiFi voucher system running on http://localhost:${PORT}  (admin: /admin)`));
