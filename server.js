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
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=').map(decodeURIComponent)).filter(p => p[0]));
function isAdmin(req) { const v = unsign(cookies(req).sid); return v && Number(v.split(':')[1]) > Date.now(); }

const send = (res, status, body, type = 'text/html; charset=utf-8', headers = {}) => {
  res.writeHead(status, { 'Content-Type': type, 'X-App': 'bluehub', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(body); };
const json = (res, status, obj) => send(res, status, JSON.stringify(obj), 'application/json');
const redirect = (res, to, headers = {}) => { res.writeHead(303, { Location: to, 'X-App': 'bluehub', ...headers }); res.end(); };
const clientIp = req => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''; req.on('data', c => { data += c; if (data.length > 1e5) req.destroy(); });
    req.on('end', () => {
      try { resolve((req.headers['content-type'] || '').includes('json') ? JSON.parse(data || '{}') : Object.fromEntries(new URLSearchParams(data))); }
      catch (e) { reject(e); }
    }); req.on('error', reject);
  });
}

// Flash message via short-lived cookie
const flashCookie = (type, msg) => ({ 'Set-Cookie': `flash=${encodeURIComponent(JSON.stringify({ type, msg }))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=10` });
function takeFlash(req, res) { const f = cookies(req).flash; if (!f) return null;
  res.setHeader('Set-Cookie', 'flash=; Path=/; Max-Age=0'); try { return JSON.parse(f); } catch { return null; } }

// Brute-force protection for code guessing: 10 failed attempts / 10 min per IP
const attempts = new Map();
function limited(ip) { const now = Date.now(); const a = (attempts.get(ip) || []).filter(t => now - t < 600000); attempts.set(ip, a); return a.length >= 10; }
function failed(ip) { (attempts.get(ip) || attempts.set(ip, []).get(ip)).push(Date.now()); }

// Router login hand-off (MikroTik hotspot external login page passes link-login-only / link-login)
function routerLoginForm(params, code) {
  const target = params['link-login-only'] || params['link-login'];
  if (!target || !/^https?:\/\//.test(target)) return '';
  return `<form id="rl" method="post" action="${V.esc(target)}">
    <input type="hidden" name="username" value="${V.esc(code)}"><input type="hidden" name="password" value="${V.esc(code)}">
    <input type="hidden" name="dst" value="${V.esc(params.dst || '')}"><button class="btn primary">Start browsing</button></form>
    <script>setTimeout(()=>document.getElementById('rl').submit(),1500)</script>`;
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, ...opts });

// Public captive portal
route('GET', '/', (req, res, { query }) => send(res, 200, V.portal({ plans: db.listPlans(), params: query, publicUrl: publicUrl(req) })));
route('GET', '/qr.svg', (req, res, { query }) => send(res, 200, qrSvg(publicUrl(req)), 'image/svg+xml',
  { 'Cache-Control': 'public, max-age=86400', ...(query.download ? { 'Content-Disposition': 'attachment; filename="voucher-page-qr.svg"' } : {}) }));
route('GET', '/offline', (req, res) => send(res, 200, V.offline()));
const LOADING_HTML = loadingPage(V.BRAND);
route('GET', '/loading', (req, res) => send(res, 200, LOADING_HTML, 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' }));
route('GET', '/sw.js', (req, res) => send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'sw.js')), 'text/javascript', { 'Cache-Control': 'no-cache' }));
route('GET', '/manifest.webmanifest', (req, res) => send(res, 200, JSON.stringify({
  name: V.BRAND + ' WiFi', short_name: V.BRAND, description: 'Sign in to ' + V.BRAND + ' WiFi with your voucher code',
  start_url: '/', scope: '/', display: 'standalone', background_color: '#020560', theme_color: '#020560',
  icons: [
    { src: '/static/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/static/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/static/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}), 'application/manifest+json'));

route('POST', '/redeem', async (req, res) => {
  const body = await readBody(req); const ip = body.ip || clientIp(req);
  if (limited(clientIp(req))) return send(res, 429, V.portal({ error: 'Too many attempts. Try again in a few minutes.', plans: db.listPlans(), params: body }));
  const r = db.redeem(body.code, { mac: body.mac, ip });
  if (!r.ok) { failed(clientIp(req)); return send(res, 400, V.portal({ error: r.error, plans: db.listPlans(), params: body })); }
  send(res, 200, V.connected({ voucher: r.voucher, firstUse: r.firstUse, dst: /^https?:\/\//.test(body.dst || '') ? body.dst : '', routerLogin: routerLoginForm(body, r.voucher.code) }));
});

route('GET', '/status', (req, res, { query }) => {
  if (!query.code) return send(res, 200, V.status({}));
  if (limited(clientIp(req))) return send(res, 429, V.status({ error: 'Too many attempts. Try again later.' }));
  const v = db.getVoucher(query.code);
  if (!v) failed(clientIp(req));
  send(res, 200, V.status({ voucher: v, code: query.code, error: v ? null : 'Voucher not found.' }));
});

// Router / integration API (send header X-API-Key)
const apiAuth = req => API_KEY && req.headers['x-api-key'] && req.headers['x-api-key'].length === API_KEY.length &&
  crypto.timingSafeEqual(Buffer.from(req.headers['x-api-key']), Buffer.from(API_KEY));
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
route('GET', '/healthz', (req, res) => json(res, 200, { ok: true }));

// Admin auth
route('GET', '/admin/login', (req, res) => send(res, 200, V.login({})));
route('POST', '/admin/login', async (req, res) => {
  const { password = '' } = await readBody(req);
  if (limited('admin:' + clientIp(req))) return send(res, 429, V.login({ error: 'Too many attempts. Wait 10 minutes.' }));
  const a = crypto.createHash('sha256').update(password).digest(), b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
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
  act(Number(params.id)); redirect(res, req.headers.referer || '/admin/vouchers', flashCookie('ok', 'Voucher updated.'));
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
  const lines = rows.map(v => `/ip hotspot user add name="${v.code}" password="${v.code}" limit-uptime=${v.duration_minutes}m comment="batch ${params.id} ${v.plan_name}"`);
  send(res, 200, lines.join('\n') + '\n', 'text/plain', { 'Content-Disposition': `attachment; filename="batch-${params.id}.rsc"` });
}, A);
route('GET', '/admin/plans', (req, res) => send(res, 200, V.plans({ plans: db.listPlans(true), flash: takeFlash(req, res) })), A);
route('POST', '/admin/plans', async (req, res) => {
  const b = await readBody(req); const mins = Math.round(Number(b.duration) * Number(b.unit));
  if (!b.name || !(mins > 0) || !(Number(b.price) >= 0)) return redirect(res, '/admin/plans', flashCookie('error', 'Check the plan details.'));
  db.createPlan({ name: b.name.trim(), duration_minutes: mins, price: Number(b.price), data_limit_mb: Number(b.data_limit_mb) || null });
  redirect(res, '/admin/plans', flashCookie('ok', `Plan "${b.name}" added.`));
}, A);
route('POST', '/admin/plans/:id/toggle', (req, res, { params }) => { db.togglePlan(Number(params.id)); redirect(res, '/admin/plans'); }, A);
route('GET', '/admin/export.csv', (req, res, { query }) => {
  const rows = db.listVouchers({ q: query.q, status: query.status, batch: query.batch, limit: 5000 });
  const cols = ['code', 'plan_name', 'price', 'status', 'batch_id', 'device_mac', 'device_ip', 'first_used_at', 'expires_at', 'created_at'];
  const csv = [cols.join(','), ...rows.map(r => cols.map(c => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
  send(res, 200, csv, 'text/csv', { 'Content-Disposition': 'attachment; filename="vouchers.csv"' });
}, A);

// ---------- server ----------
const STATIC = path.join(__dirname, 'public');
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/static/')) {
      const file = path.join(STATIC, path.normalize(url.pathname.slice(8)).replace(/^(\.\.[/\\])+/, ''));
      if (!file.startsWith(STATIC) || !fs.existsSync(file)) return send(res, 404, 'Not found', 'text/plain');
      return send(res, 200, fs.readFileSync(file), ({'.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon'})[path.extname(file)] || 'application/octet-stream', { 'Cache-Control': 'public, max-age=3600' });
    }
    for (const r of routes) {
      const m = r.method === req.method && url.pathname.match(r.re);
      if (!m) continue;
      if (r.admin && !isAdmin(req)) return redirect(res, '/admin/login');
      return await r.handler(req, res, { params: m.groups || {}, query: Object.fromEntries(url.searchParams) });
    }
    send(res, 404, V.portal({ error: 'Page not found.', plans: [], params: {} }));
  } catch (e) { console.error(e); if (!res.headersSent) send(res, 500, 'Something went wrong', 'text/plain'); }
});
server.listen(PORT, () => console.log(`WiFi voucher system running on http://localhost:${PORT}  (admin: /admin)`));
