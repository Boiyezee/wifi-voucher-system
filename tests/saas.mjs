// Control Panel + client sites tests. Usage: node saas.mjs <baseUrl> <dbPath>
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const TOTP = createRequire(import.meta.url)('../totp.js');
const B = process.argv[2], DBP = process.argv[3], DIR = path.dirname(DBP);
let pass = 0, fail = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; fails.push(name + (extra ? ' — ' + extra : '')); } };
const jar = () => ({ c: {} });
async function req(p, { method = 'GET', body, headers = {}, j, json } = {}) {
  const h = { ...headers };
  if (j && Object.keys(j.c).length) h.cookie = Object.entries(j.c).map(([k, v]) => `${k}=${v}`).join('; ');
  let b = body; if (body && typeof body === 'object') { b = new URLSearchParams(body).toString(); h['content-type'] = 'application/x-www-form-urlencoded'; }
  if (json !== undefined) { b = JSON.stringify(json); h['content-type'] = 'application/json'; }
  const r = await fetch(B + p, { method, body: b, headers: h, redirect: 'manual' });
  const set = r.headers.getSetCookie();
  if (j) for (const sc of set) { const [kv] = sc.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v) j.c[k] = v; else delete j.c[k]; }
  return { status: r.status, text: await r.text(), loc: r.headers.get('location'), type: r.headers.get('content-type'), set, h: r.headers };
}
const flash = r => decodeURIComponent(r.set.join(';'));
const pdb = () => new DatabaseSync(path.join(DIR, 'platform.db'));
// Fake email provider: records what the app sends
import http from 'node:http';
const mails = [];
let cblPage = '<table><tr><th>Date</th><th>Buying</th><th>Selling</th></tr><tr><td>Friday, November 27, 2026</td><td>L$162.9912/US$1.00</td><td>L$165.1176/US$1.00</td></tr><tr><td>Thursday, November 26, 2026</td><td>L$163.2046/US$1.00</td><td>L$165.3005/US$1.00</td></tr></table>';
let ppAmount = '0', ppCaptureStatus = 'COMPLETED'; const ppCalls = [];
const mock = http.createServer((q, s) => { if (q.url.startsWith('/paypal')) { let d = ''; q.on('data', c => d += c); q.on('end', () => { ppCalls.push({ url: q.url, auth: q.headers.authorization, body: d });
    const J = (code, o) => { s.writeHead(code, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
    if (q.url.endsWith('/v1/oauth2/token')) return J(200, { access_token: 'TOK', expires_in: 3600 });
    if (q.url.endsWith('/v2/checkout/orders')) { ppAmount = JSON.parse(d).purchase_units[0].amount.value; return J(201, { id: 'ORDER7', status: 'PAYER_ACTION_REQUIRED', links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=ORDER7' }] }); }
    if (q.url.endsWith('/capture')) return J(201, { id: 'ORDER7', status: 'COMPLETED', payer: { email_address: 'ama@example.com' }, purchase_units: [{ payments: { captures: [{ id: 'CAP55', status: ppCaptureStatus, amount: { currency_code: 'USD', value: ppAmount } }] } }] });
    J(404, { message: 'not found' }); }); return; }
  if (q.url.startsWith('/cbl')) { s.writeHead(cblPage ? 200 : 503, { 'content-type': 'text/html' }); return s.end(cblPage || 'down'); } let d = ''; q.on('data', c => d += c); q.on('end', () => { const body = JSON.parse(d || '{}'); mails.push({ key: q.headers['api-key'], body });
  const failing = (body.to || []).some(t => String(t.email || t).startsWith('fail@')); s.writeHead(failing ? 400 : 201, { 'content-type': 'application/json' }); s.end(JSON.stringify(failing ? { message: 'invalid recipient' } : { messageId: 'x' })); }); }).listen(5590);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mailTo = (addr, subj) => mails.find(m => m.body.to.some(t => t.email === addr) && m.body.subject.includes(subj));
const SU = { business: 'GreenWave WiFi', slug: 'greenwave', contact_name: 'Ama Kollie', phone: '0771234567', email: 'ama@example.com', password: 'greenpass1', password2: 'greenpass1', plan: 'basic', agree: '1' };

// ---------- sign-up ----------
let r = await req('/signup'); ok('signup page 200', r.status === 200 && r.text.includes('name="slug"'));
r = await req('/signup', { method: 'POST', body: { ...SU, slug: 'admin' } }); ok('reserved address refused', r.status === 400 && r.text.includes('reserved'));
r = await req('/signup', { method: 'POST', body: { ...SU, agree: '' } }); ok('must agree to terms', r.status === 400 && r.text.includes('agree to the Terms of Service'));
r = await req('/signup'); ok('sign-up has terms checkbox + links', r.text.includes('name="agree"') && r.text.includes('href="/terms"') && r.text.includes('href="/privacy"'));
r = await req('/terms'); ok('terms page', r.status === 200 && r.text.includes('Terms of Service') && r.text.includes('Supreme World Corporation') && r.text.includes('Plans and payment') && !r.text.includes('{brand}') && r.text.includes('0555589512') && r.text.includes('0880220132'));
r = await req('/privacy'); ok('privacy page', r.status === 200 && r.text.includes('Privacy Policy') && r.text.includes('What we collect from WiFi customers') && !/\{(brand|company|call|whatsapp|contact)\}/.test(r.text));
{ const poses = new Set(); for (let i = 0; i < 25; i++) poses.add(((await req('/business')).text.match(/class="lp-mascot" src="[^"]+" width="\d+" height="\d+" alt="[^"]+" data-pose="([a-z-]+)"/) || [])[1]);
  ok('landing hero rotates mascot poses', poses.size >= 3 && !poses.has(undefined), [...poses].join()); }
ok('terms page uses the suit mascot', (await req('/terms')).text.includes('data-pose="suit-laptop"'));
r = await req('/static/mascots/thumbs-up.webp'); ok('mascot images served as webp', r.status === 200 && r.h.get('content-type') === 'image/webp');
ok('business page footer links legal', (await req('/business')).text.includes('href="/privacy"'));
r = await req('/signup', { method: 'POST', body: { ...SU, password2: 'nope' } }); ok('password mismatch refused', r.status === 400 && r.text.includes('do not match'));
r = await req('/signup', { method: 'POST', body: { ...SU, phone: '12' } }); ok('bad phone refused', r.status === 400 && r.text.includes('mobile number'));
r = await req('/signup', { method: 'POST', body: SU }); ok('signup works', r.status === 200 && r.text.includes('waiting for approval'));
r = await req('/signup', { method: 'POST', body: { ...SU, business: 'Copycat' } }); ok('duplicate address refused', r.status === 400 && r.text.includes('already taken'));
await sleep(400);
{ const o = mailTo('owner@bluehub.test', 'New sign-up: GreenWave WiFi (greenwave)');
  ok('owner emailed about the sign-up', !!o && o.key === 'xkeysib-test' && o.body.sender.email === 'noreply@bluehub.test' && o.body.htmlContent.includes('/owner/clients/') && o.body.textContent.includes('0771234567'));
  ok('client emailed that sign-up was received', !!mailTo('ama@example.com', 'We received your sign-up')); }
ok('password stored hashed', pdb().prepare("SELECT pw_hash FROM clients WHERE slug='greenwave'").get().pw_hash.startsWith('scrypt$'));
ok('signup not on client sites', (await req('/greenwave/signup')).status !== 200);
// business landing page
r = await req('/business'); ok('landing page 200', r.status === 200 && r.text.includes('Turn your WiFi into') && r.text.includes('name="from" value="landing"'));
ok('landing has link preview tags', r.text.includes('property="og:title" content="Blue Hub: turn your WiFi into steady income"') && /property="og:image" content="http[^"]+\/static\/og-image\.jpg/.test(r.text) && r.text.includes('summary_large_image'));
ok('admin pages have no preview tags', !(await req('/admin/login')).text.includes('og:title'));
ok('landing shows plans and routers', r.text.includes('Choose Standard') && r.text.includes('MikroTik') && r.text.includes('TP-Link Omada'));
ok('landing linked from portal footer', (await req('/')).text.includes('href="/business"'));
ok('landing not on client sites', (await req('/greenwave/business')).status !== 200);
r = await req('/signup', { method: 'POST', body: { ...SU, slug: 'landwave', business: 'Land Wave', password2: 'x', from: 'landing' } });
ok('landing sign-up error stays on landing page', r.status === 400 && r.text.includes('do not match') && r.text.includes('Turn your WiFi into') && r.text.includes('value="Land Wave"'));
r = await req('/signup', { method: 'POST', body: { ...SU, slug: 'landwave', business: 'Land Wave', from: 'landing' } });
ok('landing sign-up works', r.status === 200 && r.text.includes('waiting for approval') && !!pdb().prepare("SELECT 1 FROM clients WHERE slug='landwave'").get());
r = await req('/business/signin?site=GreenWave'); ok('sign-in finds site', r.status === 303 && r.loc === '/greenwave/admin/login');
r = await req('/business/signin?site=nosuchsite'); ok('sign-in unknown site', r.status === 404 && r.text.includes('find a site called'));
// contact page + Control Panel inbox
r = await req('/contact'); ok('contact page 200', r.status === 200 && r.text.includes('Send us a message') && r.text.includes('name="topic"'));
ok('contact call number is 0555589512', r.text.includes('tel:+231555589512') && r.text.includes('>0555589512<') && !r.text.includes('tel:0880220132'));
ok('contact WhatsApp stays separate', r.text.includes('wa.me/231880220132'));
{ const p = (await req('/')).text; ok('portal Call button uses call number', p.includes('href="tel:+231555589512"') && p.includes('wa.me/231880220132')); }
ok('landing links to contact', (await req('/business')).text.includes('href="/contact"'));
r = await req('/contact', { method: 'POST', body: { name: 'Musa', message: 'Hello there' } }); ok('contact needs a way to reply', r.status === 400 && r.text.includes('mobile number or an email'));
r = await req('/contact', { method: 'POST', body: { name: 'Musa', phone: '12', message: 'Hello there' } }); ok('contact bad phone refused', r.status === 400 && r.text.includes('check the mobile number') && r.text.includes('value="Musa"'));
r = await req('/contact', { method: 'POST', body: { name: 'Bot', phone: '0886123456', message: 'spam spam', website: 'x' } }); ok('contact honeypot dropped', r.status === 303 && !pdb().prepare("SELECT 1 FROM contact_messages WHERE name='Bot'").get());
r = await req('/contact', { method: 'POST', body: { name: 'Musa Kamara', business: 'Sunset Guesthouse', phone: '+231 886 123 456', topic: 'router', message: 'Does it work with Omada?' } });
ok('contact message saved', r.status === 303 && r.loc === '/contact?sent=1#message' && pdb().prepare("SELECT phone FROM contact_messages WHERE name='Musa Kamara'").get()?.phone === '0886123456');
ok('contact thank-you shown', (await req('/contact?sent=1')).text.includes('your message has been sent'));
ok('contact not on client sites', (await req('/greenwave/contact')).status !== 200);
ok('inbox needs owner', (await req('/owner/messages')).status === 303);
ok('business is a reserved address', (await req('/signup', { method: 'POST', body: { ...SU, slug: 'business' } })).text.includes('reserved'));

// ---------- pending site ----------
r = await req('/greenwave'); ok('bare address redirects to slash', r.status === 303 && r.loc === '/greenwave/');
r = await req('/greenwave/'); ok('pending site: customer notice', r.status === 503 && r.text.includes('NOT AVAILABLE'));
r = await req('/greenwave/admin/login'); ok('pending site: admin told it awaits approval', r.status === 503 && r.text.includes('Waiting for approval'));
ok('unknown site 404', (await req('/nobody/')).status === 404);

// ---------- owner login ----------
ok('owner pages need login', (await req('/owner')).loc === '/owner/login');
ok('owner action needs login', (await req('/owner/clients/1/approve', { method: 'POST', body: { plan: 'pro', days: '30' } })).loc === '/owner/login');
r = await req('/owner/login', { method: 'POST', body: { password: 'test' } }); ok('owner login: admin password not accepted when OWNER_PASSWORD set', r.status === 401);
r = await req('/owner/login', { method: 'POST', body: { password: 'ownerpw' } }); ok('owner login needs the username', r.status === 401);
r = await req('/owner/login', { method: 'POST', body: { username: 'someone', password: 'ownerpw' } }); ok('owner login: wrong username refused', r.status === 401 && r.text.includes('Wrong username or password'));
ok('owner login page asks for username', (await req('/owner/login')).text.includes('name="username"'));
const own = jar();
r = await req('/owner/login', { method: 'POST', body: { username: 'boss', password: 'ownerpw' }, j: own }); ok('owner login works', r.status === 303 && own.c.osid);
r = await req('/owner', { j: own }); ok('overview lists pending client', r.status === 200 && r.text.includes('GreenWave WiFi') && r.text.includes('Awaiting approval'));
const cid = pdb().prepare("SELECT id FROM clients WHERE slug='greenwave'").get().id;
{ r = await req('/owner/messages', { j: own }); ok('inbox lists message', r.status === 200 && r.text.includes('Musa Kamara') && r.text.includes('Router setup') && r.text.includes('tel:0886123456'));
  ok('inbox badge shows new count', /Messages<span class="nav-count"[^>]*>1</.test(r.text));
  const mid = pdb().prepare("SELECT id FROM contact_messages WHERE name='Musa Kamara'").get().id;
  await req(`/owner/messages/${mid}/done`, { method: 'POST', j: own }); ok('mark handled', pdb().prepare('SELECT status FROM contact_messages WHERE id=?').get(mid).status === 'done');
  ok('handled filter', (await req('/owner/messages?show=new', { j: own })).text.includes('No new messages'));
  await req(`/owner/messages/${mid}/delete`, { method: 'POST', j: own }); ok('delete message', !pdb().prepare('SELECT 1 FROM contact_messages WHERE id=?').get(mid)); }
ok('terms acceptance recorded', !!pdb().prepare("SELECT 1 FROM clients WHERE slug = 'greenwave' AND terms_at IS NOT NULL AND terms_version = '2026-12-09'").get());
ok('owner sees terms acceptance', (await req(`/owner/clients/${cid}`, { j: own })).text.includes('Agreed to the Terms and Privacy Policy'));
ok('client page 200', (await req(`/owner/clients/${cid}`, { j: own })).status === 200);
ok('owner can preview a pending site', (await req('/greenwave/', { j: own })).status === 200);
r = await req('/owner', { j: own }); ok('overview lists new sign-up with one-tap approve', r.text.includes('New sign-ups') && r.text.includes('GreenWave WiFi') && /action="\/owner\/clients\/\d+\/approve"><input type="hidden" name="plan" value="basic"><input type="hidden" name="days" value="30"><input type="hidden" name="back" value="\/owner">/.test(r.text));
r = await req(`/owner/clients/${cid}/approve`, { method: 'POST', body: { plan: 'basic', days: '30' }, j: own }); ok('approve works', flash(r).includes('is live') && flash(r).includes('Emailing ama@example.com'));
await sleep(400);
{ const m = mailTo('ama@example.com', 'Your WiFi site is live'); ok('client emailed when approved', !!m && m.body.htmlContent.includes('/greenwave/admin') && m.body.textContent.includes('Paid until')); }
r = await req('/owner/plans', { j: own }); ok('email settings show provider + log', r.text.includes('Sending through <b>Brevo</b>') && r.text.includes('owner@bluehub.test') && (r.text.match(/badge active">sent/g) || []).length >= 3);
r = await req('/owner/emails', { method: 'POST', body: { notify_emails: 'not-an-email' }, j: own }); ok('bad alert address refused', flash(r).includes("isn't a valid email"));
r = await req('/owner/emails/test', { method: 'POST', j: own }); ok('test email sent', flash(r).includes('Test email sent') && !!mailTo('owner@bluehub.test', 'Test email'));
await req('/owner/emails', { method: 'POST', body: { notify_emails: 'boss@bluehub.test, fail@bluehub.test', email_client_received: '1', email_client_approved: '1', email_client_rejected: '1' }, j: own });
let before = mails.length;
await req('/signup', { method: 'POST', body: { ...SU, slug: 'quietsite', business: 'Quiet Site', email: '' } }); await sleep(400);
ok('owner alert can be switched off; no client email without address', mails.length === before);
await req('/owner/emails', { method: 'POST', body: { notify_emails: 'boss@bluehub.test, fail@bluehub.test', email_owner_signup: '1', email_client_rejected: '1' }, j: own });
await req('/signup', { method: 'POST', body: { ...SU, slug: 'loudsite', business: 'Loud Site' } }); await sleep(400);
ok('alert goes to every address listed', !!mails.find(m => m.body.subject.includes('Loud Site') && m.body.to.length === 2));
ok('client email can be switched off', !mailTo('ama@example.com', 'received your sign-up, Loud Site'));
r = await req('/owner/plans', { j: own }); ok('failed email shown in log', r.text.includes('badge revoked">failed') && r.text.includes('invalid recipient'));
{ const q = pdb().prepare("SELECT id FROM clients WHERE slug='loudsite'").get().id; before = mails.length;
  await req(`/owner/clients/${q}/reject`, { method: 'POST', j: own }); await sleep(400);
  ok('client emailed when rejected', !!mailTo('ama@example.com', 'About your sign-up: Loud Site')); }

// ---------- live client site ----------
r = await req('/greenwave/'); ok('live site 200 with its name', r.status === 200 && r.text.includes('GreenWave WiFi') && !r.text.includes('Blue Hub'));
ok('links point inside the site', r.text.includes('href="/greenwave/static/style.css') && r.text.includes('action="/greenwave/redeem"') && r.text.includes("'/greenwave/announcements.json'") && r.text.includes("register('/greenwave/sw.js')"));
ok('no links escape to the main site', !/(["'(])\/(admin|static|redeem|status|buy|brand|qr\.svg|manifest\.webmanifest|sw\.js|announcements\.json)\b/.test(r.text), (r.text.match(/(["'(])\/(admin|static|redeem|status|buy|brand|qr\.svg|manifest\.webmanifest|sw\.js|announcements\.json)\b.{0,30}/) || [])[0]);
ok('contact defaults from sign-up phone', r.text.includes('wa.me/231771234567'));
ok('basic plan: no mobile money button', !r.text.includes('v-buy-btn'));
{ const lg = Buffer.from(await (await fetch(B + '/greenwave/brand/logo.png')).arrayBuffer());
  ok('client site starts with the neutral logo, not Blue Hub', lg.equals(fs.readFileSync('public/generic/logo.png')) && !lg.equals(fs.readFileSync('public/logo.png'))); }
ok('Blue Hub keeps its own logo', Buffer.from(await (await fetch(B + '/brand/logo.png')).arrayBuffer()).equals(fs.readFileSync('public/logo.png')));
const man = JSON.parse((await req('/greenwave/manifest.webmanifest')).text); ok('manifest scoped to site', man.start_url === '/greenwave/' && man.scope === '/greenwave/' && man.icons[0].src.startsWith('/greenwave/brand/'));
r = await req('/greenwave/sw.js'); ok('service worker scoped to site', r.text.includes('const BASE = "/greenwave"') && r.text.includes("'/greenwave/loading'"));
r = await req('/greenwave/static/style.css'); ok('site css background inside site', r.text.includes('url("/greenwave/brand/bg.jpg'));
r = await req('/greenwave/qr.svg'); ok('site QR served', r.status === 200 && r.type.includes('svg'));

// ---------- client admin + isolation ----------
const gw = jar();
r = await req('/greenwave/admin/login', { method: 'POST', body: { password: 'test' }, j: gw }); ok("Blue Hub's password does not open a client admin", r.status === 401);
r = await req('/greenwave/admin/login', { method: 'POST', body: { password: 'greenpass1' }, j: gw });
ok('client admin login works', r.status === 303 && r.loc === '/greenwave/admin');
const sc = r.set.find(x => x.startsWith('sid_greenwave=')) || ''; ok('client session cookie is per-site', sc.includes('Path=/greenwave') && !gw.c.sid);
ok('client dashboard 200', (await req('/greenwave/admin', { j: gw })).status === 200);
ok('client session does not open Blue Hub admin', (await req('/admin', { j: gw })).loc === '/admin/login');
const bh = jar(); await req('/admin/login', { method: 'POST', body: { password: 'test' }, j: bh });
ok('Blue Hub session does not open client admin', (await req('/greenwave/admin', { j: bh })).loc === '/greenwave/admin/login');
const forged = { c: { sid_greenwave: bh.c.sid } }; ok('Blue Hub session copied into client cookie is refused', (await req('/greenwave/admin', { j: forged })).loc === '/greenwave/admin/login');
ok('owner session opens client admin directly', (await req('/greenwave/admin', { j: own })).text.includes('as the platform owner'));
ok('owner session opens Blue Hub admin directly', (await req('/admin', { j: own })).status === 200 && (await req('/admin/login', { j: own })).loc === '/admin');
r = await req('/owner/sites', { j: own }); ok('sites page links every part', r.text.includes('href="/greenwave/admin/branding"') && r.text.includes('href="/admin/team/agents"') && r.text.includes('href="/greenwave/admin/account"') && r.text.includes('Reseller portal 🔒'));
ok('sites page needs owner', (await req('/owner/sites')).loc === '/owner/login' && (await req('/owner/activity', { j: gw })).loc === '/owner/login');
ok('normal admin sees no owner banner', !(await req('/greenwave/admin', { j: gw })).text.includes('as the platform owner'));
r = await req('/greenwave/admin/batches', { method: 'POST', body: { plan_id: '1', quantity: '3' }, j: gw });
ok('client generates vouchers', r.status === 303 && r.loc.startsWith('/greenwave/admin/batches/'));
const tdb = new DatabaseSync(path.join(DIR, 'tenants', 'greenwave.db'));
const gcode = tdb.prepare('SELECT code FROM vouchers LIMIT 1').get().code;
const mainDb = new DatabaseSync(DBP);
ok('client vouchers stored in their own database', !mainDb.prepare('SELECT 1 FROM vouchers WHERE code = ?').get(gcode));
ok('client voucher does not work on Blue Hub', (await req('/redeem', { method: 'POST', body: { code: gcode } })).text.includes('Invalid'));
r = await req('/greenwave/redeem', { method: 'POST', body: { code: gcode } }); ok('client voucher works on client site', r.text.includes("YOU'RE ONLINE"));
r = await req('/greenwave/admin/batches/1/print', { j: gw }); ok('tickets print the client address', r.text.includes('/greenwave'));
ok('account page 200', (await req('/greenwave/admin/account', { j: gw })).text.includes('Your plan: Basic'));
r = await req('/greenwave/admin/account/password', { method: 'POST', body: { current: 'wrong', password: 'newpass12', password2: 'newpass12' }, j: gw }); ok('password change needs current password', flash(r).includes('current password is wrong'));
r = await req('/greenwave/admin/vouchers/1/revoke', { method: 'POST', headers: { referer: B + '/greenwave/admin/vouchers?status=unused' }, j: gw });
ok('voucher action returns to the same client page', r.loc === '/greenwave/admin/vouchers?status=unused');

// ---------- plan limits ----------
r = await req('/greenwave/admin/payments', { j: gw }); ok('basic: payments page locked', r.status === 403 && r.text.includes("isn't in your plan"));
r = await req('/greenwave/admin/payments/settings', { method: 'POST', body: { mtn_enabled: '1', mtn_number: '0881' }, j: gw }); ok('basic: payments POST blocked', r.loc === '/greenwave/admin/account');
ok('basic: announce locked', (await req('/greenwave/admin/announcements', { j: gw })).status === 403);
ok('basic: buy page says unavailable', (await req('/greenwave/buy')).text.includes("aren't available"));
r = await req('/greenwave/admin/branding', { method: 'POST', body: { name: 'GreenWave', currency: 'USD', contact_local: '0771234567', contact_intl: '231771234567', primary: '#0b4d2c', accent: '#f5c542' }, j: gw });
ok('basic: colours allowed', (await req('/greenwave/static/style.css')).text.includes('#0b4d2c'));
ok('client colours do not leak to Blue Hub', !(await req('/static/style.css')).text.includes('#0b4d2c') && (await req('/')).text.includes('Blue Hub'));
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const set = {}; for (const n of ['logo.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'qr-logo.png']) set[n] = png;
ok('basic: logo upload blocked', (await req('/greenwave/admin/branding/logo', { method: 'POST', json: { images: set }, j: gw })).status === 403);
ok('branding page shows lock', (await req('/greenwave/admin/branding', { j: gw })).text.includes('isn\'t included in your plan'));
await req(`/owner/clients/${cid}/plan`, { method: 'POST', body: { plan: 'pro' }, j: own });
ok('pro: payments page opens', (await req('/greenwave/admin/payments', { j: gw })).status === 200);
ok('pro: logo upload works', (await req('/greenwave/admin/branding/logo', { method: 'POST', json: { images: set }, j: gw })).status === 200);
ok('pro: new client has no mobile money number preset', tdb.prepare("SELECT value FROM settings WHERE key='mtn_number'").get().value === '' && !(await req('/greenwave/')).text.includes('v-buy-btn'));
await req('/greenwave/admin/payments/settings', { method: 'POST', body: { mtn_enabled: '1', mtn_number: '0881112233', mtn_name: 'GreenWave' }, j: gw });
r = await req('/greenwave/'); ok('pro: buy button after setting number', r.text.includes('v-buy-btn'));
r = await req('/greenwave/buy', { method: 'POST', body: { plan_id: '1', method: 'mtn', payer_phone: '0881234567' }, j: jar() }); ok('client order redirect stays in site', r.status === 303 && r.loc.startsWith('/greenwave/order/'));
await req('/greenwave/admin/announcements', { method: 'POST', body: { message: 'GW maintenance', level: 'flash', minutes: '60' }, j: gw });
ok('client announcement on client site', (await req('/greenwave/announcements.json')).text.includes('GW maintenance'));
ok('client announcement not on Blue Hub', !(await req('/announcements.json')).text.includes('GW maintenance'));
await req(`/owner/clients/${cid}/plan`, { method: 'POST', body: { plan: 'basic' }, j: own });
ok('downgrade: uploaded logo + announcements switched off', (await req('/greenwave/brand/logo.png')).text.length > 500 && (await req('/greenwave/announcements.json')).text === '[]');

// ---------- billing & status ----------
r = await req(`/owner/clients/${cid}/payment`, { method: 'POST', body: { amount: '1500', days: '30', note: 'MoMo 123' }, j: own }); ok('record payment', flash(r).includes('Payment saved'));
const exp = pdb().prepare('SELECT expires_at FROM clients WHERE id = ?').get(cid).expires_at;
ok('payment extends paid-until by 30 days', Math.round((Date.parse(exp) - Date.now()) / 86400e3) === 60);
ok('income shows on overview', (await req('/owner', { j: own })).text.includes('LRD 1,500'));
r = await req('/owner/billing', { j: own }); ok('billing page lists payment', r.text.includes('GreenWave WiFi') && r.text.includes('MoMo 123'));
r = await req('/owner/activity', { j: own }); ok('activity across sites', r.text.includes('GreenWave WiFi') && r.text.includes('Generated vouchers'));
ok('activity filter by site', !(await req('/owner/activity?site=_main', { j: own })).text.includes('>GreenWave WiFi</a>'));
await req(`/owner/clients/${cid}/expiry`, { method: 'POST', body: { date: '2020-01-01' }, j: own });
ok('expired site shows notice', (await req('/greenwave/')).status === 503);
ok('expired: admin told to renew', (await req('/greenwave/admin/login')).text.includes('Subscription ended'));
ok('expired: router API refused', (await req('/greenwave/api/vouchers/X', { headers: { 'x-api-key': 'x' } })).status === 403);
// ---- expired client renews by MoMo ----
{ await req(`/owner/clients/${cid}/expiry`, { method: 'POST', body: { date: new Date(Date.now() - 2 * 86400e3).toISOString().slice(0, 10) }, j: own });
  r = await req('/greenwave/admin'); ok('expired: admin notice offers sign-in to renew', r.status === 503 && r.text.includes('Sign in to renew'));
  const ex = jar(); r = await req('/greenwave/admin/login', { method: 'POST', body: { password: 'greenpass1' }, j: ex }); ok('expired client can still sign in', r.status === 303);
  r = await req('/greenwave/admin', { j: ex }); ok('expired admin sent to Account', r.status === 303 && r.loc === '/greenwave/admin/account');
  ok('expired admin: other pages blocked', (await req('/greenwave/admin/vouchers', { j: ex })).loc === '/greenwave/admin/account');
  r = await req('/greenwave/admin/account', { j: ex }); ok('account shows renew form', r.status === 200 && r.text.includes('Renew your plan') && r.text.includes('0555589512') && r.text.includes('Blue Hub'));
  ok('expired banner shown', r.text.includes('Your plan ended on'));
  r = await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '3', txn: '', payer_phone: '0881234567' }, j: ex }); ok('renew needs transaction ID', flash(r).includes('transaction ID'));
  r = await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '3', txn: 'mp 8457 2910', payer_phone: '+231 88 123 4567' }, j: ex });
  const rn = pdb().prepare("SELECT * FROM renewals WHERE txn = 'MP84572910'").get();
  ok('renewal request saved', flash(r).includes('Payment details sent') && rn && rn.months === 3 && rn.days === 90 && rn.amount === 9000 && rn.payer_phone === '0881234567' && rn.status === 'pending');
  ok('second request refused while waiting', flash(await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'basic', months: '1', txn: 'ABC12345', payer_phone: '0881234567' }, j: ex })).includes('already have a payment'));
  ok('account shows waiting', (await req('/greenwave/admin/account', { j: ex })).text.includes('Waiting for confirmation'));
  r = await req('/owner', { j: own }); ok('owner sees payment to confirm', r.text.includes('Payments to confirm') && r.text.includes('MP84572910') && r.text.includes('change from'));
  ok('billing badge counts it', /Billing<span class="nav-count"[^>]*>1</.test(r.text));
  ok('due list offers WhatsApp reminder', r.text.includes('Due for renewal') && r.text.includes('wa.me/231771234567') && r.text.includes('admin%2Faccount'));
  r = await req('/owner/billing/sms', { method: 'POST', body: { sms: 'You have received LRD 9,000.00 from 0881234567. Transaction ID: MP84572910. New balance LRD 20,000.00' }, j: own });
  ok('owner: SMS finds the client renewal', r.text.includes('Found the payment') && r.text.includes(`/owner/renewals/${rn.id}/approve`) && r.text.includes('LRD 9000 · reference MP84572910'));
  r = await req('/owner/billing/sms', { method: 'POST', body: { sms: 'You have received USD 9,000.00 from 0881234567. Transaction ID: MP84572910.' }, j: own });
  ok('owner: SMS currency mismatch warned', r.text.includes('amount in the message is different'));
  r = await req(`/owner/renewals/${rn.id}/reject`, { method: 'POST', body: { note: 'Not received', back: '/owner/billing' }, j: own }); ok('reject works', r.loc === '/owner/billing' && pdb().prepare('SELECT status FROM renewals WHERE id=?').get(rn.id).status === 'rejected');
  ok('client sees rejection reason', (await req('/greenwave/admin/account', { j: ex })).text.includes('Not received'));
  await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '3', txn: 'MP84572910', payer_phone: '0881234567' }, j: ex });
  const rn2 = pdb().prepare("SELECT * FROM renewals WHERE txn = 'MP84572910' AND status = 'pending'").get(); ok('rejected transaction ID can be sent again', !!rn2);
  await req('/greenwave/admin/account/renew/cancel', { method: 'POST', j: ex }); ok('cancel removes request', !pdb().prepare("SELECT 1 FROM renewals WHERE status = 'pending'").get());
  await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '3', txn: 'MP84572910', payer_phone: '0881234567' }, j: ex });
  const rn3 = pdb().prepare("SELECT * FROM renewals WHERE status = 'pending'").get();
  r = await req(`/owner/renewals/${rn3.id}/approve`, { method: 'POST', j: own });
  const cl = pdb().prepare('SELECT * FROM clients WHERE id = ?').get(cid);
  ok('confirm renews site and changes plan', flash(r).includes('renewed for 3 months') && cl.plan === 'standard' && Math.round((Date.parse(cl.expires_at) - Date.now()) / 86400e3) === 90 && (await req('/greenwave/')).status === 200);
  ok('confirmed payment recorded in billing', !!pdb().prepare("SELECT 1 FROM client_payments WHERE client_id = ? AND amount = 9000 AND note LIKE 'MTN MoMo MP84572910%' AND currency = 'LRD'").get(cid));
  ok('confirm twice refused', flash(await req(`/owner/renewals/${rn3.id}/approve`, { method: 'POST', j: own })).includes('already handled'));
  ok('used transaction ID refused', flash(await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '1', txn: 'MP84572910', payer_phone: '0881234567' }, j: ex })).includes('already been used'));
  // ---- paying in USD, other ways to pay ----
  r = await req('/greenwave/admin/account', { j: ex }); ok('Orange Money on by default with Blue Hub number', r.text.includes('value="orange"') && r.text.includes('0773023479'));
  ok('USD rounding defaults to 50 cents', pdb().prepare("SELECT value FROM psettings WHERE key = 'fx_round'").get() === undefined);
  r = await req('/owner/plans', { j: own }); ok('owner sees ways to pay + USD prices', r.text.includes('Ways clients can pay you') && r.text.includes('name="standard_price_usd"') && r.text.includes('name="bank_details"'));
  const pmBase = { mtn_on: '1', mtn_LRD: '1', mtn_USD: '1', mtn_number: '0555589512', mtn_name: 'Blue Hub' };
  r = await req('/owner/paymethods', { method: 'POST', body: { ...pmBase, bank_on: '1', bank_USD: '1', bank_details: '' }, j: own }); ok('bank needs details', flash(r).includes('details clients need for Bank transfer'));
  r = await req('/owner/paymethods', { method: 'POST', body: { ...pmBase, mtn_number: '123' }, j: own }); ok('wallet needs a real number', flash(r).includes('MTN MoMo number'));
  r = await req('/owner/paymethods', { method: 'POST', body: { orange_on: '1', orange_number: '0771234567' }, j: own }); ok('method needs a currency', flash(r).includes('at least one currency'));
  r = await req('/owner/paymethods', { method: 'POST', body: {}, j: own }); ok('at least one way stays on', flash(r).includes('at least one way'));
  r = await req('/owner/paymethods', { method: 'POST', body: { ...pmBase, bank_on: '1', bank_USD: '1', bank_details: 'Ecobank Liberia\nAccount: Blue Hub\nNo. 0012345678' }, j: own }); ok('ways to pay saved', flash(r).includes('Ways to pay saved'));
  r = await req('/greenwave/admin/account', { j: ex }); ok('client sees LRD/USD choice and bank details', r.text.includes('US dollars (USD)') && r.text.includes('Bank transfer') && r.text.includes('Ecobank Liberia') && r.text.includes('data-USD="16"'));
  ok('client does not see switched-off Orange Money', !r.text.includes('value="orange"'));
  r = await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '1', currency: 'LRD', method: 'bank', txn: 'FT1', payer_phone: 'K Johnson' }, j: ex }); ok('bank refused for LRD (USD only)', flash(r).includes('Choose how you'));
  r = await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '1', currency: 'USD', method: 'orange', txn: 'OM12345', payer_phone: '0771234567' }, j: ex }); ok('switched-off method refused', flash(r).includes('Choose how you'));
  r = await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '1', currency: 'USD', method: 'bank', txn: 'ft 2412 345', payer_phone: 'Kollie Johnson' }, j: ex });
  const ru = pdb().prepare("SELECT * FROM renewals WHERE txn = 'FT2412345'").get();
  ok('USD bank renewal saved', ru && ru.currency === 'USD' && ru.method === 'bank' && ru.amount === 16 && ru.payer_phone === 'Kollie Johnson', JSON.stringify(ru));
  ok('client sees USD waiting', (await req('/greenwave/admin/account', { j: ex })).text.includes('USD 16 by Bank transfer'));
  r = await req('/owner/billing', { j: own }); ok('owner sees USD + method to confirm', r.text.includes('USD 16') && r.text.includes('pm-tag">Bank transfer'));
  await req(`/owner/renewals/${ru.id}/approve`, { method: 'POST', j: own });
  ok('USD payment recorded in USD', !!pdb().prepare("SELECT 1 FROM client_payments WHERE client_id = ? AND currency = 'USD' AND amount = 16 AND note LIKE 'Bank transfer FT2412345%'").get(cid));
  await req(`/owner/clients/${cid}/payment`, { method: 'POST', body: { amount: '8', days: '30', currency: 'USD', note: 'cash' }, j: own });
  ok('manual payment in USD', !!pdb().prepare("SELECT 1 FROM client_payments WHERE amount = 8 AND currency = 'USD'").get());
  r = await req('/owner/billing', { j: own }); ok('income shown per currency', /Income all time<\/span><b>LRD [\d,]+ · USD 24<\/b>/.test(r.text));
  r = await req('/business'); ok('landing has LRD/USD switch with both prices', r.text.includes('class="lp-cur"') && r.text.includes('data-USD="USD 16"') && r.text.includes('data-LRD="LRD 3,000"'));
  r = await req('/business'); ok('landing shows USD prices + ways to pay', r.text.includes('or USD 8 a month') && r.text.includes('or US dollars') && r.text.includes('Bank transfer'.toLowerCase()));
  await req(`/owner/plans`, { method: 'POST', body: Object.fromEntries(['basic', 'standard', 'pro'].flatMap((id, i) => [[`${id}_name`, ['Basic', 'Standard', 'Pro'][i]], [`${id}_price`, String([1500, 3000, 5000][i])], [`${id}_price_usd`, String([8, 0, 27][i])]])), j: own });
  ok('USD price saved', pdb().prepare("SELECT value FROM psettings WHERE key = 'plans'").get().value.includes('"price_usd":0'));
  r = await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '1', currency: 'USD', method: 'mtn', txn: 'MP999999', payer_phone: '0881234567' }, j: ex }); ok('no USD price = USD refused', flash(r).includes('no USD price'));
  // ---- USD prices from the Central Bank of Liberia rate ----
  r = await req('/owner/plans', { j: own }); ok('rate card shown, no rate yet', r.text.includes('US dollar prices') && r.text.includes('No rate from the Central Bank of Liberia yet'));
  r = await req('/owner/fx/refresh', { method: 'POST', j: own }); ok('rate fetched from CBL', flash(r).includes('Rate updated: L$162.9912 buying, L$165.1176 selling'), flash(r));
  const m2 = x => Number.isInteger(x) ? String(x) : x.toFixed(2);  // money shows 2 decimals when it has cents
  const mid = (162.9912 + 165.1176) / 2, usdStd = Math.ceil(3000 / (Math.round(mid * 1e4) / 1e4) * 2 - 1e-9) / 2;  // default: up to the next 50 cents
  r = await req('/owner/plans', { j: own }); ok('plans show USD from CBL rate', r.text.includes(`USD ${usdStd}`) && r.text.includes('L$164.05') && !r.text.includes('name="standard_price_usd"'), String(usdStd));
  r = await req('/business'); ok('landing shows CBL rate note + computed USD', r.text.includes('Central Bank of Liberia rate: L$164.05 = US$1') && r.text.includes(`data-USD="USD ${m2(usdStd)}"`));
  r = await req('/greenwave/admin/account/renew', { method: 'POST', body: { plan: 'standard', months: '1', currency: 'USD', method: 'mtn', txn: 'MPFX0001', payer_phone: '0881234567' }, j: ex });
  const rf = pdb().prepare("SELECT * FROM renewals WHERE txn = 'MPFX0001'").get(); ok('USD renewal uses CBL price (even with own USD price 0)', rf && rf.amount === usdStd, JSON.stringify(rf));
  r = await req('/greenwave/admin/account', { j: ex }); ok('client sees the waiting USD amount', r.text.includes(`USD ${usdStd}`));
  await req('/greenwave/admin/account/renew/cancel', { method: 'POST', j: ex });
  r = await req('/greenwave/admin/account', { j: ex }); ok('renew form shows rate note', r.text.includes('fx-note') && r.text.includes('L$164.05 = US$1'));
  await req('/owner/fx', { method: 'POST', body: { fx_mode: 'cbl', fx_which: 'buy', fx_round: 'whole' }, j: own });
  r = await req('/business'); ok('buying rate + round up to dollar', r.text.includes(`data-USD="USD ${Math.ceil(3000 / 162.9912)}"`) && r.text.includes(`data-USD="USD ${Math.ceil(1500 / 162.9912)}"`));
  await req('/owner/fx', { method: 'POST', body: { fx_mode: 'cbl', fx_which: 'sell', fx_round: 'half' }, j: own });
  r = await req('/business'); ok('selling rate + round up to 50c', r.text.includes(`data-USD="USD ${m2(Math.ceil(5000 / 165.1176 * 2) / 2)}"`));
  cblPage = ''; r = await req('/owner/fx/refresh', { method: 'POST', j: own }); ok('CBL down: error shown, last rate kept', flash(r).includes("Couldn't get the rate") && (await req('/business')).text.includes('L$165.12 = US$1'));
  cblPage = '<p>Page moved</p>'; r = await req('/owner/fx/refresh', { method: 'POST', j: own }); ok('CBL page changed: rejected, last rate kept', flash(r).includes('Could not find the rate') && (await req('/owner/plans', { j: own })).text.includes('Last check failed'));
  await req('/owner/fx', { method: 'POST', body: { fx_mode: 'own' }, j: own });
  r = await req('/owner/plans', { j: own }); ok('own mode brings back typed USD prices', r.text.includes('name="standard_price_usd"') && r.text.includes('value="0"') && !(await req('/business')).text.includes('Central Bank of Liberia rate'));
  await req('/owner/fx', { method: 'POST', body: { fx_mode: 'cbl', fx_which: 'mid', fx_round: 'cent' }, j: own });
  // ---- Visa / Mastercard link + PayPal checkout ----
  r = await req('/owner/paymethods', { method: 'POST', body: { ...pmBase, card_on: '1', card_USD: '1' }, j: own }); ok('card needs a payment link', flash(r).includes('secure payment link'));
  r = await req('/owner/paymethods', { method: 'POST', body: { ...pmBase, card_on: '1', card_USD: '1', card_link: 'http://pay.example.com/x' }, j: own }); ok('card link must be https', flash(r).includes('https://'));
  r = await req('/owner/paymethods', { method: 'POST', body: { ...pmBase, card_on: '1', card_USD: '1', card_link: 'https://pay.gti.example/bluehub', paypal_on: '1', paypal_USD: '1' }, j: own }); ok('card + PayPal saved', flash(r).includes('Ways to pay saved'), flash(r));
  r = await req('/owner/plans', { j: own }); ok('owner sees PayPal checkout set up (test mode)', r.text.includes('PayPal checkout is set up') && r.text.includes('test mode'));
  r = await req('/greenwave/admin/account', { j: ex }); ok('client sees card page link + PayPal button', r.text.includes('href="https://pay.gti.example/bluehub"') && r.text.includes('Open card payment page') && r.text.includes('formaction="/greenwave/admin/account/renew/paypal"'));
  r = await req('/greenwave/admin/account/renew/paypal', { method: 'POST', body: { plan: 'standard', months: '3', currency: 'USD', method: 'paypal' }, j: ex });
  ok('PayPal: sent to PayPal approve page', r.status === 303 && r.loc === 'https://www.sandbox.paypal.com/checkoutnow?token=ORDER7', r.loc);
  { const cr = ppCalls.find(c => c.url.endsWith('/v2/checkout/orders')); const body = JSON.parse(cr.body);
    ok('PayPal order: USD amount for 3 months + return URL on client site', cr.auth === 'Bearer TOK' && body.purchase_units[0].amount.currency_code === 'USD' && Number(ppAmount) > 0 && body.payment_source.paypal.experience_context.return_url.endsWith('/greenwave/admin/account/renew/paypal/return'), cr.body); }
  const exp0 = pdb().prepare("SELECT expires_at FROM clients WHERE slug = 'greenwave'").get().expires_at;
  ppCaptureStatus = 'DECLINED'; r = await req('/greenwave/admin/account/renew/paypal/return?token=ORDER7', { j: ex }); ok('PayPal: declined capture not renewed', flash(r).includes('not completed'));
  ppCaptureStatus = 'COMPLETED'; r = await req('/greenwave/admin/account/renew/paypal/return?token=ORDER7', { j: ex }); ok('PayPal: paid + renewed automatically', flash(r).includes('site is renewed'), flash(r));
  { const rw = pdb().prepare("SELECT * FROM renewals WHERE txn = 'CAP55'").get(); const exp1 = pdb().prepare("SELECT expires_at FROM clients WHERE slug = 'greenwave'").get().expires_at;
    ok('PayPal renewal approved with capture ID, 3 months, site extended', rw && rw.status === 'approved' && rw.method === 'paypal' && rw.months === 3 && rw.currency === 'USD' && new Date(exp1) > new Date(exp0), JSON.stringify(rw)); }
  r = await req('/greenwave/admin/account/renew/paypal/return?token=ORDER7', { j: ex }); ok('PayPal: returning again does not double-renew', pdb().prepare("SELECT COUNT(*) AS n FROM renewals WHERE txn = 'CAP55'").get().n === 1);
  r = await req('/greenwave/admin/account/renew/paypal/return?token=OTHER99', { j: ex }); ok('PayPal: unknown order refused', flash(r).includes('could not find'));
  r = await req('/greenwave/admin/account/renew/paypal/cancel', { j: ex }); ok('PayPal: cancel shows message', flash(r).includes('Nothing was charged'));
  r = await req('/owner/paymethods', { method: 'POST', body: pmBase, j: own }); ok('card + PayPal switched off again', flash(r).includes('Ways to pay saved'));
  // ---- several locations: plan limits + sales by location ----
  r = await req('/owner/plans', { j: own }); ok('owner sets locations per plan (1 / 3 / unlimited)', r.text.includes('name="basic_locations"') && /name="basic_locations"[^>]*value="1"/.test(r.text) && /name="standard_locations"[^>]*value="3"/.test(r.text) && /name="pro_locations"[^>]*value="0"/.test(r.text));
  r = await req('/business'); ok('landing lists locations per plan', r.text.includes('1 location') && r.text.includes('Up to 3 locations') && r.text.includes('Unlimited locations'));
  await req(`/owner/clients/${cid}/plan`, { method: 'POST', body: { plan: 'basic' }, j: own });
  const addR = (name, location) => req('/greenwave/admin/router/new', { method: 'POST', body: { name, location, type: 'mikrotik' }, j: ex });
  r = await addR('Shop router', 'Broad Street'); ok('basic: first location added', r.status === 303, String(r.status));
  r = await addR('Back room', ' broad street '); ok('basic: same location (any case) again is fine, saved with the first spelling', r.status === 303 && new DatabaseSync(path.join(DIR, 'tenants', 'greenwave.db')).prepare("SELECT location FROM routers WHERE name = 'Back room'").get().location === 'Broad Street');
  r = await addR('Hotel AP', 'Sinkor Hotel'); ok('basic: second location refused with upgrade hint', r.status === 400 && r.text.includes('Your plan allows 1 location') && r.text.includes('upgrade'));
  r = await addR('No place', ''); ok('router without a location is always fine', r.status === 303);
  r = await req('/greenwave/admin/router/new', { j: ex }); ok('add form suggests existing locations + shows limit', r.text.includes('<option value="Broad Street">') && r.text.includes('1 location, 1 in use'), r.status + ' ' + r.loc + ' ' + (r.text.match(/bh-locs[\s\S]{0,300}/) || [''])[0]);
  await req(`/owner/clients/${cid}/plan`, { method: 'POST', body: { plan: 'standard' }, j: own });
  r = await addR('Hotel AP', 'Sinkor Hotel'); ok('standard: 2nd location ok', r.status === 303);
  r = await addR('Cafe AP', 'Paynesville Cafe'); ok('standard: 3rd location ok', r.status === 303);
  r = await addR('Airport AP', 'Airport'); ok('standard: 4th location refused', r.status === 400 && r.text.includes('Your plan allows 3 locations'));
  { const tdb = new DatabaseSync(path.join(DIR, 'tenants', 'greenwave.db')); const rid = n => tdb.prepare('SELECT id FROM routers WHERE name = ?').get(n).id;
    const hotel = rid('Hotel AP');
    r = await req(`/greenwave/admin/router/${rid('Back room')}`, { method: 'POST', body: { name: 'Back room', location: 'Airport' }, j: ex }); ok('moving a router to a 4th location refused', flash(r).includes('Your plan allows 3 locations'));
    r = await req('/greenwave/admin/router', { j: ex }); ok('routers page lists locations', r.text.includes('📍 Broad Street · 2 routers') && r.text.includes('📍 Sinkor Hotel · 1 router') && r.text.includes('Sales by location'), (r.text.match(/rc-locs[\s\S]{0,300}/) || [r.status + ' ' + r.loc])[0]);
    await req('/greenwave/admin/batches', { method: 'POST', body: { plan_id: '1', quantity: '3' }, j: ex });
    const now = new Date().toISOString(), free = tdb.prepare('SELECT id FROM vouchers WHERE first_used_at IS NULL AND revoked = 0 ORDER BY id LIMIT 3').all().map(x => x.id);
    const use = (id, router) => tdb.prepare('UPDATE vouchers SET sold = 1, sold_at = ?, first_used_at = ?, expires_at = ?, router_id = ? WHERE id = ?').run(now, now, now, router, id);
    use(free[0], rid('Shop router')); use(free[1], rid('Back room')); use(free[2], hotel);
    r = await req('/greenwave/admin/reports', { j: ex });
    ok('report: sales by location + location picker', r.text.includes('Sales by location') && r.text.includes('📍 Broad Street') && r.text.includes('📍 Sinkor Hotel') && r.text.includes('📍 Paynesville Cafe') && r.text.includes('All locations'));
    r = await req('/greenwave/admin/reports?p=30d&loc=sinkor%20hotel', { j: ex });
    ok('report filtered to one location', r.text.includes('Sales reports · Sinkor Hotel') && r.text.includes('1 voucher sold') && !r.text.includes('<h2>Sales by location</h2>'), (r.text.match(/\d+ vouchers? sold/) || [])[0]);
    r = await req('/greenwave/admin/reports.xlsx?p=30d&loc=Sinkor%20Hotel', { j: ex }); ok('Excel per location named after it', /greenwave-sales-sinkor-hotel-30d-/.test(r.h.get('content-disposition') || ''), r.h.get('content-disposition'));
    r = await req('/greenwave/admin/reports.xlsx?p=30d', { j: ex }); ok('Excel for all locations', r.status === 200 && /greenwave-sales-30d-/.test(r.h.get('content-disposition') || ''));
    for (const id of free) tdb.prepare('UPDATE vouchers SET sold = 0, sold_at = NULL, first_used_at = NULL, expires_at = NULL, router_id = NULL WHERE id = ?').run(id); }   // leave the totals checked later as they were
  await req(`/owner/plans`, { method: 'POST', body: Object.fromEntries(['basic', 'standard', 'pro'].flatMap((id, i) => [[`${id}_name`, ['Basic', 'Standard', 'Pro'][i]], [`${id}_price`, String([1500, 3000, 5000][i])], [`${id}_locations`, ['2', '3', ''][i]]])), j: own });
  ok('owner changes location limits (blank = no limit)', JSON.parse(pdb().prepare("SELECT value FROM psettings WHERE key = 'plans'").get().value).map(p => p.locations).join() === '2,3,0');
  ok('no banner when far from expiry', !(await req('/greenwave/admin', { j: ex })).text.includes('renew-banner'));
  await req(`/owner/clients/${cid}/expiry`, { method: 'POST', body: { date: new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10) }, j: own });
  r = await req('/greenwave/admin', { j: ex }); ok('banner 7 days before end', r.text.includes('renew-banner') && r.text.includes('days left') && r.text.includes('/greenwave/admin/account#renew'));
  await req(`/owner/clients/${cid}/plan`, { method: 'POST', body: { plan: 'basic' }, j: own });
  await req(`/owner/clients/${cid}/expiry`, { method: 'POST', body: { date: '2020-01-01' }, j: own }); }
await req(`/owner/clients/${cid}/payment`, { method: 'POST', body: { amount: '1500', days: '30' }, j: own });
ok('payment brings expired site back', (await req('/greenwave/')).status === 200);
await req(`/owner/clients/${cid}/suspend`, { method: 'POST', j: own });
ok('suspended site offline', (await req('/greenwave/')).status === 503 && (await req('/greenwave/admin', { j: gw })).text.includes('suspended'));
await req(`/owner/clients/${cid}/activate`, { method: 'POST', j: own });
ok('reactivated site back', (await req('/greenwave/')).status === 200);
const key = pdb().prepare('SELECT api_key FROM clients WHERE id = ?').get(cid).api_key;
ok('client router API uses its own key', (await req(`/greenwave/api/vouchers/${gcode}`, { headers: { 'x-api-key': key } })).status === 200 && (await req(`/greenwave/api/vouchers/${gcode}`, { headers: { 'x-api-key': 'k123' } })).status === 401);

// ---------- owner tools ----------
const as = jar(); as.c.osid = own.c.osid;
r = await req(`/owner/clients/${cid}/loginas`, { method: 'POST', j: as }); ok('log in as client', r.loc === '/greenwave/admin' && r.set.some(x => x.startsWith('sid_greenwave=') && x.includes('Path=/greenwave')));
ok('log-in-as session works', (await req('/greenwave/admin', { j: as })).status === 200);
r = await req('/owner', { j: own }); ok('overview shows client sales', r.text.includes('USD 100'));
await req(`/owner/clients/${cid}/password`, { method: 'POST', body: { password: 'resetpass9' }, j: own });
ok('owner password reset works', (await req('/greenwave/admin/login', { method: 'POST', body: { password: 'resetpass9' } })).status === 303);
r = await req('/owner/plans', { method: 'POST', body: { basic_name: 'Starter', basic_price: '1000', basic_custom_colours: '1', standard_price: '3000', pro_price: '5000' }, j: own });
ok('plans saved', flash(r).includes('Plans saved') && (await req('/signup')).text.includes('Starter'));
r = await req('/owner/settings', { method: 'POST', body: { currency: 'USD', trial_days: '7', contact_local: '0880220132', contact_intl: '231880220132' }, j: own }); ok('settings saved', (await req('/signup')).text.includes('First 7 days free'));
// ---- forgot password ----
{ ok('client login has Forgot password', (await req('/greenwave/admin/login')).text.includes('href="/greenwave/admin/forgot"'));
  ok('main site login has no Forgot link', !(await req('/admin/login')).text.includes('/admin/forgot'));
  r = await req('/greenwave/admin/forgot', { method: 'POST', body: { phone: '0779999999' } });
  ok('wrong phone: same answer, no request', r.text.includes('we got your request') && !pdb().prepare('SELECT 1 FROM pw_requests').get());
  r = await req('/greenwave/admin/forgot', { method: 'POST', body: { phone: '+231 77 123 4567' } });
  await req('/greenwave/admin/forgot', { method: 'POST', body: { phone: '0771234567' } });
  ok('right phone: one request saved', pdb().prepare("SELECT COUNT(*) n FROM pw_requests WHERE status = 'new'").get().n === 1);
  r = await req('/owner', { j: own }); ok('owner sees password help', r.text.includes('Password help') && r.text.includes('GreenWave WiFi'));
  const rq = pdb().prepare("SELECT id FROM pw_requests WHERE status = 'new'").get().id;
  r = await req(`/owner/resets/${rq}/reset`, { method: 'POST', j: own });
  const temp = (r.text.match(/class="reset-pw"><code>([a-z0-9]{10})</) || [])[1];
  ok('reset shows new password once + WhatsApp', !!temp && r.text.includes('wa.me/231771234567') && r.h.get('cache-control') === 'no-store');
  ok('new password works, old does not', (await req('/greenwave/admin/login', { method: 'POST', body: { password: temp }, j: jar() })).status === 303 && (await req('/greenwave/admin/login', { method: 'POST', body: { password: 'greenpass1' }, j: jar() })).status === 401);
  ok('reset twice refused', flash(await req(`/owner/resets/${rq}/reset`, { method: 'POST', j: own })).includes('already handled'));
  await req('/greenwave/admin/forgot', { method: 'POST', body: { phone: '0771234567' } });
  const rq2 = pdb().prepare("SELECT id FROM pw_requests WHERE status = 'new'").get().id;
  r = await req(`/owner/resets/${rq2}/dismiss`, { method: 'POST', j: own }); ok('dismiss works', flash(r).includes('dismissed') && !(await req('/owner', { j: own })).text.includes('Password help'));
  ok('forgot is rate limited', await (async () => { let last; for (let i = 0; i < 6; i++) last = await req('/greenwave/admin/forgot', { method: 'POST', body: { phone: '0770000000' } }); return last.status === 429; })());
  await req(`/owner/clients/${cid}/password`, { method: 'POST', body: { password: 'greenpass1' }, j: own }); }
ok('backup reminder shown before any backup', (await req('/owner', { j: own })).text.includes('No backup today'));
// ---- backup & restore ----
{ ok('backup needs owner', (await req('/owner/backup/download')).status === 303);
  ok('backup page', (await req('/owner/backup', { j: own })).text.includes('Download backup'));
  const br = await fetch(B + '/owner/backup/download', { headers: { cookie: Object.entries(own.c).map(([k, v]) => k + '=' + v).join('; ') } });
  const bk = Buffer.from(await br.arrayBuffer());
  ok('reminder gone after download', !(await req('/owner', { j: own })).text.includes('No backup today'));
  ok('backup downloads as gzip', br.status === 200 && bk[0] === 0x1f && bk[1] === 0x8b && /bluehub-backup-.*\.json\.gz/.test(br.headers.get('content-disposition')));
  const before = pdb().prepare('SELECT COUNT(*) n FROM clients').get().n;
  const gwVouchers = new DatabaseSync(path.join(DIR, 'tenants', 'greenwave.db')).prepare('SELECT COUNT(*) n FROM vouchers').get().n;
  // change things after the backup
  await req(`/owner/clients/${cid}/notes`, { method: 'POST', body: { notes: 'AFTER BACKUP' }, j: own });
  await req('/contact', { method: 'POST', body: { name: 'After Backup', phone: '0886000000', message: 'made after the backup' } });
  const post = (body, ct = 'application/octet-stream') => fetch(B + '/owner/backup/restore', { method: 'POST', body, headers: { 'content-type': ct, cookie: Object.entries(own.c).map(([k, v]) => k + '=' + v).join('; ') } }).then(r => r.json().then(j => ({ status: r.status, j })));
  let rr = await post(Buffer.from('not a backup')); ok('restore refuses other files', rr.status === 400 && rr.j.error.includes('not a Blue Hub backup'));
  ok('restore needs owner', (await fetch(B + '/owner/backup/restore', { method: 'POST', body: bk, redirect: 'manual' })).status === 303);
  rr = await post(bk); ok('restore works', rr.status === 200 && rr.j.ok && rr.j.msg.includes('Restored'), JSON.stringify(rr.j));
  ok('restore brings back old state', pdb().prepare('SELECT COUNT(*) n FROM clients').get().n === before && pdb().prepare('SELECT notes FROM clients WHERE id=?').get(cid).notes !== 'AFTER BACKUP'
    && !pdb().prepare("SELECT 1 FROM contact_messages WHERE name='After Backup'").get());
  ok('client site data restored', new DatabaseSync(path.join(DIR, 'tenants', 'greenwave.db')).prepare('SELECT COUNT(*) n FROM vouchers').get().n === gwVouchers && (await req('/greenwave/')).status === 200);
  ok('still signed in after restore', (await req('/owner', { j: own })).status === 200);
  ok('Blue Hub admin works after restore', (await req('/admin', { j: bh })).status === 200); }
// ---- public demo instead of a free trial ----
{ const ddb = () => new DatabaseSync(path.join(DIR, 'tenants', 'demo.db'));
  r = await req('/demo/'); ok('demo customer page', r.status === 200 && r.text.includes('Seaside Café WiFi') && r.text.includes('demo-bar') && r.text.includes('href="/demo/admin/try"'));
  ok('demo admin login needs no password', (await req('/demo/admin/login')).text.includes('Open the demo admin area'));
  const dj = jar(); r = await req('/demo/admin/try', { j: dj }); ok('demo one-click sign-in', r.status === 303 && r.loc === '/demo/admin');
  r = await req('/demo/admin', { j: dj }); ok('demo dashboard has sample data', r.status === 200 && r.text.includes('demo-bar') && ddb().prepare("SELECT COUNT(*) n FROM vouchers WHERE sold = 1 AND sold_at >= date('now')").get().n > 0);
  ok('demo has MoMo orders to check', ddb().prepare("SELECT COUNT(*) n FROM orders WHERE status = 'submitted'").get().n === 2 && (await req('/demo/admin/payments', { j: dj })).status === 200);
  for (const pg of ['/demo/admin/vouchers', '/demo/admin/team', '/demo/admin/router', '/demo/admin/branding', '/demo/admin/account']) ok('demo page opens ' + pg, (await req(pg, { j: dj })).status === 200);
  const plansBefore = ddb().prepare('SELECT COUNT(*) n FROM plans').get().n;
  r = await req('/demo/admin/plans', { method: 'POST', body: { name: 'Hack', hours: '1', price: '1' }, j: dj, headers: { referer: B + '/demo/admin/plans' } });
  ok('demo changes refused', r.loc === '/demo/admin/plans' && flash(r).includes('This is a demo') && ddb().prepare('SELECT COUNT(*) n FROM plans').get().n === plansBefore);
  ok('demo password change refused', flash(await req('/demo/admin/account/password', { method: 'POST', body: { current: 'x', password: 'newpass123', password2: 'newpass123' }, j: dj })).includes('This is a demo'));
  r = await req('/demo/redeem', { method: 'POST', body: { code: 'ABCD-EFGH' } }); ok('demo voucher entry explained', r.status === 200 && r.text.includes('This is a demo'));
  ok('demo API refused', (await req('/demo/api/vouchers/X', { method: 'POST', headers: { 'x-api-key': 'x' } })).status === 403);
  ok('demo not in owner client list', !(await req('/owner', { j: own })).text.includes('Seaside Café'));
  ok('demo address cannot be taken', (await req('/signup', { method: 'POST', body: { ...SU, slug: 'demo' } })).status === 400);
  r = await req('/business'); ok('landing offers demo', r.text.includes('href="/demo/admin/try"') && r.text.includes('Try the demo') && !/free trial/i.test(r.text));
  ok('trial is off by default', pdb().prepare("SELECT value FROM psettings WHERE key = 'trial_days'").get()?.value !== '14'); }
r = await req(`/owner/clients/${cid}/delete`, { method: 'POST', body: { confirm: 'wrong' }, j: own }); ok('delete needs typed name', flash(r).includes('to confirm'));
r = await req(`/owner/clients/${cid}/delete`, { method: 'POST', body: { confirm: 'greenwave' }, j: own });
ok('delete works', r.loc === '/owner' && (await req('/greenwave/')).status === 404 && !fs.existsSync(path.join(DIR, 'tenants', 'greenwave.db')));
ok('Blue Hub untouched', (await req('/')).text.includes('Blue Hub') && (await req('/static/style.css')).text.includes('#020560'));

// ---- owner 2-step sign-in ----
{ const ownLogin = async (j, pw = 'ownerpw') => req('/owner/login', { method: 'POST', body: { username: 'Boss', password: pw }, j });
  r = await req('/owner', { j: own }); ok('overview nudges to turn on 2-step', r.text.includes('Protect your Control Panel'));
  r = await req('/owner/security', { j: own }); ok('security page: off', r.text.includes('2-step sign-in is off') && r.h.get('cache-control') === 'no-store');
  ok('security needs owner', (await req('/owner/security')).loc === '/owner/login');
  await req('/owner/security/start', { method: 'POST', j: own });
  r = await req('/owner/security', { j: own });
  const secret = ((r.text.match(/class="sec-key">([A-Z2-7 ]+)</) || [])[1] || '').replace(/ /g, '');
  ok('setup shows QR + key', r.text.includes('<svg') && secret.length === 32);
  r = await req('/owner/security/confirm', { method: 'POST', body: { code: '000000' }, j: own }); ok('wrong setup code refused', flash(r).includes("didn't match"));
  const step0 = TOTP.stepNow();
  r = await req('/owner/security/confirm', { method: 'POST', body: { code: TOTP.codeAt(secret, step0) }, j: own });
  const codes = [...r.text.matchAll(/<li><code>([a-z0-9]{4}-[a-z0-9]{4})<\/code><\/li>/g)].map(m => m[1]);
  ok('turned on: 8 backup codes shown once', r.text.includes('Your backup codes') && codes.length === 8 && r.h.get('cache-control') === 'no-store');
  ok('backup codes stored hashed only', !JSON.stringify(pdb().prepare("SELECT value FROM psettings WHERE key='owner_2fa'").get()).includes(codes[0]) && !pdb().prepare("SELECT value FROM psettings WHERE key='owner_2fa'").get().value.includes(secret));
  ok('nudge gone once on', !(await req('/owner', { j: own })).text.includes('Protect your Control Panel'));
  // sign in again: password, then code
  let j2 = jar(); r = await ownLogin(j2); ok('password ok → asks for code, no session yet', r.loc === '/owner/login/code' && !j2.c.osid);
  ok('code page', (await req('/owner/login/code', { j: j2 })).text.includes('Enter your code'));
  ok('no code page without password step', (await req('/owner/login/code', { j: jar() })).loc === '/owner/login');
  r = await req('/owner/login/code', { method: 'POST', body: { code: '123456' }, j: j2 }); ok('wrong code refused', r.status === 401 && !j2.c.osid);
  r = await req('/owner/login/code', { method: 'POST', body: { code: TOTP.codeAt(secret, step0) }, j: j2 }); ok('same code cannot be used twice', r.status === 401);
  const step1 = step0 + 1; // next 30-second code (accepted: 30 s drift allowed)
  r = await req('/owner/login/code', { method: 'POST', body: { code: TOTP.codeAt(secret, step1), remember: '1' }, j: j2 });
  ok('right code signs in + remembers device', r.loc === '/owner' && !!j2.c.osid && !!j2.c.otd);
  delete j2.c.osid; r = await ownLogin(j2); ok('remembered device skips the code', r.loc === '/owner' && !!j2.c.osid);
  // backup code
  let j3 = jar(); await ownLogin(j3);
  r = await req('/owner/login/code', { method: 'POST', body: { code: codes[0].toUpperCase() }, j: j3 }); ok('backup code signs in → Security page', r.loc === '/owner/security' && !!j3.c.osid);
  ok('security shows backup code was used, 7 left', (await req('/owner/security', { j: j3 })).text.includes('7 backup codes left'));
  let j4 = jar(); await ownLogin(j4); r = await req('/owner/login/code', { method: 'POST', body: { code: codes[0] }, j: j4 }); ok('backup code works only once', r.status === 401);
  ok('wrong password still refused before any code', (await ownLogin(jar(), 'nope')).status === 401);
  // turn off
  r = await req('/owner/security/off', { method: 'POST', body: { code: '111111' }, j: own }); ok('turning off needs a code', flash(r).includes('Enter a code'));
  r = await req('/owner/security/off', { method: 'POST', body: { code: codes[1] }, j: own }); ok('turned off with a backup code', flash(r).includes('is off'));
  delete j2.c.osid; r = await ownLogin(j2); ok('after turning off: password alone signs in', r.loc === '/owner'); }

mock.close();
console.log(`\n${pass} passed, ${fail} failed`); if (fails.length) console.log('FAILED:\n - ' + fails.join('\n - '));
process.exit(fail ? 1 : 0);
