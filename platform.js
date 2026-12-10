// The control panel's own records: client sites, their plans, payments to you, and panel settings.
// Kept in platform.db next to the main database. Each client's vouchers live in tenants/<slug>.db.
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const { DATA_DIR } = require('./db');
const tenant = require('./tenant');

const pdb = new DatabaseSync(path.join(DATA_DIR, 'platform.db'));
pdb.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  business TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  pw_hash TEXT NOT NULL,
  plan TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | active | suspended | rejected
  expires_at TEXT,                          -- paid until (NULL = not set)
  api_key TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  approved_at TEXT
);
CREATE TABLE IF NOT EXISTS client_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  days INTEGER NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS renewals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  plan TEXT NOT NULL,
  months INTEGER NOT NULL,
  days INTEGER NOT NULL,
  amount REAL NOT NULL,
  txn TEXT NOT NULL,
  payer_phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  note TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS contact_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  name TEXT NOT NULL,
  business TEXT,
  phone TEXT,
  email TEXT,
  topic TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'
);
CREATE TABLE IF NOT EXISTS pw_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'   -- new | done | dismissed
);
CREATE TABLE IF NOT EXISTS psettings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS email_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  ok INTEGER NOT NULL,
  error TEXT
);
`);

// Columns added after launch: which currency and which way a client paid
pdb.exec(`CREATE TABLE IF NOT EXISTS paypal_orders (order_id TEXT PRIMARY KEY, client_id INTEGER NOT NULL, plan TEXT NOT NULL, months INTEGER NOT NULL, days INTEGER NOT NULL,
  amount REAL NOT NULL, status TEXT NOT NULL DEFAULT 'created', capture_id TEXT, created_at TEXT NOT NULL)`);
for (const sql of ["ALTER TABLE clients ADD COLUMN terms_at TEXT", "ALTER TABLE clients ADD COLUMN terms_version TEXT", "ALTER TABLE renewals ADD COLUMN currency TEXT", "ALTER TABLE renewals ADD COLUMN method TEXT", "ALTER TABLE client_payments ADD COLUMN currency TEXT"]) { try { pdb.exec(sql); } catch {} }

const DEFAULT_PLANS = [
  { id: 'basic', name: 'Basic', price: 1500, price_usd: 8, locations: 1, features: { custom_colours: true, custom_logo: false, mobile_money: false, announcements: false, staff: false, agents: false } },
  { id: 'standard', name: 'Standard', price: 3000, price_usd: 16, locations: 3, features: { custom_colours: true, custom_logo: true, mobile_money: true, announcements: false, staff: true, agents: false } },
  { id: 'pro', name: 'Pro', price: 5000, price_usd: 27, locations: 0, features: { custom_colours: true, custom_logo: true, mobile_money: true, announcements: true, staff: true, agents: true } },
];
const DEFAULT_SETTINGS = {
  currency: 'LRD',
  contact_local: process.env.CONTACT_PHONE || '0555589512',
  contact_intl: process.env.CONTACT_PHONE_INTL || '231880220132',
  trial_days: '0',
  // where clients send their monthly payment
  momo_number: process.env.BILLING_MOMO_NUMBER || '0555589512',
  momo_name: process.env.BILLING_MOMO_NAME || 'Blue Hub',
  orange_number: process.env.BILLING_ORANGE_NUMBER || '0773023479',
  orange_name: process.env.BILLING_ORANGE_NAME || 'Blue Hub',
  // USD prices: 'cbl' = worked out from the Central Bank of Liberia rate, 'own' = typed in by you
  fx_mode: 'cbl', fx_which: 'mid', fx_round: 'half',   // USD prices round up to the next 50 cents
  // email notifications
  notify_emails: process.env.OWNER_EMAIL || '',
  email_owner_signup: '1',
  email_client_received: '1',
  email_client_approved: '1',
  email_client_rejected: '1',
};

const nowIso = () => new Date().toISOString();
const getS = k => pdb.prepare('SELECT value FROM psettings WHERE key = ?').get(k)?.value;
const setS = (k, v) => pdb.prepare('INSERT INTO psettings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));

const { hashPassword, checkPassword } = require('./auth');

// ---------- settings & plans ----------
// The free trial was replaced by the public demo (run once, so you can still set free days later)
try { if (!pdb.prepare("SELECT 1 FROM psettings WHERE key = 'trial_to_demo'").get()) { pdb.prepare("UPDATE psettings SET value = '0' WHERE key = 'trial_days'").run(); pdb.prepare("INSERT INTO psettings (key, value) VALUES ('trial_to_demo', '1')").run(); } } catch {}
// The call number changed from 0880220132 (that one is WhatsApp only)
try { pdb.prepare("UPDATE psettings SET value = '0555589512' WHERE key = 'contact_local' AND value = '0880220132'").run(); } catch {}
function settings() { const out = { ...DEFAULT_SETTINGS }; for (const r of pdb.prepare('SELECT key, value FROM psettings').all()) if (r.key !== 'plans') out[r.key] = r.value; return out; }
function saveSettings({ currency, contact_local, contact_intl, trial_days, momo_number, momo_name }) {
  currency = String(currency || '').trim().toUpperCase();
  if (!/^[A-Z$]{1,5}$/.test(currency)) throw new Error('Currency should be a short code like LRD or USD.');
  const days = parseInt(trial_days, 10); if (!(days >= 0 && days <= 90)) throw new Error('Free trial must be 0–90 days.');
  const intl = String(contact_intl || '').replace(/\D/g, '');
  if (intl && !/^\d{8,15}$/.test(intl)) throw new Error('International number should be digits with country code, e.g. 231880220132.');
  setS('currency', currency); setS('contact_local', String(contact_local || '').trim().slice(0, 20)); setS('contact_intl', intl); setS('trial_days', days);
  if (momo_number !== undefined) { const n = String(momo_number || '').replace(/\D/g, ''); if (n && !/^0\d{8,9}$/.test(n)) throw new Error('MoMo number should look like 0555589512.'); setS('momo_number', n); }
  if (momo_name !== undefined) setS('momo_name', String(momo_name || '').trim().slice(0, 40));
}
const EMAIL_TOGGLES = ['email_owner_signup', 'email_client_received', 'email_client_approved', 'email_client_rejected'];
function saveEmailSettings(b) {
  const list = String(b.notify_emails || '').split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
  if (list.length > 5) throw new Error('Up to 5 email addresses.');
  const bad = list.find(x => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)); if (bad) throw new Error(`"${bad}" isn't a valid email address.`);
  setS('notify_emails', list.join(', '));
  for (const k of EMAIL_TOGGLES) setS(k, b[k] === '1' ? '1' : '0');
}
// ---------- ways clients can pay you ----------
// Wallets have a number and a name; the others show your own instructions (bank details, who to send to, where to pay).
const PAY_METHODS = [
  { id: 'mtn', label: 'MTN MoMo', wallet: true, LRD: true, USD: true },
  { id: 'orange', label: 'Orange Money', wallet: true, LRD: true, USD: true },
  { id: 'bank', label: 'Bank transfer', LRD: false, USD: true, hint: 'Bank name, account name, account number (and SWIFT code for payments from abroad)' },
  { id: 'abroad', label: 'Sent from abroad', LRD: false, USD: true, hint: 'e.g. Send with Remitly, Sendwave, WorldRemit or Taptap Send to our MTN MoMo 0555589512 (Blue Hub), or Western Union / MoneyGram to the name below' },
  { id: 'card', label: 'Visa / Mastercard', link: true, LRD: false, USD: true, hint: 'e.g. Pay on our secure card page, then enter the receipt number below', linkHint: 'Secure payment link from your card provider (e.g. GTI Pay or your bank)' },
  { id: 'paypal', label: 'PayPal', link: true, LRD: false, USD: true, hint: 'e.g. Send to our PayPal email, payments@example.com', linkHint: 'Your PayPal.me link (not needed once PayPal checkout is set up)' },
  { id: 'cash', label: 'Cash in person', LRD: true, USD: true, hint: 'Where and when clients can pay you in cash' },
];
const USD = 'USD';
// The currencies clients can pay in: your main billing currency, plus US dollars
const currencies = () => { const c = settings().currency || 'LRD'; return c === USD ? [USD] : [c, USD]; };
const priceIn = (p, cur) => cur === USD && (settings().currency || 'LRD') !== USD ? Number(p.price_usd) : Number(p.price);
function payMethods() {
  const s = settings(); let saved = {};
  try { saved = Object.fromEntries((JSON.parse(s.pay_methods || '[]')).map(m => [m.id, m])); } catch {}
  return PAY_METHODS.map(d => {
    const m = saved[d.id];
    if (!m && d.id === 'orange') return { ...d, on: !!s.orange_number, number: s.orange_number || '', name: s.orange_name || '', details: '' };
    if (!m) return { ...d, on: d.id === 'mtn' && !!s.momo_number, number: d.id === 'mtn' ? s.momo_number || '' : '', name: d.id === 'mtn' ? s.momo_name || '' : '', details: '' };
    return { ...d, on: !!m.on, LRD: !!m.LRD, USD: !!m.USD, number: m.number || '', name: m.name || '', details: m.details || '', link: m.link || '' };
  });
}
function savePayMethods(b) {
  const out = PAY_METHODS.map(d => {
    const m = { id: d.id, on: b[`${d.id}_on`] === '1', LRD: b[`${d.id}_LRD`] === '1', USD: b[`${d.id}_USD`] === '1',
      number: String(b[`${d.id}_number`] || '').replace(/[^\d+]/g, '').slice(0, 15), name: String(b[`${d.id}_name`] || '').trim().slice(0, 40),
      details: String(b[`${d.id}_details`] || '').trim().slice(0, 600), link: String(b[`${d.id}_link`] || '').trim().slice(0, 300) };
    if (m.link && !/^https:\/\/[^\s"'<>]+\.[^\s"'<>]+$/i.test(m.link)) throw new Error(`The ${d.label} link must be a full secure address starting with https://`);
    if (!m.on) return m;
    if (!m.LRD && !m.USD) throw new Error(`Tick at least one currency for ${d.label}, or switch it off.`);
    if (d.wallet && !/^0\d{8,9}$/.test(m.number)) throw new Error(`Enter the ${d.label} number, like 0555589512.`);
    if (d.id === 'card' && !m.link) throw new Error('Paste the secure payment link from your card provider for Visa / Mastercard.');
    if (d.id === 'paypal' && !m.link && m.details.length < 5 && !require('./paypal').ready()) throw new Error('Add your PayPal.me link or PayPal email, or set up PayPal checkout first.');
    if (!d.wallet && !d.link && m.details.length < 5) throw new Error(`Write the details clients need for ${d.label}.`);
    return m;
  });
  if (!out.some(m => m.on)) throw new Error('Keep at least one way to pay switched on.');
  setS('pay_methods', JSON.stringify(out));
  const mtn = out.find(m => m.id === 'mtn'); if (mtn.on) { setS('momo_number', mtn.number); setS('momo_name', mtn.name); }   // used in reminders
}
// What a client sees for a currency: the methods that are on and take it
const methodsFor = cur => payMethods().filter(m => m.on && m[cur === USD ? 'USD' : 'LRD']);
const methodLabel = id => (PAY_METHODS.find(m => m.id === id) || { label: 'MoMo' }).label;

const notifyList = () => String(settings().notify_emails || '').split(/[\s,;]+/).filter(Boolean);
function logEmail(kind, recipient, subject, r) {
  pdb.prepare('INSERT INTO email_log (at, kind, recipient, subject, ok, error) VALUES (?, ?, ?, ?, ?, ?)').run(nowIso(), kind, String(recipient).slice(0, 300), String(subject).slice(0, 200), r.ok ? 1 : 0, r.ok ? null : String(r.error || '').slice(0, 300));
  pdb.prepare('DELETE FROM email_log WHERE id NOT IN (SELECT id FROM email_log ORDER BY id DESC LIMIT 300)').run();
}
const emailLog = (limit = 50) => pdb.prepare(`SELECT * FROM email_log ORDER BY id DESC LIMIT ${Math.min(limit, 300)}`).all();

function plans() {
  let list = DEFAULT_PLANS;
  try { const p = JSON.parse(getS('plans') || 'null');
    // plans saved before a feature existed take that feature's default
    if (Array.isArray(p) && p.length) list = p.map(x => { const d = DEFAULT_PLANS.find(y => y.id === x.id) || DEFAULT_PLANS[2];
      return { ...x, price_usd: x.price_usd ?? d.price_usd, locations: x.locations ?? d.locations, features: { ...d.features, ...x.features } }; }); } catch {}
  // On the CBL rate, every USD price follows the main price; until the first rate arrives, the saved USD prices stand in
  const f = fx(); if (f.mode === 'cbl' && f.rate) list = list.map(p => ({ ...p, price_usd_own: p.price_usd, price_usd: usdFrom(p.price, f) }));
  return list;
}

// ---------- exchange rate (Central Bank of Liberia) ----------
// One place that says which rate is in use: { mode, which, round, rate (L$ per US$1), cbl: {buy, sell, date}, checked_at, error }
function fx() {
  const s = settings(); let cbl = null; try { cbl = JSON.parse(s.fx_cbl || 'null'); } catch {}
  const which = ['buy', 'sell', 'mid'].includes(s.fx_which) ? s.fx_which : 'mid';
  const rate = cbl ? (which === 'mid' ? (cbl.buy + cbl.sell) / 2 : cbl[which]) : null;
  return { mode: s.fx_mode === 'own' ? 'own' : 'cbl', which, round: ['cent', 'half', 'whole'].includes(s.fx_round) ? s.fx_round : 'half',
    rate: rate ? Math.round(rate * 10000) / 10000 : null, cbl, checked_at: s.fx_checked_at || null, error: s.fx_error || '' };
}
function usdFrom(lrd, f = fx()) {
  if (!f.rate || !(Number(lrd) > 0)) return 0;
  const x = Number(lrd) / f.rate;
  return f.round === 'whole' ? Math.ceil(x - 1e-9) : f.round === 'half' ? Math.ceil(x * 2 - 1e-9) / 2 : Math.round(x * 100) / 100;
}
let fxBusy = null;
// Ask the CBL website for today's rate. Keeps the last good rate if anything goes wrong.
function refreshRate() {
  if (fxBusy) return fxBusy;
  fxBusy = require('./fx').fetchRate()
    .then(r => { setS('fx_cbl', JSON.stringify(r)); setS('fx_error', ''); return { ok: true, rate: r }; })
    .catch(e => { setS('fx_error', String(e.message || e).slice(0, 200)); return { ok: false, error: e.message }; })
    .finally(() => { setS('fx_checked_at', nowIso()); fxBusy = null; });
  return fxBusy;
}
const rateIsStale = () => { const t = Date.parse(fx().checked_at || 0); return !t || Date.now() - t > 6 * 3600e3; };
function saveFx(b) {
  setS('fx_mode', b.fx_mode === 'own' ? 'own' : 'cbl');
  setS('fx_which', ['buy', 'sell', 'mid'].includes(b.fx_which) ? b.fx_which : 'mid');
  setS('fx_round', ['cent', 'half', 'whole'].includes(b.fx_round) ? b.fx_round : 'half');
}
function savePlans(body) {
  const out = plans().map(p => {
    const name = String(body[`${p.id}_name`] ?? p.name).trim().slice(0, 30) || p.name;
    const price = Number(body[`${p.id}_price`]);
    if (!(price >= 0 && price < 1e8)) throw new Error(`Check the price for ${name}.`);
    let price_usd = p.price_usd_own ?? p.price_usd;   // on the CBL rate the typed USD price is kept for later
    if (body[`${p.id}_price_usd`] !== undefined) { price_usd = Number(body[`${p.id}_price_usd`]); if (!(price_usd >= 0 && price_usd < 1e7)) throw new Error(`Check the USD price for ${name}.`); }
    const features = {}; for (const f of Object.keys(tenant.FEATURES)) features[f] = body[`${p.id}_${f}`] === '1';
    let locations = p.locations ?? 0;   // how many locations (router places) a client may have; 0 = no limit
    if (body[`${p.id}_locations`] !== undefined) { locations = String(body[`${p.id}_locations`]).trim() === '' ? 0 : parseInt(body[`${p.id}_locations`], 10); if (!(locations >= 0 && locations <= 999)) throw new Error(`Check the number of locations for ${name} (0 = no limit).`); }
    return { id: p.id, name, price, price_usd, locations, features };
  });
  setS('plans', JSON.stringify(out));
}
const planById = id => plans().find(p => p.id === id) || plans()[0];
// The demo site always shows every feature
const featuresFor = c => c.slug === 'demo' ? { ...Object.fromEntries(Object.keys(require('./tenant').FEATURES).map(k => [k, true])), locations: 0 } : { ...planById(c.plan).features, locations: planById(c.plan).locations ?? 0 };
const locationsText = n => !n ? 'Unlimited locations' : n === 1 ? '1 location' : `Up to ${n} locations`;

// ---------- clients ----------
function effectiveStatus(c) {
  if (!c) return 'missing';
  if (c.status !== 'active') return c.status;
  if (c.expires_at && c.expires_at <= nowIso()) return 'expired';
  return 'active';
}
const get = slug => pdb.prepare('SELECT * FROM clients WHERE slug = ?').get(slug) || null;
const getById = id => pdb.prepare('SELECT * FROM clients WHERE id = ?').get(id) || null;
const list = () => pdb.prepare('SELECT * FROM clients WHERE slug != \'demo\' ORDER BY CASE status WHEN \'pending\' THEN 0 ELSE 1 END, id DESC').all()
  .map(c => ({ ...c, effective: effectiveStatus(c), planName: planById(c.plan).name }));
const pendingCount = () => pdb.prepare("SELECT COUNT(*) AS n FROM clients WHERE status = 'pending'").get().n;

function signup({ business, slug, contact_name, phone, email, password, password2, plan, agree }) {
  business = String(business || '').trim(); slug = String(slug || '').trim().toLowerCase();
  contact_name = String(contact_name || '').trim(); email = String(email || '').trim();
  if (business.length < 2 || business.length > 40) throw new Error('Business name must be 2–40 characters.');
  if (!tenant.validSlug(slug)) throw new Error('Site address must be 3–30 letters, numbers or single dashes (e.g. greenwave or sky-net), and not a reserved word.');
  if (get(slug)) throw new Error(`The address "${slug}" is already taken. Try another.`);
  if (contact_name.length < 2 || contact_name.length > 60) throw new Error('Please enter your name.');
  if (!phone) throw new Error('Please enter a valid mobile number, e.g. 0881234567.');
  if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 100)) throw new Error('That email address looks wrong.');
  if (String(password || '').length < 8) throw new Error('Choose a password of at least 8 characters.');
  if (password !== password2) throw new Error('The two passwords do not match.');
  if (!plans().some(p => p.id === plan)) throw new Error('Please choose a plan.');
  if (agree !== '1') throw new Error('Please tick the box to agree to the Terms of Service and Privacy Policy.');
  // remember when they agreed, and to which version
  pdb.prepare(`INSERT INTO clients (slug, business, contact_name, phone, email, pw_hash, plan, created_at, terms_at, terms_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(slug, business, contact_name, phone, email || null, hashPassword(password), plan, nowIso(), nowIso(), require('./legal').UPDATED);
  return get(slug);
}

const addDays = (fromIso, days) => new Date(Math.max(Date.now(), fromIso ? Date.parse(fromIso) : 0) + days * 86400e3).toISOString();
function approve(id, { plan, days }) {
  const c = getById(id); if (!c) throw new Error('Client not found.');
  days = parseInt(days, 10); if (!(days >= 1 && days <= 3660)) throw new Error('Choose how long the site is paid for.');
  pdb.prepare(`UPDATE clients SET status = 'active', plan = ?, expires_at = ?, approved_at = COALESCE(approved_at, ?), api_key = COALESCE(api_key, ?) WHERE id = ?`)
    .run(planById(plan).id, addDays(null, days), nowIso(), crypto.randomBytes(18).toString('base64url'), id);
}
function setStatus(id, status) {
  if (!['active', 'suspended', 'rejected'].includes(status)) throw new Error('Bad status');
  pdb.prepare('UPDATE clients SET status = ? WHERE id = ?').run(status, id);
}
function recordPayment(id, { amount, days, note, currency }) {
  const c = getById(id); if (!c) throw new Error('Client not found.');
  amount = Number(amount); days = parseInt(days, 10);
  if (!(amount >= 0 && amount < 1e8)) throw new Error('Check the amount.');
  if (!(days >= 1 && days <= 3660)) throw new Error('Choose how long this payment covers.');
  pdb.exec('BEGIN');
  try {
    const cur = currencies().includes(currency) ? currency : settings().currency;
    pdb.prepare('INSERT INTO client_payments (client_id, amount, days, note, created_at, currency) VALUES (?, ?, ?, ?, ?, ?)').run(id, amount, days, String(note || '').slice(0, 200) || null, nowIso(), cur);
    pdb.prepare('UPDATE clients SET expires_at = ? WHERE id = ?').run(addDays(c.expires_at, days), id);   // an expired site comes back on
    pdb.exec('COMMIT');
  } catch (e) { pdb.exec('ROLLBACK'); throw e; }
}
const payments = id => pdb.prepare('SELECT * FROM client_payments WHERE client_id = ? ORDER BY id DESC').all(id);
const allPayments = () => pdb.prepare('SELECT p.*, c.business, c.slug FROM client_payments p JOIN clients c ON c.id = p.client_id ORDER BY p.id DESC LIMIT 200').all();
// Income per currency: { total: { LRD: 4500, USD: 16 }, month: {...} }. Payments saved before currencies existed count as the main currency.
const income = () => {
  const month = nowIso().slice(0, 7), main = settings().currency;
  const out = { total: {}, month: {} };
  for (const c of currencies()) { out.total[c] = 0; out.month[c] = 0; }
  for (const r of pdb.prepare('SELECT COALESCE(currency, ?) AS cur, SUM(amount) AS total, SUM(CASE WHEN substr(created_at,1,7) = ? THEN amount ELSE 0 END) AS month FROM client_payments GROUP BY 1').all(main, month)) {
    out.total[r.cur] = (out.total[r.cur] || 0) + r.total; out.month[r.cur] = (out.month[r.cur] || 0) + r.month; }
  return out;
};
function setPlan(id, plan) { pdb.prepare('UPDATE clients SET plan = ? WHERE id = ?').run(planById(plan).id, id); }
function setExpiry(id, dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) throw new Error('Pick a date.');
  pdb.prepare('UPDATE clients SET expires_at = ? WHERE id = ?').run(new Date(dateStr + 'T23:59:59Z').toISOString(), id);
}
function setPassword(id, pw) {
  if (String(pw || '').length < 8) throw new Error('Password must be at least 8 characters.');
  pdb.prepare('UPDATE clients SET pw_hash = ? WHERE id = ?').run(hashPassword(pw), id);
}
function setNotes(id, notes) { pdb.prepare('UPDATE clients SET notes = ? WHERE id = ?').run(String(notes || '').slice(0, 1000), id); }
function remove(id) { pdb.prepare('DELETE FROM client_payments WHERE client_id = ?').run(id); pdb.prepare('DELETE FROM clients WHERE id = ?').run(id); }

// ---------- clients renewing by mobile money ----------
const RENEW_PERIODS = [[1, 30], [3, 90], [6, 180], [12, 365]];
function requestRenewal(clientId, { plan, months, txn, payer_phone, currency, method }) {
  const c = getById(clientId); if (!c) throw new Error('Client not found.');
  if (pendingRenewal(clientId)) throw new Error('You already have a payment waiting for confirmation.');
  const p = plans().find(x => x.id === plan) || planById(c.plan);
  const period = RENEW_PERIODS.find(([m]) => m === parseInt(months, 10)); if (!period) throw new Error('Choose how many months to pay for.');
  const cur = currencies().includes(currency) ? currency : currencies()[0];
  const way = methodsFor(cur).find(m => m.id === (method || 'mtn'));
  if (!way) throw new Error(`Choose how you're paying in ${cur}.`);
  txn = String(txn || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9.\-\/#]{3,40}$/.test(txn)) throw new Error(way.wallet ? `Enter the transaction ID from your ${way.label} message.` : 'Enter the reference or receipt number of your payment.');
  if (pdb.prepare("SELECT 1 FROM renewals WHERE txn = ? AND status != 'rejected'").get(txn)) throw new Error('That transaction ID has already been used.');
  payer_phone = String(payer_phone || '').trim().slice(0, 40);
  if (!payer_phone) throw new Error(way.wallet ? 'Enter the mobile number you paid from, e.g. 0881234567.' : 'Enter the name or number the payment came from.');
  const amount = priceIn(p, cur) * period[0];
  if (!(amount > 0)) throw new Error(`This plan has no ${cur} price yet. Please pay another way or contact us.`);
  const r = pdb.prepare('INSERT INTO renewals (client_id, plan, months, days, amount, txn, payer_phone, created_at, currency, method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(clientId, p.id, period[0], period[1], amount, txn, payer_phone, nowIso(), cur, way.id);
  return Number(r.lastInsertRowid);
}
// ---------- PayPal checkout: paid and confirmed automatically ----------
function paypalQuote(clientId, { plan, months }) {
  const c = getById(clientId); if (!c) throw new Error('Client not found.');
  if (pendingRenewal(clientId)) throw new Error('You already have a payment waiting for confirmation.');
  const way = methodsFor(USD).find(m => m.id === 'paypal'); if (!way) throw new Error('PayPal is not available right now.');
  const p = plans().find(x => x.id === plan) || planById(c.plan);
  const period = RENEW_PERIODS.find(([m]) => m === parseInt(months, 10)); if (!period) throw new Error('Choose how many months to pay for.');
  const amount = Math.round(priceIn(p, USD) * period[0] * 100) / 100;
  if (!(amount > 0)) throw new Error('This plan has no USD price yet. Please pay another way or contact us.');
  return { client: c, plan: p, months: period[0], days: period[1], amount };
}
function savePaypalOrder(orderId, q) {
  pdb.prepare('INSERT OR REPLACE INTO paypal_orders (order_id, client_id, plan, months, days, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(orderId, q.client.id, q.plan.id, q.months, q.days, q.amount, nowIso());
}
// cap = result of paypal.capture(). Renews the site and returns the renewal, or throws.
function finishPaypal(orderId, clientId, cap) {
  const o = pdb.prepare('SELECT * FROM paypal_orders WHERE order_id = ? AND client_id = ?').get(String(orderId), clientId);
  if (!o) throw new Error('We could not find that PayPal payment.');
  if (o.status === 'captured') return { already: true };
  if (cap.status !== 'COMPLETED') throw new Error(cap.status === 'PENDING' ? 'PayPal is still checking this payment. We will confirm it as soon as it clears.' : 'The PayPal payment was not completed.');
  if (cap.currency !== USD || Math.abs(Number(cap.amount) - o.amount) > 0.001) throw new Error('The PayPal amount did not match. Please contact us.');
  const r = pdb.prepare('INSERT INTO renewals (client_id, plan, months, days, amount, txn, payer_phone, created_at, currency, method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(clientId, o.plan, o.months, o.days, o.amount, String(cap.captureId || orderId).toUpperCase(), String(cap.payer || 'PayPal').slice(0, 40), nowIso(), USD, 'paypal');
  pdb.prepare("UPDATE paypal_orders SET status = 'captured', capture_id = ? WHERE order_id = ?").run(cap.captureId || null, o.order_id);
  return decideRenewal(Number(r.lastInsertRowid), true, 'Paid with PayPal (confirmed automatically)');
}
const pendingRenewal = clientId => pdb.prepare("SELECT * FROM renewals WHERE client_id = ? AND status = 'pending' ORDER BY id DESC").get(clientId) || null;
const renewalsFor = clientId => pdb.prepare('SELECT * FROM renewals WHERE client_id = ? ORDER BY id DESC LIMIT 20').all(clientId);
const pendingRenewals = () => pdb.prepare("SELECT r.*, c.business, c.slug, c.phone, c.plan AS current_plan FROM renewals r JOIN clients c ON c.id = r.client_id WHERE r.status = 'pending' ORDER BY r.id").all();
const pendingRenewalCount = () => pdb.prepare("SELECT COUNT(*) AS n FROM renewals WHERE status = 'pending'").get().n;
function cancelRenewal(clientId) { pdb.prepare("DELETE FROM renewals WHERE client_id = ? AND status = 'pending'").run(clientId); }
function decideRenewal(id, approve, note) {
  const r = pdb.prepare("SELECT * FROM renewals WHERE id = ? AND status = 'pending'").get(Number(id)); if (!r) throw new Error('That payment was already handled.');
  if (approve) {
    const c = getById(r.client_id); if (!c) throw new Error('Client not found.');
    if (r.plan !== c.plan && planById(r.plan).id === r.plan) setPlan(c.id, r.plan);
    recordPayment(c.id, { amount: r.amount, days: r.days, currency: r.currency || settings().currency, note: `${methodLabel(r.method || 'mtn')} ${r.txn} from ${r.payer_phone}` });
  }
  pdb.prepare('UPDATE renewals SET status = ?, note = ?, decided_at = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', String(note || '').trim().slice(0, 200) || null, nowIso(), r.id);
  return r;
}

// ---------- "Forgot password?" from a client's sign-in page ----------
// The client gives the phone number on their account; if it matches, you see the request and reset it in one tap.
function requestReset(slug, phone) {
  const c = get(slug); if (!c || !['active', 'suspended'].includes(c.status)) return false;
  const norm = x => String(x || '').replace(/\D/g, '').replace(/^231/, '0');
  if (!phone || norm(phone) !== norm(c.phone)) return false;
  if (pdb.prepare("SELECT 1 FROM pw_requests WHERE client_id = ? AND status = 'new'").get(c.id)) return true;   // one open request is enough
  pdb.prepare('INSERT INTO pw_requests (client_id, at) VALUES (?, ?)').run(c.id, nowIso());
  return true;
}
const resetRequests = () => pdb.prepare("SELECT r.*, c.business, c.slug, c.contact_name, c.phone FROM pw_requests r JOIN clients c ON c.id = r.client_id WHERE r.status = 'new' ORDER BY r.id").all();
// Sets a new temporary password and returns it, so you can send it on WhatsApp
function resolveReset(id, action) {
  const r = pdb.prepare("SELECT * FROM pw_requests WHERE id = ? AND status = 'new'").get(Number(id)); if (!r) throw new Error('That request was already handled.');
  let temp = null;
  if (action === 'reset') {
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789'; temp = Array.from(crypto.randomBytes(10), b => abc[b % abc.length]).join('');
    setPassword(r.client_id, temp);
  }
  pdb.prepare('UPDATE pw_requests SET status = ? WHERE id = ?').run(action === 'reset' ? 'done' : 'dismissed', r.id);
  return { client: getById(r.client_id), temp };
}
// ---------- owner 2-step sign-in ----------
// Kept in one setting: { on, secret (encrypted), pending (encrypted, while setting up), backup: [sha256…], ver, last }
function ownerSec() { try { return { on: false, backup: [], ver: 0, last: -1, ...JSON.parse(getS('owner_2fa') || '{}') }; } catch { return { on: false, backup: [], ver: 0, last: -1 }; } }
const setOwnerSec = patch => { const v = { ...ownerSec(), ...patch }; setS('owner_2fa', JSON.stringify(v)); return v; };

// Backups: when you last downloaded one
const noteBackup = () => setS('last_backup_at', nowIso());
const backupDue = () => { if (String(process.env.DB_PATH || '').startsWith('/var/data') || process.env.BACKUP_REMINDER === 'off') return false;
  const t = Date.parse(getS('last_backup_at') || 0); return !t || Date.now() - t > 24 * 3600e3; };

// ---------- messages from the public contact page ----------
const TOPICS = { start: 'Getting a voucher site', pricing: 'Plans & pricing', router: 'Router setup', support: 'Help with my site', other: 'Something else' };
function addMessage({ name, business, phone, email, topic, message }) {
  name = String(name || '').trim().slice(0, 60); business = String(business || '').trim().slice(0, 60);
  phone = String(phone || '').trim().slice(0, 20); email = String(email || '').trim().slice(0, 100);
  message = String(message || '').trim().slice(0, 2000); topic = TOPICS[topic] ? topic : 'other';
  if (!name) throw new Error('Please tell us your name.');
  if (!phone && !email) throw new Error('Please give us a mobile number or an email address so we can reply.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('That email address doesn\'t look right.');
  if (message.length < 5) throw new Error('Please write your message.');
  const r = pdb.prepare('INSERT INTO contact_messages (at, name, business, phone, email, topic, message) VALUES (?, ?, ?, ?, ?, ?, ?)').run(nowIso(), name, business, phone, email, topic, message);
  return Number(r.lastInsertRowid);
}
const messages = (filter = '') => pdb.prepare(`SELECT * FROM contact_messages ${filter === 'new' ? "WHERE status = 'new'" : filter === 'done' ? "WHERE status = 'done'" : ''} ORDER BY id DESC LIMIT 300`).all();
const newMessageCount = () => pdb.prepare("SELECT COUNT(*) AS n FROM contact_messages WHERE status = 'new'").get().n;
const setMessageStatus = (id, status) => pdb.prepare('UPDATE contact_messages SET status = ? WHERE id = ?').run(status === 'done' ? 'done' : 'new', Number(id));
const deleteMessage = id => pdb.prepare('DELETE FROM contact_messages WHERE id = ?').run(Number(id));

module.exports = { locationsText, paypalQuote, savePaypalOrder, finishPaypal, ownerSec, setOwnerSec, requestReset, resetRequests, resolveReset, noteBackup, backupDue, fx, usdFrom, refreshRate, rateIsStale, saveFx, PAY_METHODS, USD, currencies, priceIn, payMethods, savePayMethods, methodsFor, methodLabel, RENEW_PERIODS, requestRenewal, pendingRenewal, renewalsFor, pendingRenewals, pendingRenewalCount, cancelRenewal, decideRenewal, TOPICS, addMessage, messages, newMessageCount, setMessageStatus, deleteMessage, EMAIL_TOGGLES, saveEmailSettings, notifyList, logEmail, emailLog, pdb, hashPassword, checkPassword, settings, saveSettings, plans, savePlans, planById, featuresFor, effectiveStatus,
  get, getById, list, pendingCount, signup, approve, setStatus, recordPayment, payments, allPayments, income, setPlan, setExpiry,
  setPassword, setNotes, remove };
