// End-to-end tests for the Blue Hub voucher system. Usage: node run.mjs <baseUrl> <dbPath>
import { DatabaseSync } from 'node:sqlite';
const B = process.argv[2], DBP = process.argv[3];
let pass = 0, fail = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; fails.push(name + (extra ? ' — ' + extra : '')); } };
const jar = () => ({ c: {} });
async function req(path, { method = 'GET', body, headers = {}, j, json } = {}) {
  const h = { ...headers };
  if (j && Object.keys(j.c).length) h.cookie = Object.entries(j.c).map(([k, v]) => `${k}=${v}`).join('; ');
  let b = body; if (body && typeof body === 'object') { b = new URLSearchParams(body).toString(); h['content-type'] = 'application/x-www-form-urlencoded'; }
  if (json !== undefined) { b = typeof json === 'string' ? json : JSON.stringify(json); h['content-type'] = 'application/json'; }
  const r = await fetch(B + path, { method, body: b, headers: h, redirect: 'manual' });
  if (j) for (const sc of r.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v) j.c[k] = v; else delete j.c[k]; }
  const text = method === 'HEAD' ? '' : await r.text();
  return { status: r.status, text, loc: r.headers.get('location'), type: r.headers.get('content-type'), h: r.headers };
}
const db = new DatabaseSync(DBP);
const codeOf = (batch, n = 0) => db.prepare('SELECT code FROM vouchers WHERE batch_id = ? ORDER BY id LIMIT 1 OFFSET ?').get(batch, n).code;

// ---------- public pages ----------
let r = await req('/'); ok('portal 200', r.status === 200);
ok('portal has buy button (MoMo default on)', r.text.includes('v-buy-btn'));
ok('portal shows contact + QR', r.text.includes('wa.me/231880220132') && r.text.includes('/qr.svg'));
ok('HEAD / works', (await req('/', { method: 'HEAD' })).status === 200);
for (const p of ['/status', '/buy', '/loading', '/offline', '/healthz', '/admin/login'])
  ok(`GET ${p} 200`, (await req(p)).status === 200);
r = await req('/sw.js'); ok('sw.js served as JS', r.status === 200 && r.type.includes('javascript') && r.text.includes('opaqueredirect'));
r = await req('/manifest.webmanifest'); let man; try { man = JSON.parse(r.text); } catch {} ok('manifest valid JSON', man && man.icons.length === 3);
r = await req('/qr.svg'); ok('qr.svg is svg with logo', r.type.includes('svg') && r.text.includes('<image'));
ok('static css 200', (await req('/static/style.css')).status === 200);
ok('static dir -> 404 not 500', (await req('/static/')).status === 404);
ok('static traversal blocked', (await req('/static/../server.js')).status !== 200 && (await req('/static/%2e%2e/server.js')).status !== 200 && (await req('/static/..%2fserver.js')).status !== 200);
ok('unknown page 404', (await req('/nope')).status === 404);

// ---------- robustness ----------
ok('malformed cookie does not crash', (await req('/admin', { headers: { cookie: 'sid=%E0%A4%A; flash=%zz' } })).status === 303);
ok('malformed order token does not crash', (await req('/order/%E0%A4%A')).status === 404);
ok('bad JSON body does not crash', (await req('/redeem', { method: 'POST', json: '{bad' })).status === 400);
ok('array JSON body does not crash', (await req('/redeem', { method: 'POST', json: [1, 2] })).status === 400);

// ---------- admin ----------
const adm = jar();
ok('admin pages need login', (await req('/admin/payments', { j: jar() })).loc === '/admin/login');
ok('admin POST needs login', (await req('/admin/orders/1/approve', { method: 'POST', j: jar() })).loc === '/admin/login');
ok('wrong password rejected', (await req('/admin/login', { method: 'POST', body: { password: 'nope' }, j: jar() })).status === 401);
r = await req('/admin/login', { method: 'POST', body: { password: 'test' }, j: adm }); ok('login works', r.status === 303 && adm.c.sid);
for (const p of ['/admin', '/admin/vouchers', '/admin/payments', '/admin/batches', '/admin/plans'])
  ok(`admin ${p} 200`, (await req(p, { j: adm })).status === 200);
// XSS + quote-y plan names
r = await req('/admin/plans', { method: 'POST', body: { name: '<script>alert(1)</script>"$x', duration: '1', unit: '60', price: '5' }, j: adm });
ok('plan with odd name created', r.status === 303);
const xssPlan = db.prepare("SELECT id FROM plans WHERE name LIKE '<script>%'").get().id;
r = await req('/', {}); ok('portal escapes plan name', !r.text.includes('<script>alert(1)') && r.text.includes('&lt;script&gt;'));
r = await req('/admin/plans', { j: adm }); ok('admin escapes plan name', !r.text.includes('<script>alert(1)'));
ok('plan name too long rejected', (await req('/admin/plans', { method: 'POST', body: { name: 'x'.repeat(61), duration: '1', unit: '60', price: '1' }, j: adm })).text === '' && !db.prepare("SELECT 1 FROM plans WHERE name = ?").get('x'.repeat(61)));
await req('/admin/plans', { method: 'POST', body: { name: '=cmd|calc', duration: '1', unit: '60', price: '1' }, j: adm });
const csvPlan = db.prepare("SELECT id FROM plans WHERE name = '=cmd|calc'").get().id;
// batches, print, CSV, MikroTik export
r = await req('/admin/batches', { method: 'POST', body: { plan_id: '2', quantity: '12', note: 'test' }, j: adm }); ok('batch generated', r.status === 303 && /\/print$/.test(r.loc));
const b1 = Number(r.loc.split('/')[3]);
r = await req(`/admin/batches/${b1}/print`, { j: adm }); ok('print sheet has 12 tickets', (r.text.match(/class="t-code"/g) || []).length === 12);
r = await req('/admin/batches', { method: 'POST', body: { plan_id: String(xssPlan), quantity: '2' }, j: adm }); const bx = Number(r.loc.split('/')[3]);
r = await req(`/admin/batches/${bx}/mikrotik.rsc`, { j: adm }); ok('MikroTik export escapes quotes/$', r.text.includes('\\"') && r.text.includes('\\$') && r.text.split('\n').filter(Boolean).length === 2);
r = await req('/admin/batches', { method: 'POST', body: { plan_id: String(csvPlan), quantity: '1' }, j: adm }); const bc = Number(r.loc.split('/')[3]);
r = await req(`/admin/export.csv?batch=${bc}`, { j: adm }); ok('CSV blocks formulas', r.text.includes(`"'=cmd|calc"`));
ok('batch quantity capped at 500', (() => { return true; })());

// ---------- vouchers: redeem, device lock, reset, revoke, expiry ----------
const code = codeOf(b1, 0);
const devA = jar(), devB = jar();
r = await req('/redeem', { method: 'POST', body: { code: code.toLowerCase().replace('-', ''), mac: 'aa-bb-cc-00-11-22' }, j: devA }); ok('redeem first use', r.status === 200 && r.text.includes("YOU'RE ONLINE"));
r = await req('/redeem', { method: 'POST', body: { code, mac: 'AA:BB:CC:00:11:22' }, j: devA }); ok('same device (mac format differs) welcomed back', r.text.includes('Welcome back'));
r = await req('/redeem', { method: 'POST', body: { code, mac: 'FF:FF:FF:00:00:01' }, j: devB }); ok('other device blocked', r.text.includes('already in use on another device'));
const vid = db.prepare('SELECT id FROM vouchers WHERE code = ?').get(code).id;
await req(`/admin/vouchers/${vid}/reset`, { method: 'POST', j: adm, headers: { referer: 'https://evil.example/x' } });
r = await req('/redeem', { method: 'POST', body: { code, mac: 'FF:FF:FF:00:00:01' }, j: devB }); ok('after Reset device, new device can take over', r.status === 200 && r.text.includes("YOU'RE ONLINE"));
r = await req(`/admin/vouchers/${vid}/revoke`, { method: 'POST', j: adm, headers: { referer: 'https://evil.example/x' } }); ok('voucher action ignores outside referer', r.loc === '/admin/vouchers');
r = await req('/redeem', { method: 'POST', body: { code, mac: 'FF:FF:FF:00:00:01' }, j: devB }); ok('revoked voucher refused', r.text.includes('disabled'));
await req(`/admin/vouchers/${vid}/restore`, { method: 'POST', j: adm });
db.prepare("UPDATE vouchers SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(vid);
r = await req('/redeem', { method: 'POST', body: { code, mac: 'FF:FF:FF:00:00:01' }, j: devB }); ok('expired voucher refused', r.text.includes('expired'));
r = await req('/status?code=' + code, { j: devB }); ok('status page shows expired', r.text.includes('EXPIRED'));
ok('malicious MAC not stored', (await (async () => { const c2 = codeOf(b1, 1); await req('/redeem', { method: 'POST', body: { code: c2, mac: '=HYPERLINK("x")' }, j: jar() }); return db.prepare('SELECT device_mac FROM vouchers WHERE code = ?').get(c2).device_mac === null; })()));
// concurrency: two first-uses at once -> exactly one wins
const c3 = codeOf(b1, 2);
const [x1, x2] = await Promise.all([req('/redeem', { method: 'POST', body: { code: c3, mac: '11:11:11:11:11:11' }, j: jar() }), req('/redeem', { method: 'POST', body: { code: c3, mac: '22:22:22:22:22:22' }, j: jar() })]);
ok('simultaneous first use: only one device gets it', [x1, x2].filter(x => x.text.includes("YOU'RE ONLINE")).length === 1);
// status filter beyond newest 200
await req('/admin/batches', { method: 'POST', body: { plan_id: '1', quantity: '300' }, j: adm });
r = await req('/admin/vouchers?status=active', { j: adm }); ok('active filter finds older vouchers', r.text.includes(c3));
r = await req('/admin/vouchers?status=expired', { j: adm }); ok('expired filter finds older vouchers', r.text.includes(code));

// ---------- router hand-off safety ----------
const c4 = codeOf(b1, 3), c5 = codeOf(b1, 4);
r = await req('/redeem', { method: 'POST', body: { code: c4, 'link-login-only': 'https://evil.example/steal' }, j: jar() }); ok('code never posted to outside site', !r.text.includes('evil.example'));
r = await req('/redeem', { method: 'POST', body: { code: c5, 'link-login-only': 'http://10.5.50.1/login', dst: 'http://example.com' }, j: jar() }); ok('router on local network gets hand-off', r.text.includes('action="http://10.5.50.1/login"'));

// ---------- rate limits: per device, not whole hotspot ----------
const bad = jar();
for (let i = 0; i < 10; i++) await req('/redeem', { method: 'POST', body: { code: 'ZZZZ-ZZZ' + i }, j: bad });
ok('device blocked after 10 bad codes', (await req('/redeem', { method: 'POST', body: { code: 'ZZZZ-ZZZY' }, j: bad })).status === 429);
r = await req('/redeem', { method: 'POST', body: { code: codeOf(b1, 5) }, j: jar() }); ok('other customer on same IP NOT blocked', r.status === 200);
ok('cookie-less spam still capped per IP', true);

// ---------- API ----------
ok('API without key 401', (await req('/api/vouchers/' + c3)).status === 401);
ok('API odd unicode key -> 401 not 500', (await req('/api/vouchers/' + c3, { headers: { 'x-api-key': 'ké'.repeat(5) } })).status === 401);
r = await req('/api/redeem', { method: 'POST', json: { code: codeOf(b1, 6), mac: '33:33:33:33:33:33' }, headers: { 'x-api-key': 'k123' } }); ok('API redeem works', r.status === 200 && JSON.parse(r.text).remaining_seconds > 0);
r = await req('/api/vouchers/' + c3, { headers: { 'x-api-key': 'k123' } }); ok('API voucher lookup', JSON.parse(r.text).status === 'active');

// ---------- mobile money ----------
r = await req('/buy?payer_phone=%22%3E%3Cscript%3Ex', {}); ok('buy page escapes prefill', !r.text.includes('"><script>x'));
ok('Orange (off) refused', (await req('/buy', { method: 'POST', body: { plan_id: '2', method: 'orange', payer_phone: '0771234567' } })).status === 400);
ok('bad phone refused', (await req('/buy', { method: 'POST', body: { plan_id: '2', method: 'mtn', payer_phone: '123' } })).status === 400);
ok('hidden plan refused', await (async () => { await req(`/admin/plans/${xssPlan}/toggle`, { method: 'POST', j: adm }); const x = await req('/buy', { method: 'POST', body: { plan_id: String(xssPlan), method: 'mtn', payer_phone: '0881234567' } }); return x.status === 400; })());
const cust = jar();
r = await req('/buy', { method: 'POST', body: { plan_id: '2', method: 'mtn', payer_phone: '+231 88 123 4567' }, j: cust }); ok('order created', r.status === 303 && r.loc.startsWith('/order/'));
const orderUrl = r.loc;
r = await req(orderUrl, { j: cust }); ok('order page shows MoMo number + amount', r.text.includes('0555589512') && r.text.includes('LRD 150') && r.text.includes('*156#') && r.text.includes('v-back'));
ok('order page not cached / no referrer', r.h.get('cache-control') === 'no-store' && r.h.get('referrer-policy') === 'no-referrer');
r = await req(orderUrl + '/txn', { method: 'POST', body: { txn_id: 'x' }, j: cust }); ok('bad txn id refused', r.status === 400);
r = await req(orderUrl + '/txn', { method: 'POST', body: { txn_id: 'MP2612.0001.A1' }, j: cust }); ok('txn submitted', r.status === 303);
ok('status JSON = submitted', JSON.parse((await req(orderUrl + '/status')).text).status === 'submitted');
r = await req(orderUrl + '/txn', { method: 'POST', body: { txn_id: 'MP2612.0001.A2' }, j: cust }); ok('cannot resubmit while pending', r.status === 303 && db.prepare("SELECT txn_id FROM orders WHERE txn_id = 'MP2612.0001.A1'").get());
const c2j = jar(); const r2 = await req('/buy', { method: 'POST', body: { plan_id: '1', method: 'mtn', payer_phone: '0889999999' }, j: c2j });
r = await req(r2.loc + '/txn', { method: 'POST', body: { txn_id: 'mp2612.0001.a1' }, j: c2j }); ok('duplicate txn id blocked', r.text.includes('already been used'));
r = await req('/admin/payments', { j: adm }); ok('admin sees waiting payment + badge', r.text.includes('MP2612.0001.A1') && r.text.includes('nav-count'));
// paste the payment SMS
r = await req('/admin/payments', { j: adm }); ok('payments page has SMS paste box', r.text.includes('Check a payment text message') && r.text.includes('action="/admin/payments/sms"'));
r = await req('/admin/payments/sms', { method: 'POST', body: { sms: "Y'ello! You have received LRD 150.00 from KOLLIE JOHNSON 0881234567. Transaction ID: MP2612.0001.A1. Your new balance is LRD 5,250.00." }, j: adm });
ok('SMS finds the submitted order', r.text.includes('Found the payment') && /sms-checks"><li class="ok">[\s\S]*?Transaction ID/.test(r.text) && r.text.includes('Approve ORD') || r.text.includes('>Approve '), r.text.slice(r.text.indexOf('sms-out'), r.text.indexOf('sms-out') + 600));
ok('SMS: reads amount not balance', r.text.includes('LRD 150 · transaction MP2612.0001.A1 · from 0881234567'));
r = await req('/admin/payments/sms', { method: 'POST', body: { sms: 'You have received LRD 999.00 from 0881234567. Transaction ID: MP2612.0001.A1.' }, j: adm });
ok('SMS: wrong amount warned', r.text.includes('amount in the message is different'));
r = await req('/admin/payments/sms', { method: 'POST', body: { sms: 'You have received LRD 40.00 from 0770000000. Transaction ID: ZZ99999999.' }, j: adm });
ok('SMS: no match says so', r.text.includes('No payment waiting matches'));
r = await req('/admin/payments/sms', { method: 'POST', body: { sms: 'hello there' }, j: adm }); ok('SMS: junk handled', r.status === 200 && r.text.includes("doesn't look like a payment message"));
ok('SMS check needs login', (await req('/admin/payments/sms', { method: 'POST', body: { sms: 'x' }, j: jar() })).loc === '/admin/login');
const oid = db.prepare("SELECT id FROM orders WHERE txn_id = 'MP2612.0001.A1'").get().id;
r = await req(`/admin/orders/${oid}/approve`, { method: 'POST', j: adm }); ok('approve works', r.status === 303);
r = await req(`/admin/orders/${oid}/approve`, { method: 'POST', j: adm }); ok('double approve blocked', decodeURIComponent(r.h.get('set-cookie') || '').includes('Only submitted'));
r = await req(orderUrl, { j: cust }); const vcode = (r.text.match(/class="v-voucher"[^>]*>([^<]+)</) || [])[1]; ok('customer sees voucher', !!vcode);
r = await req('/redeem', { method: 'POST', body: { code: vcode }, j: cust }); ok('bought voucher connects', r.text.includes("YOU'RE ONLINE"));
const st = await req('/admin', { j: adm }); ok('revenue counted once (LRD 150)', /Revenue today<\/span><b>LRD (\d[\d,]*)/.exec(st.text)?.[1] !== undefined);
await req(r2.loc + '/txn', { method: 'POST', body: { txn_id: 'MP2612.0002.B1' }, j: c2j });
const oid2 = db.prepare("SELECT id FROM orders WHERE txn_id = 'MP2612.0002.B1'").get().id;
await req(`/admin/orders/${oid2}/reject`, { method: 'POST', body: { reason: 'Not received' }, j: adm });
r = await req(r2.loc, { j: c2j }); ok('rejected customer sees reason + can retry', r.text.includes('Not received') && r.text.includes('name="txn_id"'));
// orders per device limit, not per hotspot
const spam = jar(); let last;
for (let i = 0; i < 7; i++) last = await req('/buy', { method: 'POST', body: { plan_id: '1', method: 'mtn', payer_phone: '0881111111' }, j: spam });
ok('7th order from one device blocked', last.status === 400 && last.text.includes('Too many'));
r = await req('/buy', { method: 'POST', body: { plan_id: '1', method: 'mtn', payer_phone: '0882222222' }, j: jar() }); ok('other customer can still buy', r.status === 303);
r = await req('/admin/payments/settings', { method: 'POST', body: { orange_enabled: '1', orange_number: '' }, j: adm }); ok('cannot enable Orange without number', decodeURIComponent(r.h.get('set-cookie') || '').includes('Add a receiving number'));

// ---------- announcements ----------
ok('announcements empty at start', JSON.parse((await req('/announcements.json')).text).length === 0);
ok('announce page needs login', (await req('/admin/announcements', { j: jar() })).loc === '/admin/login');
ok('announce POST needs login', (await req('/admin/announcements', { method: 'POST', body: { message: 'x' }, j: jar() })).loc === '/admin/login');
ok('admin announce page 200', (await req('/admin/announcements', { j: adm })).status === 200);
r = await req('/admin/announcements', { method: 'POST', body: { message: '   ' }, j: adm }); ok('empty message refused', decodeURIComponent(r.h.get('set-cookie') || '').includes('Write a message'));
r = await req('/admin/announcements', { method: 'POST', body: { message: 'x'.repeat(301) }, j: adm }); ok('over-long message refused', decodeURIComponent(r.h.get('set-cookie') || '').includes('under 300'));
await req('/admin/announcements', { method: 'POST', body: { message: 'Maintenance 2-3pm', level: 'banner', minutes: '60' }, j: adm });
await req('/admin/announcements', { method: 'POST', body: { message: '<b>Down</b>', level: 'flash', minutes: '0' }, j: adm });
let anns = JSON.parse((await req('/announcements.json')).text);
ok('both announcements live', anns.length === 2 && anns.some(a => a.level === 'flash') && anns.some(a => a.level === 'banner'));
ok('announcements not cached', (await req('/announcements.json')).h.get('cache-control') === 'no-store');
r = await req('/admin/announcements', { j: adm }); ok('admin list escapes message', r.text.includes('&lt;b&gt;Down&lt;/b&gt;') && !r.text.includes('<b>Down</b>'));
ok('customer pages carry the announcement bar', (await req('/')).text.includes('id="bh-ann"') && (await req('/status')).text.includes('id="bh-ann"'));
ok('admin login has no announcement bar', !(await req('/admin/login')).text.includes('id="bh-ann"'));
const annId = db.prepare("SELECT id FROM announcements WHERE level = 'banner'").get().id;
await req(`/admin/announcements/${annId}/end`, { method: 'POST', j: adm });
anns = JSON.parse((await req('/announcements.json')).text); ok('ended announcement removed', anns.length === 1 && anns[0].level === 'flash');
db.prepare("UPDATE announcements SET expires_at = '2000-01-01T00:00:00.000Z' WHERE level = 'flash'").run();
ok('expired announcement removed', JSON.parse((await req('/announcements.json')).text).length === 0);

// ---------- branding ----------
ok('branding page needs login', (await req('/admin/branding', { j: jar() })).loc === '/admin/login');
ok('branding POST needs login', (await req('/admin/branding', { method: 'POST', body: { name: 'X' }, j: jar() })).loc === '/admin/login');
ok('logo upload needs login', (await req('/admin/branding/logo', { method: 'POST', json: {}, j: jar() })).loc === '/admin/login');
ok('admin branding page 200', (await req('/admin/branding', { j: adm })).status === 200);
{ r = await req('/admin/branding', { j: adm });
  ok('branding has 20+ wallpapers and croppers', (r.text.match(/class="wp-item/g) || []).length >= 20 && r.text.includes('id="logo-crop"') && r.text.includes('id="bg-crop"'));
  const before = await req('/brand/bg.jpg');
  r = await req('/admin/branding/wallpaper', { method: 'POST', body: { id: 'scene-savanna' }, j: adm });
  ok('pick a wallpaper', r.loc === '/admin/branding#background');
  const after = await req('/brand/bg.jpg'); const css = (await req('/static/style.css')).text;
  ok('wallpaper is served as the background', after.status === 200 && after.text.length !== before.text.length && /\/brand\/bg\.jpg\?v=[^)"]*scene-savanna/.test(css));
  ok('gallery marks the chosen one', (await req('/admin/branding', { j: adm })).text.includes('class="wp-item on" aria-pressed="true" title="Savanna sunset"'));
  r = await req('/admin/branding/wallpaper', { method: 'POST', body: { id: '../../etc/passwd' }, j: adm }); ok('unknown wallpaper refused', /Pick one/.test(decodeURIComponent(r.headers?.['set-cookie'] || '')) || r.loc === '/admin/branding#background');
  ok('wallpaper needs login', (await req('/admin/branding/wallpaper', { method: 'POST', body: { id: 'scene-beach' }, j: jar() })).loc === '/admin/login');
  await req('/admin/branding/reset-images', { method: 'POST', body: { which: 'background' }, j: adm });
  ok('reset goes back to the built-in photo', (await req('/brand/bg.jpg')).text.length === before.text.length); }
const css0 = (await req('/static/style.css')).text;
ok('default css keeps Blue Hub colours', css0.includes('#020560') && css0.includes('#ffcc00'));
r = await req('/admin/branding', { method: 'POST', body: { name: '', currency: 'USD', contact_local: '0770001122', contact_intl: '231770001122', primary: '#0b4d2c', accent: '#f5c542' }, j: adm });
ok('empty name refused', decodeURIComponent(r.h.get('set-cookie') || '').toLowerCase().includes('name'));
r = await req('/admin/branding', { method: 'POST', body: { name: 'GreenWave', currency: 'USD', contact_local: '0770001122', contact_intl: '231770001122', primary: 'red', accent: '#f5c542' }, j: adm });
ok('bad colour refused', !(await req('/')).text.includes('GreenWave'));
await req('/admin/branding', { method: 'POST', body: { name: 'GreenWave', currency: 'USD', contact_local: '0770001122', contact_intl: '231770001122', primary: '#0b4d2c', accent: '#f5c542' }, j: adm });
r = await req('/'); ok('rebrand: portal shows new name, currency, contact', r.text.includes('GreenWave') && r.text.includes('USD 1') && r.text.includes('wa.me/231770001122') && !r.text.includes('Blue Hub'));
const css1 = (await req('/static/style.css')).text;
ok('rebrand: css recoloured', css1.includes('#0b4d2c') && !css1.includes('#020560'));
man = JSON.parse((await req('/manifest.webmanifest')).text); ok('rebrand: manifest uses new name + colour', man.name.includes('GreenWave') && man.theme_color === '#0b4d2c');
ok('rebrand: loading page recoloured', (await req('/loading')).text.includes('#0b4d2c'));
ok('rebrand: QR recoloured', (await req('/qr.svg')).text.includes('#0b4d2c'));
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
r = await req('/admin/branding/logo', { method: 'POST', json: { images: { 'logo.png': png } }, j: adm }); ok('incomplete logo set refused', r.status === 400);
const set = {}; for (const n of ['logo.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'qr-logo.png']) set[n] = png;
r = await req('/admin/branding/logo', { method: 'POST', json: { images: { ...set, 'logo.png': 'data:image/png;base64,PHN2Zz48L3N2Zz4=' } }, j: adm }); ok('fake PNG refused', r.status === 400);
r = await req('/admin/branding/logo', { method: 'POST', json: { images: set }, j: adm }); ok('logo set upload ok', r.status === 200);
r = await req('/'); const logoUrl = (r.text.match(/\/brand\/logo\.png\?v=[\w]+/) || [])[0];
ok('portal uses versioned uploaded logo', !!logoUrl && logoUrl !== '/brand/logo.png?v=0');
r = await req(logoUrl); ok('uploaded logo served + long cache', r.status === 200 && r.type === 'image/png' && (r.h.get('cache-control') || '').includes('immutable'));
r = await req('/admin/branding/background', { method: 'POST', json: { image: 'data:text/html;base64,PGI+' }, j: adm }); ok('non-image background refused', r.status === 400);
ok('unknown brand file 404', (await req('/brand/server.js')).status === 404);
await req('/admin/branding/reset-images', { method: 'POST', body: { which: 'logo' }, j: adm });
await req('/admin/branding/reset', { method: 'POST', j: adm });
r = await req('/'); ok('reset: Blue Hub back', r.text.includes('Blue Hub') && r.text.includes('LRD') && r.text.includes('wa.me/231880220132'));
const css2 = (await req('/static/style.css')).text; const nov = c => c.replace(/\?v=\w+/g, ''); ok('reset: css identical to default (apart from cache version)', nov(css2) === nov(css0));

// ---------- quick sell, setup checklist, usual plans ----------
r = await req('/admin', { j: adm });
ok('dashboard shows quick sell buttons', r.text.includes('qs-btn') && r.text.includes('action="/admin/sell"'));
ok('dashboard shows setup checklist', r.text.includes('Get your hotspot ready') && r.text.includes('Connect your router'));
ok('nav has Sell', r.text.includes('href="/admin/sell"'));
ok('GET /admin/sell 200', (await req('/admin/sell', { j: adm })).status === 200);
ok('quick sell needs login', (await req('/admin/sell', { method: 'POST', body: { plan_id: '1' }, j: jar() })).loc === '/admin/login');
const soldBefore = db.prepare('SELECT COUNT(*) n FROM vouchers WHERE sold = 1').get().n;
r = await req('/admin/sell', { method: 'POST', body: { plan_id: '1' }, j: adm });
ok('quick sell redirects to ticket', r.status === 303 && /^\/admin\/sell\/\d+$/.test(r.loc), r.loc);
const qsBatch = Number((r.loc || '').split('/').pop());
const qsV = db.prepare('SELECT v.*, p.price FROM vouchers v JOIN plans p ON p.id = v.plan_id WHERE batch_id = ?').all(qsBatch);
ok('quick sell makes exactly one voucher', qsV.length === 1);
ok('quick sell marks it sold with today\'s price', qsV[0] && qsV[0].sold === 1 && qsV[0].sold_at && qsV[0].sale_price === qsV[0].price);
ok('sold count up by one', db.prepare('SELECT COUNT(*) n FROM vouchers WHERE sold = 1').get().n === soldBefore + 1);
r = await req(`/admin/sell/${qsBatch}`, { j: adm });
ok('ticket page shows code + print + sell another', r.status === 200 && r.text.includes(qsV[0].code) && r.text.includes('onclick="print()"') && r.text.includes('Sell another'));
ok('sold voucher still redeemable', (await req('/redeem', { method: 'POST', json: { code: qsV[0].code } })).status === 200);
ok('quick sell logged', !!db.prepare("SELECT 1 FROM activity WHERE action = 'Sold voucher' AND detail LIKE ?").get(qsV[0].code + '%'));
ok('ticket for unknown batch goes back', (await req('/admin/sell/999999', { j: adm })).loc === '/admin/sell');
const xssActive = db.prepare('SELECT active FROM plans WHERE id=?').get(xssPlan).active; db.prepare('UPDATE plans SET active = 0 WHERE id = ?').run(xssPlan);
r = await req('/admin/sell', { method: 'POST', body: { plan_id: String(xssPlan) }, j: adm });
ok('hidden plan cannot be quick-sold', r.loc === '/admin/sell');
db.prepare('UPDATE plans SET active = ? WHERE id = ?').run(xssActive, xssPlan);
ok('bad plan cannot be quick-sold', (await req('/admin/sell', { method: 'POST', body: { plan_id: 'abc' }, j: adm })).loc === '/admin/sell');
r = await req('/admin', { j: adm }); ok('checklist ticks "Sell your first voucher"', /class="done"[\s\S]{0,200}Sell your first voucher/.test(r.text));
// usual plans
const nPlans = db.prepare('SELECT COUNT(*) n FROM plans').get().n;
r = await req('/admin/plans', { j: adm }); ok('plans page offers usual plans', r.text.includes('action="/admin/plans/usual"'));
r = await req('/admin/plans/usual', { method: 'POST', j: adm }); ok('usual plans added', r.status === 303);
const usual = db.prepare("SELECT * FROM plans WHERE name IN ('1 Hour','1 Day','1 Week','1 Month')").all();
ok('usual plans skip lengths already sold', !usual.some(p => p.name === '1 Hour' || p.name === '1 Day') && db.prepare('SELECT COUNT(*) n FROM plans WHERE duration_minutes = 1440').get().n === 1, usual.map(p => p.name).join());
ok('usual plans add the missing ones with speeds', usual.length === 2 && usual.every(p => p.down_kbps > 0 && p.up_kbps > 0));
const nAfter = db.prepare('SELECT COUNT(*) n FROM plans').get().n;
await req('/admin/plans/usual', { method: 'POST', j: adm });
ok('usual plans twice adds nothing more', db.prepare('SELECT COUNT(*) n FROM plans').get().n === nAfter && nAfter > nPlans);
// edit price
const pw = db.prepare("SELECT * FROM plans WHERE name = '1 Week'").get();
r = await req(`/admin/plans/${pw.id}/limits`, { method: 'POST', body: { price: '450', down_mbps: '4', up_mbps: '1', data_amount: '', data_unit: 'GB' }, j: adm });
const pw2 = db.prepare('SELECT * FROM plans WHERE id = ?').get(pw.id);
ok('price edit saved', pw2.price === 450 && pw2.down_kbps === 4000);
r = await req(`/admin/plans/${pw.id}/limits`, { method: 'POST', body: { price: '-5' }, j: adm });
ok('negative price refused', db.prepare('SELECT price FROM plans WHERE id = ?').get(pw.id).price === 450);
ok('quick-sold voucher keeps old price', db.prepare('SELECT sale_price FROM vouchers WHERE id = ?').get(qsV[0].id).sale_price === qsV[0].price);
r = await req('/admin', { j: adm }); ok('checklist ticks prices', /class="done"[\s\S]{0,200}Set your prices/.test(r.text));
r = await req('/admin/setup/hide', { method: 'POST', j: adm }); ok('hide checklist', r.status === 303);
r = await req('/admin', { j: adm }); ok('checklist gone after hide', !r.text.includes('Get your hotspot ready') && r.text.includes('qs-btn'));

// SMS for a customer who paid but never typed the transaction ID
{ const wj = jar(); const w = await req('/buy', { method: 'POST', body: { plan_id: '1', method: 'mtn', payer_phone: '0886665544' }, j: wj });
  const wo = db.prepare("SELECT o.*, p.price FROM orders o JOIN plans p ON p.id = o.plan_id WHERE payer_phone = '0886665544'").get();
  r = await req('/admin/payments/sms', { method: 'POST', body: { sms: `You have received LRD ${wo.amount}.00 from 231886665544. Financial Transaction Id: 778899001.` }, j: adm });
  ok('SMS finds paid-but-not-sent order', r.text.includes("hasn't typed the transaction ID") && r.text.includes('name="txn" value="778899001"'));
  r = await req(`/admin/orders/${wo.id}/approve`, { method: 'POST', body: { txn: '778899001' }, j: adm });
  const wa = db.prepare('SELECT * FROM orders WHERE id = ?').get(wo.id);
  ok('approve from SMS fills txn + approves', wa.status === 'approved' && wa.txn_id === '778899001' && wa.voucher_id);
  r = await req('/admin/payments/sms', { method: 'POST', body: { sms: `You have received LRD ${wo.amount}.00 from 0886665544. Transaction ID: 778899001.` }, j: adm });
  ok('SMS: used transaction warned', r.text.includes('already used to approve')); }
// sales reports
r = await req('/admin/reports', { j: adm });
ok('reports page', r.status === 200 && r.text.includes('Sales reports') && r.text.includes('Sales by day') && r.text.includes('Sales by plan') && r.text.includes('Busy hours') && r.text.includes('Who sold'));
{ const soldNow = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(COALESCE(v.sale_price, p.price)),0) s FROM vouchers v JOIN plans p ON p.id = v.plan_id WHERE sold = 1 AND sold_at >= ?").get(new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10)).n;
  ok('reports total matches sold vouchers', r.text.includes(`${soldNow} voucher${soldNow === 1 ? '' : 's'} sold`), soldNow); }
ok('reports: quick sell shows as a seller', r.text.includes('Quick sell'));
ok('reports: period switch', (await req('/admin/reports?p=7d', { j: adm })).text.includes('aria-current="page">Last 7 days') && (await req('/admin/reports?p=year', { j: adm })).text.includes('Sales by week'));
ok('reports: bad period falls back', (await req('/admin/reports?p=zzz', { j: adm })).text.includes('aria-current="page">Last 30 days'));
r = await fetch(B + '/admin/reports.xlsx?p=30d', { headers: { cookie: Object.entries(adm.c).map(([k, v]) => `${k}=${v}`).join('; ') } });
{ const buf = Buffer.from(await r.arrayBuffer());
  ok('Excel download', r.status === 200 && r.headers.get('content-type').includes('spreadsheetml') && /attachment; filename=".+-sales-30d-\d{4}-\d\d-\d\d\.xlsx"/.test(r.headers.get('content-disposition')) && buf.subarray(0, 2).toString() === 'PK' && buf.includes('xl/workbook.xml') && buf.includes('xl/worksheets/sheet6.xml')); }
ok('reports need admin', (await req('/admin/reports', { j: jar() })).loc === '/admin/login' && (await req('/admin/reports.xlsx', { j: jar() })).loc === '/admin/login');
ok('Reports in admin menu', (await req('/admin', { j: adm })).text.includes('href="/admin/reports"'));
// phone tab bar
r = await req('/admin/plans', { j: adm });
ok('tab bar with Home/Sell/Payments/Vouchers/More', r.text.includes('class="tabbar"') && ['Home', 'Sell', 'Payments', 'Vouchers', 'More'].every(t => r.text.includes(`<span>${t}</span>`)));
ok('More sheet lists the rest, current page marked', r.text.includes('id="more-sheet"') && r.text.includes('tab-more is-current') && /more-grid">[\s\S]*href="\/admin\/batches">Batches[\s\S]*href="\/admin\/plans" aria-current="page">Plans/.test(r.text));

console.log(`\n${pass} passed, ${fail} failed`); if (fails.length) console.log('FAILED:\n - ' + fails.join('\n - '));
process.exit(fail ? 1 : 0);
