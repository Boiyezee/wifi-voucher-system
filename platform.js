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

const DEFAULT_PLANS = [
  { id: 'basic', name: 'Basic', price: 1500, features: { custom_colours: true, custom_logo: false, mobile_money: false, announcements: false, staff: false, agents: false } },
  { id: 'standard', name: 'Standard', price: 3000, features: { custom_colours: true, custom_logo: true, mobile_money: true, announcements: false, staff: true, agents: false } },
  { id: 'pro', name: 'Pro', price: 5000, features: { custom_colours: true, custom_logo: true, mobile_money: true, announcements: true, staff: true, agents: true } },
];
const DEFAULT_SETTINGS = {
  currency: 'LRD',
  contact_local: process.env.CONTACT_PHONE || '0555589512',
  contact_intl: process.env.CONTACT_PHONE_INTL || '231880220132',
  trial_days: '0',
  // where clients send their monthly payment
  momo_number: process.env.BILLING_MOMO_NUMBER || '0555589512',
  momo_name: process.env.BILLING_MOMO_NAME || 'Blue Hub',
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
const notifyList = () => String(settings().notify_emails || '').split(/[\s,;]+/).filter(Boolean);
function logEmail(kind, recipient, subject, r) {
  pdb.prepare('INSERT INTO email_log (at, kind, recipient, subject, ok, error) VALUES (?, ?, ?, ?, ?, ?)').run(nowIso(), kind, String(recipient).slice(0, 300), String(subject).slice(0, 200), r.ok ? 1 : 0, r.ok ? null : String(r.error || '').slice(0, 300));
  pdb.prepare('DELETE FROM email_log WHERE id NOT IN (SELECT id FROM email_log ORDER BY id DESC LIMIT 300)').run();
}
const emailLog = (limit = 50) => pdb.prepare(`SELECT * FROM email_log ORDER BY id DESC LIMIT ${Math.min(limit, 300)}`).all();

function plans() {
  try { const p = JSON.parse(getS('plans') || 'null');
    // plans saved before a feature existed take that feature's default
    if (Array.isArray(p) && p.length) return p.map(x => { const d = DEFAULT_PLANS.find(y => y.id === x.id) || DEFAULT_PLANS[2];
      return { ...x, features: { ...d.features, ...x.features } }; }); } catch {}
  return DEFAULT_PLANS;
}
function savePlans(body) {
  const out = plans().map(p => {
    const name = String(body[`${p.id}_name`] ?? p.name).trim().slice(0, 30) || p.name;
    const price = Number(body[`${p.id}_price`]);
    if (!(price >= 0 && price < 1e8)) throw new Error(`Check the price for ${name}.`);
    const features = {}; for (const f of Object.keys(tenant.FEATURES)) features[f] = body[`${p.id}_${f}`] === '1';
    return { id: p.id, name, price, features };
  });
  setS('plans', JSON.stringify(out));
}
const planById = id => plans().find(p => p.id === id) || plans()[0];
// The demo site always shows every feature
const featuresFor = c => c.slug === 'demo' ? Object.fromEntries(Object.keys(require('./tenant').FEATURES).map(k => [k, true])) : planById(c.plan).features;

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

function signup({ business, slug, contact_name, phone, email, password, password2, plan }) {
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
  pdb.prepare(`INSERT INTO clients (slug, business, contact_name, phone, email, pw_hash, plan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(slug, business, contact_name, phone, email || null, hashPassword(password), plan, nowIso());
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
function recordPayment(id, { amount, days, note }) {
  const c = getById(id); if (!c) throw new Error('Client not found.');
  amount = Number(amount); days = parseInt(days, 10);
  if (!(amount >= 0 && amount < 1e8)) throw new Error('Check the amount.');
  if (!(days >= 1 && days <= 3660)) throw new Error('Choose how long this payment covers.');
  pdb.exec('BEGIN');
  try {
    pdb.prepare('INSERT INTO client_payments (client_id, amount, days, note, created_at) VALUES (?, ?, ?, ?, ?)').run(id, amount, days, String(note || '').slice(0, 200) || null, nowIso());
    pdb.prepare('UPDATE clients SET expires_at = ? WHERE id = ?').run(addDays(c.expires_at, days), id);   // an expired site comes back on
    pdb.exec('COMMIT');
  } catch (e) { pdb.exec('ROLLBACK'); throw e; }
}
const payments = id => pdb.prepare('SELECT * FROM client_payments WHERE client_id = ? ORDER BY id DESC').all(id);
const allPayments = () => pdb.prepare('SELECT p.*, c.business, c.slug FROM client_payments p JOIN clients c ON c.id = p.client_id ORDER BY p.id DESC LIMIT 200').all();
const income = () => {
  const month = nowIso().slice(0, 7);
  const r = pdb.prepare('SELECT COALESCE(SUM(amount),0) AS total, COALESCE(SUM(CASE WHEN substr(created_at,1,7) = ? THEN amount END),0) AS month FROM client_payments').get(month);
  return { total: r.total, month: r.month };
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
function requestRenewal(clientId, { plan, months, txn, payer_phone }) {
  const c = getById(clientId); if (!c) throw new Error('Client not found.');
  if (pendingRenewal(clientId)) throw new Error('You already have a payment waiting for confirmation.');
  const p = plans().find(x => x.id === plan) || planById(c.plan);
  const period = RENEW_PERIODS.find(([m]) => m === parseInt(months, 10)); if (!period) throw new Error('Choose how many months to pay for.');
  txn = String(txn || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9.\-]{4,40}$/.test(txn)) throw new Error('Enter the transaction ID from your MoMo message.');
  if (pdb.prepare("SELECT 1 FROM renewals WHERE txn = ? AND status != 'rejected'").get(txn)) throw new Error('That transaction ID has already been used.');
  if (!payer_phone) throw new Error('Enter the mobile number you paid from, e.g. 0881234567.');
  const amount = Number(p.price) * period[0];
  const r = pdb.prepare('INSERT INTO renewals (client_id, plan, months, days, amount, txn, payer_phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(clientId, p.id, period[0], period[1], amount, txn, payer_phone, nowIso());
  return Number(r.lastInsertRowid);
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
    recordPayment(c.id, { amount: r.amount, days: r.days, note: `MoMo ${r.txn} from ${r.payer_phone}` });
  }
  pdb.prepare('UPDATE renewals SET status = ?, note = ?, decided_at = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', String(note || '').trim().slice(0, 200) || null, nowIso(), r.id);
  return r;
}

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

module.exports = { RENEW_PERIODS, requestRenewal, pendingRenewal, renewalsFor, pendingRenewals, pendingRenewalCount, cancelRenewal, decideRenewal, TOPICS, addMessage, messages, newMessageCount, setMessageStatus, deleteMessage, EMAIL_TOGGLES, saveEmailSettings, notifyList, logEmail, emailLog, pdb, hashPassword, checkPassword, settings, saveSettings, plans, savePlans, planById, featuresFor, effectiveStatus,
  get, getById, list, pendingCount, signup, approve, setStatus, recordPayment, payments, allPayments, income, setPlan, setExpiry,
  setPassword, setNotes, remove };
