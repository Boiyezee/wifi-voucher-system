// Cashiers, resellers (agents) and the activity log. Usage: node team.mjs <baseUrl> <dbPath>
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
const B = process.argv[2], DBP = process.argv[3], DIR = path.dirname(DBP);
let pass = 0, fail = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; fails.push(name + (extra ? ' — ' + extra : '')); } };
const jar = () => ({ c: {} });
async function req(p, { method = 'GET', body, headers = {}, j } = {}) {
  const h = { ...headers };
  if (j && Object.keys(j.c).length) h.cookie = Object.entries(j.c).map(([k, v]) => `${k}=${v}`).join('; ');
  let b; if (body) { b = new URLSearchParams(body).toString(); h['content-type'] = 'application/x-www-form-urlencoded'; }
  const r = await fetch(B + p, { method, body: b, headers: h, redirect: 'manual' });
  const set = r.headers.getSetCookie();
  if (j) for (const sc of set) { const [kv] = sc.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v) j.c[k] = v; else delete j.c[k]; }
  return { status: r.status, text: await r.text(), loc: r.headers.get('location'), set };
}
const flash = r => decodeURIComponent(r.set.join(';'));
const db = new DatabaseSync(DBP);

// ---------- admin adds a cashier ----------
const adm = jar(); await req('/admin/login', { method: 'POST', body: { password: 'test' }, j: adm });
ok('team page 200', (await req('/admin/team', { j: adm })).text.includes('Add a cashier'));
ok('team page needs login', (await req('/admin/team')).loc === '/admin/login');
let r = await req('/admin/team/users', { method: 'POST', body: { role: 'cashier', name: 'Joe Toe', username: 'Joe', password: 'joepass1' }, j: adm });
ok('add cashier', flash(r).includes('Joe Toe added'));
ok('cashier password hashed', db.prepare("SELECT pw_hash FROM users WHERE username='joe'").get().pw_hash.startsWith('scrypt$'));
r = await req('/admin/team/users', { method: 'POST', body: { role: 'cashier', name: 'Joe 2', username: 'joe', password: 'joepass1' }, j: adm }); ok('duplicate username refused', flash(r).includes('already used'));
r = await req('/admin/team/users', { method: 'POST', body: { role: 'cashier', name: 'X', username: 'a b', password: 'joepass1' }, j: adm }); ok('bad username refused', flash(r).includes('Username'));
r = await req('/admin/team/users', { method: 'POST', body: { role: 'cashier', name: 'X', username: 'xx1', password: '123' }, j: adm }); ok('short password refused', flash(r).includes('at least 6'));

// ---------- cashier sign-in & limits ----------
r = await req('/admin/login', { method: 'POST', body: { username: 'joe', password: 'wrong' } }); ok('cashier wrong password', r.status === 401);
r = await req('/admin/login', { method: 'POST', body: { username: 'joe', password: 'test' } }); ok("admin password doesn't open a cashier", r.status === 401);
const cj = jar(); r = await req('/admin/login', { method: 'POST', body: { username: 'JOE ', password: 'joepass1' }, j: cj }); ok('cashier signs in', r.status === 303 && r.loc === '/admin');
r = await req('/admin', { j: cj });
ok('cashier dashboard hides revenue', r.status === 200 && r.text.includes('Vouchers you made today') && !r.text.includes('Total revenue') && !r.text.includes('Revenue today'));
ok('cashier menu is limited', !r.text.includes('href="/admin/plans"') && !r.text.includes('href="/admin/branding"') && !r.text.includes('href="/admin/team"') && r.text.includes('Joe Toe · Cashier'));
for (const p of ['/admin/plans', '/admin/branding', '/admin/team', '/admin/team/activity', '/admin/announcements', '/admin/export.csv'])
  ok(`cashier blocked from ${p}`, (await req(p, { j: cj })).status === 403);
r = await req('/admin/plans', { method: 'POST', body: { name: 'Free', duration: '9', unit: '60', price: '0' }, j: cj }); ok('cashier cannot add plans', r.loc === '/admin' && !db.prepare("SELECT 1 FROM plans WHERE name='Free'").get());
r = await req('/admin/team/users', { method: 'POST', body: { role: 'cashier', name: 'Evil', username: 'evil', password: 'evilpass' }, j: cj }); ok('cashier cannot add staff', !db.prepare("SELECT 1 FROM users WHERE username='evil'").get());
r = await req('/admin/payments/settings', { method: 'POST', body: { mtn_enabled: '1', mtn_number: '0999' }, j: cj }); ok('cashier cannot change MoMo number', db.prepare("SELECT value FROM settings WHERE key='mtn_number'").get().value !== '0999');
r = await req('/admin/payments', { j: cj }); ok('cashier sees payments, not settings', r.status === 200 && !r.text.includes('Mobile money settings'));
r = await req('/admin/batches', { method: 'POST', body: { plan_id: '1', quantity: '4' }, j: cj }); ok('cashier generates vouchers', r.loc?.startsWith('/admin/batches/'));
const cb = db.prepare("SELECT * FROM batches ORDER BY id DESC LIMIT 1").get(); ok('batch records the cashier', cb.created_by === 'cashier:joe');
ok('cashier cannot open reports', (await req('/admin/reports', { j: cj })).status === 403 && (await req('/admin/reports.xlsx', { j: cj })).status === 403);
r = await req('/admin', { j: cj }); ok('cashier dashboard has quick sell, no setup checklist', r.text.includes('qs-btn') && !r.text.includes('Get your hotspot ready'));
r = await req('/admin/sell', { method: 'POST', body: { plan_id: '1' }, j: cj }); ok('cashier quick sells', /^\/admin\/sell\/\d+$/.test(r.loc || ''));
ok('quick sale records the cashier', db.prepare("SELECT created_by FROM batches ORDER BY id DESC LIMIT 1").get().created_by === 'cashier:joe');
ok('cashier cannot add usual plans', (await req('/admin/plans/usual', { method: 'POST', j: cj })).loc === '/admin' && !db.prepare("SELECT 1 FROM plans WHERE name='1 Month'").get());
ok('cashier cannot hide checklist', (await req('/admin/setup/hide', { method: 'POST', j: cj })).loc === '/admin' && !db.prepare("SELECT 1 FROM settings WHERE key='setup_hidden' AND value='1'").get());
ok('cashier made-today count', (await req('/admin', { j: cj })).text.match(/Vouchers you made today<\/span><b>(\d+)/)?.[1] === '5');
ok('batches page shows who made it', (await req('/admin/batches', { j: adm })).text.includes('Cashier joe'));
const vid = db.prepare('SELECT id FROM vouchers WHERE batch_id = ? LIMIT 1').get(cb.id).id;
r = await req(`/admin/vouchers/${vid}/revoke`, { method: 'POST', j: cj }); ok('cashier cannot disable vouchers', flash(r).includes('Only the admin') && db.prepare('SELECT revoked FROM vouchers WHERE id=?').get(vid).revoked === 0);
r = await req(`/admin/vouchers/${vid}/reset`, { method: 'POST', j: cj }); ok('cashier can reset a device', flash(r).includes('Voucher updated'));
ok('cashier voucher list has no disable buttons', !(await req('/admin/vouchers', { j: cj })).text.includes('/revoke"'));

// ---------- activity log ----------
r = await req('/admin/team/activity', { j: adm });
ok('activity shows cashier actions', r.text.includes('Cashier joe') && r.text.includes('Generated vouchers') && r.text.includes('Reset voucher device') && r.text.includes('Failed sign-in'));
r = await req('/admin/team/activity?actor=admin', { j: adm }); ok('activity filter by person', r.text.includes('Added cashier') && !r.text.includes('Generated vouchers'));

// ---------- switching a cashier off ----------
await req(`/admin/team/users/${db.prepare("SELECT id FROM users WHERE username='joe'").get().id}/deactivate`, { method: 'POST', j: adm });
ok('switched-off cashier is signed out', (await req('/admin', { j: cj })).loc === '/admin/login');
ok('switched-off cashier cannot sign in', (await req('/admin/login', { method: 'POST', body: { username: 'joe', password: 'joepass1' } })).status === 401);

// ---------- resellers ----------
r = await req('/admin/team/users', { method: 'POST', body: { role: 'agent', name: 'Mama Shop', username: 'mama', password: 'mamapass', commission: '10', phone: '0881112222' }, j: adm });
ok('add reseller', flash(r).includes('Mama Shop added'));
const aid = db.prepare("SELECT id FROM users WHERE username='mama'").get().id;
ok('reseller list', (await req('/admin/team/agents', { j: adm })).text.includes('Mama Shop'));
ok('agent page needs login', (await req('/agent')).loc === '/agent/login');
r = await req('/agent/login', { method: 'POST', body: { username: 'joe', password: 'joepass1' } }); ok('cashier cannot use reseller portal', r.status === 401);
const ag = jar(); r = await req('/agent/login', { method: 'POST', body: { username: 'mama', password: 'mamapass' }, j: ag }); ok('reseller signs in', r.loc === '/agent');
r = await req('/agent', { j: ag }); ok('reseller home shows balance + discounted price', r.text.includes('Your balance') && r.text.includes('LRD 0') && r.text.includes('you pay LRD 90'));
ok('reseller session does not open admin', (await req('/admin', { j: ag })).loc === '/admin/login');
r = await req('/agent/buy', { method: 'POST', body: { plan_id: '1', quantity: '5' }, j: ag }); ok('cannot buy without balance', flash(r).includes('Not enough balance'));
r = await req(`/admin/team/agents/${aid}/topup`, { method: 'POST', body: { amount: '1000', note: 'cash' }, j: adm }); ok('top up', flash(r).includes('New balance LRD 1,000'));
r = await req(`/admin/team/agents/${aid}/topup`, { method: 'POST', body: { amount: '-5' }, j: adm }); ok('negative top-up refused', flash(r).includes('Enter the amount'));
const rev0 = Number((await req('/admin', { j: adm })).text.match(/Total revenue<\/span><b>LRD ([\d,]+)/)[1].replace(/,/g, ''));
r = await req('/agent/buy', { method: 'POST', body: { plan_id: '1', quantity: '5' }, j: ag }); ok('reseller buys vouchers', r.loc?.startsWith('/agent/batches/'));
const abatch = Number(r.loc.split('/')[3]);
ok('balance reduced by price minus commission', db.prepare('SELECT balance FROM users WHERE id=?').get(aid).balance === 550);
r = await req(r.loc, { j: ag }); ok('reseller print page', (r.text.match(/class="t-code"/g) || []).length === 5 && r.text.includes('href="/agent"'));
const av = db.prepare('SELECT * FROM vouchers WHERE batch_id = ?').all(abatch);
ok('reseller vouchers sold at their price', av.length === 5 && av.every(v => v.sold === 1 && v.sale_price === 90 && v.agent_id === aid));
const rev1 = Number((await req('/admin', { j: adm })).text.match(/Total revenue<\/span><b>LRD ([\d,]+)/)[1].replace(/,/g, ''));
ok('revenue counts what the reseller paid', rev1 - rev0 === 450, `${rev0} -> ${rev1}`);
ok('reseller voucher connects', (await req('/redeem', { method: 'POST', body: { code: av[0].code } })).text.includes("YOU'RE ONLINE"));
ok('reseller cannot print admin batches', (await req(`/agent/batches/${cb.id}/print`, { j: ag })).loc === '/agent');
r = await req('/agent/buy', { method: 'POST', body: { plan_id: '1', quantity: '7' }, j: ag }); ok('cannot overspend', flash(r).includes('Not enough balance') && db.prepare('SELECT balance FROM users WHERE id=?').get(aid).balance === 550);
r = await req('/agent/buy', { method: 'POST', body: { plan_id: '1', quantity: '0' }, j: ag }); ok('quantity checked', flash(r).includes('between 1 and 200'));
r = await req(`/admin/team/agents/${aid}/adjust`, { method: 'POST', body: { amount: '-600', note: 'oops' }, j: adm }); ok('correction cannot go below zero', flash(r).includes('negative'));
r = await req(`/admin/team/agents/${aid}/adjust`, { method: 'POST', body: { amount: '-50' }, j: adm }); ok('correction needs a reason', flash(r).includes('reason'));
await req(`/admin/team/agents/${aid}/commission`, { method: 'POST', body: { commission: '20' }, j: adm });
ok('commission change applies', (await req('/agent', { j: ag })).text.includes('you pay LRD 80'));
r = await req(`/admin/team/agents/${aid}`, { j: adm }); ok('reseller detail: money + batches', r.text.includes('Top-up') && r.text.includes('Bought vouchers') && r.text.includes(`#${abatch}`) || r.text.includes(`<td>${abatch}</td>`));
ok('activity logs reseller purchase', (await req('/admin/team/activity', { j: adm })).text.includes('Agent mama'));
await req(`/admin/team/users/${aid}/deactivate`, { method: 'POST', j: adm });
ok('switched-off reseller is signed out', (await req('/agent', { j: ag })).loc === '/agent/login');
ok('switched-off reseller told why', (await req('/agent/login', { method: 'POST', body: { username: 'mama', password: 'mamapass' } })).text.includes('switched off'));

// ---------- client sites: plan limits + separation ----------
const own = jar(); await req('/owner/login', { method: 'POST', body: { username: 'boss', password: 'ownerpw' }, j: own });
await req('/signup', { method: 'POST', body: { business: 'Kiosk Net', slug: 'kiosk', contact_name: 'Kim', phone: '0775550000', password: 'kioskpass', password2: 'kioskpass', plan: 'basic', agree: '1' } });
const pdb = new DatabaseSync(path.join(DIR, 'platform.db')); const kid = pdb.prepare("SELECT id FROM clients WHERE slug='kiosk'").get().id;
await req(`/owner/clients/${kid}/approve`, { method: 'POST', body: { plan: 'basic', days: '30' }, j: own });
const kj = jar(); await req('/kiosk/admin/login', { method: 'POST', body: { password: 'kioskpass' }, j: kj });
r = await req('/kiosk/admin/team', { j: kj }); ok('basic: team locked', r.text.includes("isn't in your plan") && !r.text.includes('Add a cashier'));
r = await req('/kiosk/admin/team/users', { method: 'POST', body: { role: 'cashier', name: 'K', username: 'kc', password: 'kcpass1' }, j: kj }); ok('basic: cannot add cashier', flash(r).includes("isn't included"));
ok('basic: reseller portal off', (await req('/kiosk/agent/login')).status === 404);
await req(`/owner/clients/${kid}/plan`, { method: 'POST', body: { plan: 'standard' }, j: own });
r = await req('/kiosk/admin/team/users', { method: 'POST', body: { role: 'cashier', name: 'Kay', username: 'joe', password: 'kaypass1' }, j: kj }); ok('standard: add cashier (same username as Blue Hub is fine)', flash(r).includes('Kay added'));
r = await req('/kiosk/admin/team/users', { method: 'POST', body: { role: 'agent', name: 'A', username: 'kag', password: 'kagpass1', commission: '5' }, j: kj }); ok('standard: resellers locked', flash(r).includes("isn't included"));
const kc = jar(); r = await req('/kiosk/admin/login', { method: 'POST', body: { username: 'joe', password: 'kaypass1' }, j: kc });
ok('client cashier signs in to their site only', r.loc === '/kiosk/admin' && (await req('/kiosk/admin', { j: kc })).text.includes('Kay · Cashier') && (await req('/admin', { j: kc })).loc === '/admin/login');
ok("Blue Hub cashier can't sign in to client site", (await req('/kiosk/admin/login', { method: 'POST', body: { username: 'joe', password: 'joepass1' } })).status === 401);
await req(`/owner/clients/${kid}/plan`, { method: 'POST', body: { plan: 'basic' }, j: own });
ok('downgrade switches cashier logins off', (await req('/kiosk/admin', { j: kc })).loc === '/kiosk/admin/login');
ok('site admin still works after downgrade', (await req('/kiosk/admin', { j: kj })).status === 200);
await req(`/owner/clients/${kid}/loginas`, { method: 'POST', j: own });
ok('owner visit is logged as Platform owner', (await req('/kiosk/admin/team/activity', { j: kj })).status === 200 && new DatabaseSync(path.join(DIR, 'tenants', 'kiosk.db')).prepare("SELECT 1 FROM activity WHERE actor='owner'").get());

ok('email not set up is explained', (await req('/owner/plans', { j: own })).text.includes("Email isn't set up yet"));
console.log(`\n${pass} passed, ${fail} failed`); if (fails.length) console.log('FAILED:\n - ' + fails.join('\n - '));
process.exit(fail ? 1 : 0);
