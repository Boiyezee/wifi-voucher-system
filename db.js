// Database layer — uses Node's built-in SQLite (Node 22.5+), no npm packages needed.
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const tenant = require('./tenant');
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'vouchers.db');
const DATA_DIR = path.dirname(DB_PATH);
const TENANT_DIR = path.join(DATA_DIR, 'tenants');
fs.mkdirSync(TENANT_DIR, { recursive: true });

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  price REAL NOT NULL DEFAULT 0,
  data_limit_mb INTEGER,            -- NULL = unlimited (enforced by router)
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  quantity INTEGER NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vouchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  batch_id INTEGER REFERENCES batches(id),
  revoked INTEGER NOT NULL DEFAULT 0,
  sold INTEGER NOT NULL DEFAULT 0,
  sold_at TEXT,
  first_used_at TEXT,
  expires_at TEXT,
  device_mac TEXT,
  device_ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vouchers_batch ON vouchers(batch_id);

-- Key/value settings editable from the admin (e.g. mobile money receiving numbers)
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

-- Mobile money purchases. Manual flow: customer sends money by USSD, submits the
-- transaction ID, an admin checks it against their SMS and approves.
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,          -- secret, in the customer's order link
  ref TEXT NOT NULL UNIQUE,            -- short reference shown to customer + admin
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  plan_name TEXT NOT NULL,
  amount REAL NOT NULL,
  method TEXT NOT NULL,                -- 'mtn' | 'orange'
  payer_phone TEXT NOT NULL,
  txn_id TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting_payment',  -- awaiting_payment | submitted | approved | rejected
  reject_reason TEXT,
  voucher_id INTEGER REFERENCES vouchers(id),
  ip TEXT,
  created_at TEXT NOT NULL,
  submitted_at TEXT,
  decided_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_txn ON orders(method, txn_id) WHERE txn_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

-- Announcements shown to customers on the Blue Hub pages / installed app
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'banner',   -- 'banner' | 'flash'
  created_at TEXT NOT NULL,
  expires_at TEXT,                        -- NULL = until ended
  ended_at TEXT
);

-- Staff (cashiers) and resellers (agents)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,                   -- 'cashier' | 'agent'
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  pw_hash TEXT NOT NULL,
  phone TEXT,
  commission REAL NOT NULL DEFAULT 0,   -- agents: % discount off the plan price
  balance REAL NOT NULL DEFAULT 0,      -- agents: prepaid credit
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
-- Agent money movements: top-ups (+), voucher purchases (-), corrections
CREATE TABLE IF NOT EXISTS agent_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                   -- 'topup' | 'purchase' | 'adjust'
  amount REAL NOT NULL,
  batch_id INTEGER,
  note TEXT,
  by_name TEXT,
  created_at TEXT NOT NULL
);
-- Routers / access points connected to this site
CREATE TABLE IF NOT EXISTS routers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  location TEXT,
  type TEXT NOT NULL,
  cfg TEXT NOT NULL DEFAULT '{}',      -- settings for the brand (passwords encrypted)
  nas_id TEXT,                         -- RADIUS NAS-Identifier
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  last_event TEXT
);
-- Who did what
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_activity_at ON activity(at);

-- Data used per router session (from RADIUS accounting), so a data limit holds across reconnects
CREATE TABLE IF NOT EXISTS voucher_usage (
  session_id TEXT PRIMARY KEY, code TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_usage_code ON voucher_usage(code);

-- Uploaded logo / background (Branding page)
CREATE TABLE IF NOT EXISTS assets (
  name TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, updated_at TEXT NOT NULL);
`;

function addColumn(conn, table, col, def) {
  if (!conn.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
function init(conn, settingDefaults) {
  conn.exec(SCHEMA);
  addColumn(conn, 'vouchers', 'sale_price', 'REAL');          // what was actually received (agents pay less)
  addColumn(conn, 'vouchers', 'agent_id', 'INTEGER');
  addColumn(conn, 'batches', 'created_by', 'TEXT');
  addColumn(conn, 'batches', 'agent_id', 'INTEGER');
  addColumn(conn, 'plans', 'down_kbps', 'INTEGER');         // speed limits (NULL = no limit), sent to the router
  addColumn(conn, 'plans', 'up_kbps', 'INTEGER');
  addColumn(conn, 'vouchers', 'revoked_at', 'TEXT');        // so routers that keep their own copy of codes can drop it
  addColumn(conn, 'routers', 'sync_token', 'TEXT');         // MikroTik "fetch" mode: the router collects codes with this key
  addColumn(conn, 'routers', 'sync_cursor', 'INTEGER NOT NULL DEFAULT 0');   // highest voucher id already sent to the router
  addColumn(conn, 'routers', 'sync_at', 'TEXT');
  addColumn(conn, 'routers', 'sync_info', 'TEXT');
  addColumn(conn, 'vouchers', 'router_id', 'INTEGER');     // the router (and so the location) where the voucher was first used
  // Default settings, used when nothing has been saved yet. Admin changes override these.
  const ins = conn.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(settingDefaults)) ins.run(k, v);
  // Starter plans on first run
  if (conn.prepare('SELECT COUNT(*) AS n FROM plans').get().n === 0) {
    const p = conn.prepare('INSERT INTO plans (name, duration_minutes, price) VALUES (?, ?, ?)');
    p.run('8 Hours', 480, 100); p.run('24 Hours', 1440, 150); p.run('48 Hours', 2880, 250);
  }
  return conn;
}

// Blue Hub (main site): mobile money defaults can be preset with env variables
const mainConn = init(new DatabaseSync(DB_PATH), {
  mtn_enabled: process.env.PAY_MTN_ENABLED ?? '1',
  mtn_number: process.env.PAY_MTN_NUMBER ?? '0555589512',
  mtn_name: process.env.PAY_MTN_NAME ?? 'Blue Hub',
  orange_enabled: process.env.PAY_ORANGE_ENABLED ?? '0',
  orange_number: process.env.PAY_ORANGE_NUMBER ?? '',
  orange_name: process.env.PAY_ORANGE_NAME ?? 'Blue Hub',
});

// Client sites: one file each, opened on first use
const conns = new Map();
const tenantFile = slug => path.join(TENANT_DIR, slug + '.db');
function connFor(t) {
  if (t.main) return mainConn;
  let c = conns.get(t.slug);
  if (!c) {
    const biz = (t.record && t.record.business) || '';
    c = init(new DatabaseSync(tenantFile(t.slug)), { mtn_enabled: '0', mtn_number: '', mtn_name: biz, orange_enabled: '0', orange_number: '', orange_name: biz });
    conns.set(t.slug, c);
  }
  return c;
}
function closeTenant(slug) { const c = conns.get(slug); if (c) { try { c.close(); } catch {} conns.delete(slug); } }
function deleteTenantData(slug) {
  closeTenant(slug);
  for (const ext of ['', '-wal', '-shm']) { try { fs.unlinkSync(tenantFile(slug) + ext); } catch {} }
}

// `db` always points at the current request's site database
const db = new Proxy({}, { get(_, k) { const c = connFor(tenant.ctx()); const v = c[k]; return typeof v === 'function' ? v.bind(c) : v; } });

// Unambiguous alphabet (no 0/O, 1/I/L)
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function randomCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s.slice(0, 4) + '-' + s.slice(4);
}
function normalizeCode(input) {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.length === 8 ? raw.slice(0, 4) + '-' + raw.slice(4) : raw;
}

const nowIso = () => new Date().toISOString();

// Status is derived, never stored, so it is always correct
function statusOf(v) {
  if (v.revoked) return 'revoked';
  if (!v.first_used_at) return 'unused';
  if (new Date(v.expires_at) <= new Date()) return 'expired';
  return 'active';
}
function decorate(v) {
  if (!v) return v;
  const status = statusOf(v);
  const remaining = status === 'active' ? Math.max(0, Math.floor((new Date(v.expires_at) - Date.now()) / 1000)) : 0;
  return { ...v, status, remaining_seconds: remaining };
}

const api = {
  db, DATA_DIR, TENANT_DIR, closeTenant, deleteTenantData,
  mainConn, tenantConn: (slug, record) => connFor({ slug, main: false, record }),
  normalizeCode,

  listPlans(all = false) {
    return db.prepare(`SELECT * FROM plans ${all ? '' : 'WHERE active = 1'} ORDER BY duration_minutes`).all();
  },
  getPlan(id) { return db.prepare('SELECT * FROM plans WHERE id = ?').get(id); },
  createPlan({ name, duration_minutes, price, data_limit_mb, down_kbps, up_kbps }) {
    return db.prepare('INSERT INTO plans (name, duration_minutes, price, data_limit_mb, down_kbps, up_kbps) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, duration_minutes, price, data_limit_mb || null, down_kbps || null, up_kbps || null);
  },
  setPlanPrice(id, price) { db.prepare('UPDATE plans SET price = ? WHERE id = ?').run(price, id); },
  setPlanLimits(id, { data_limit_mb, down_kbps, up_kbps }) {
    db.prepare('UPDATE plans SET data_limit_mb = ?, down_kbps = ?, up_kbps = ? WHERE id = ?').run(data_limit_mb || null, down_kbps || null, up_kbps || null, id);
  },
  // RADIUS accounting reports a running total per session: keep the largest we've seen
  recordUsage(sessionId, code, bytes) {
    if (!sessionId || !code || !(bytes >= 0)) return;
    db.prepare(`INSERT INTO voucher_usage (session_id, code, bytes, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET bytes = MAX(bytes, excluded.bytes), updated_at = excluded.updated_at`).run(String(sessionId).slice(0, 120), normalizeCode(code), Math.round(bytes), new Date().toISOString());
  },
  dataUsed(code) { return db.prepare('SELECT COALESCE(SUM(bytes), 0) AS b FROM voucher_usage WHERE code = ?').get(normalizeCode(code)).b; },
  togglePlan(id) { db.prepare('UPDATE plans SET active = 1 - active WHERE id = ?').run(id); },

  // Makes a batch of vouchers (call inside a transaction)
  _makeBatch(plan, quantity, note, { createdBy = null, agentId = null, salePrice = null } = {}) {
    const batchId = db.prepare('INSERT INTO batches (plan_id, quantity, note, created_by, agent_id) VALUES (?, ?, ?, ?, ?)')
      .run(plan.id, quantity, note || null, createdBy, agentId).lastInsertRowid;
    const now = nowIso();
    const ins = agentId
      ? db.prepare('INSERT OR IGNORE INTO vouchers (code, plan_id, batch_id, agent_id, sale_price, sold, sold_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
      : db.prepare('INSERT OR IGNORE INTO vouchers (code, plan_id, batch_id) VALUES (?, ?, ?)');
    let made = 0;
    while (made < quantity) { if ((agentId ? ins.run(randomCode(), plan.id, batchId, agentId, salePrice, now) : ins.run(randomCode(), plan.id, batchId)).changes) made++; }
    return Number(batchId);
  },
  generateBatch(planId, quantity, note, createdBy) {
    const plan = api.getPlan(planId);
    if (!plan) throw new Error('Plan not found');
    quantity = Math.min(Math.max(parseInt(quantity, 10) || 0, 1), 500);
    db.exec('BEGIN');
    try { const id = api._makeBatch(plan, quantity, note, { createdBy }); db.exec('COMMIT'); return id; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  },

  listBatches() {
    return db.prepare(`
      SELECT b.*, p.name AS plan_name, p.price, u.name AS agent_name,
        (SELECT COUNT(*) FROM vouchers v WHERE v.batch_id = b.id AND v.first_used_at IS NOT NULL) AS used
      FROM batches b JOIN plans p ON p.id = b.plan_id LEFT JOIN users u ON u.id = b.agent_id ORDER BY b.id DESC`).all();
  },

  listVouchers({ status, q, batch, limit = 200 } = {}) {
    const where = []; const args = [];
    if (batch) { where.push('v.batch_id = ?'); args.push(batch); }
    if (q) { where.push('(v.code LIKE ? OR v.device_mac LIKE ?)'); args.push(`%${q.toUpperCase()}%`, `%${q.toUpperCase()}%`); }
    const now = nowIso();
    const statusSql = {
      revoked: 'v.revoked = 1',
      unused: 'v.revoked = 0 AND v.first_used_at IS NULL',
      expired: 'v.revoked = 0 AND v.first_used_at IS NOT NULL AND v.expires_at <= ?',
      active: 'v.revoked = 0 AND v.first_used_at IS NOT NULL AND v.expires_at > ?',
    }[status];
    if (statusSql) { where.push(statusSql); if (statusSql.includes('?')) args.push(now); }
    const rows = db.prepare(`
      SELECT v.*, p.name AS plan_name, p.price, p.duration_minutes
      FROM vouchers v JOIN plans p ON p.id = v.plan_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY v.id DESC LIMIT ${Math.min(Number(limit) || 200, 5000)}`).all(...args).map(decorate);
    return rows;
  },

  getVoucher(code) {
    return decorate(db.prepare(`
      SELECT v.*, p.name AS plan_name, p.duration_minutes, p.data_limit_mb, p.down_kbps, p.up_kbps
      FROM vouchers v JOIN plans p ON p.id = v.plan_id WHERE v.code = ?`).get(normalizeCode(code)));
  },

  /**
   * Redeem / re-authenticate a voucher from a device.
   * - First use starts the clock and locks the voucher to that device (MAC if known, else IP).
   * - The same device can log in again until it expires.
   */
  // dryRun: check the code would be accepted for this device, without starting it (used before handing
  // the customer to a router that will itself ask our RADIUS server, which then starts the clock)
  redeem(code, { mac, ip, dryRun = false, routerId = null } = {}) {
    // Device identifiers come from the router redirect / request; keep only sane values
    mac = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/.test(String(mac || '')) ? String(mac).toUpperCase().replace(/-/g, ':') : null;
    ip = /^[0-9A-Fa-f:.]{3,45}$/.test(String(ip || '')) ? String(ip) : null;
    const v = api.getVoucher(code);
    if (!v) return { ok: false, error: 'Invalid voucher code.' };
    if (v.status === 'revoked') return { ok: false, error: 'This voucher has been disabled.' };
    if (v.status === 'expired') return { ok: false, error: 'This voucher has expired.' };

    if (dryRun) {
      if (v.status === 'active' && (v.device_mac || v.device_ip) && !(v.device_mac ? (mac && mac === v.device_mac.toUpperCase()) : (ip && ip === v.device_ip)))
        return { ok: false, error: 'This voucher is already in use on another device.' };
      return { ok: true, firstUse: v.status === 'unused', voucher: v, dryRun: true };
    }
    if (v.status === 'unused') {
      const start = new Date();
      const expires = new Date(start.getTime() + v.duration_minutes * 60000);
      // Only the first of two simultaneous first-uses wins (WHERE first_used_at IS NULL)
      const r = db.prepare(`UPDATE vouchers SET first_used_at = ?, expires_at = ?, device_mac = ?, device_ip = ?,
                  sold = 1, sold_at = COALESCE(sold_at, ?), router_id = ? WHERE id = ? AND first_used_at IS NULL AND revoked = 0`)
        .run(start.toISOString(), expires.toISOString(), mac, ip, start.toISOString(), Number(routerId) || null, v.id);
      if (r.changes) return { ok: true, firstUse: true, voucher: api.getVoucher(code) };
      return api.redeem(code, { mac, ip, routerId });   // someone else just started it: re-check as active
    }

    // Active. After an admin "Reset device" nothing is bound: the next device takes it over.
    if (!v.device_mac && !v.device_ip) {
      db.prepare('UPDATE vouchers SET device_mac = ?, device_ip = ? WHERE id = ?').run(mac, ip, v.id);
      return { ok: true, firstUse: false, voucher: api.getVoucher(code) };
    }
    // Otherwise only the bound device may reuse it
    const sameDevice = v.device_mac ? (mac && mac === v.device_mac.toUpperCase()) : (ip && ip === v.device_ip);
    if (!sameDevice) return { ok: false, error: 'This voucher is already in use on another device.' };
    if (ip && ip !== v.device_ip) db.prepare('UPDATE vouchers SET device_ip = ? WHERE id = ?').run(ip, v.id);
    return { ok: true, firstUse: false, voucher: api.getVoucher(code) };
  },

  revoke(id) { db.prepare('UPDATE vouchers SET revoked = 1, revoked_at = ? WHERE id = ?').run(nowIso(), id); },
  restore(id) { db.prepare('UPDATE vouchers SET revoked = 0 WHERE id = ?').run(id); },
  markSold(id) { db.prepare('UPDATE vouchers SET sold = 1, sold_at = ? WHERE id = ? AND sold = 0').run(nowIso(), id); },
  resetDevice(id) { db.prepare('UPDATE vouchers SET device_mac = NULL, device_ip = NULL WHERE id = ?').run(id); },

  // ---------- settings ----------
  getSettings() {
    const out = {}; for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value; return out;
  },
  setSettings(obj) {
    const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(obj)) up.run(k, v == null ? '' : String(v));
  },

  // ---------- mobile money orders ----------
  createOrder({ planId, method, payerPhone, ip }) {
    const plan = api.getPlan(planId);
    if (!plan || !plan.active) throw new Error('Please choose a plan.');
    const token = crypto.randomBytes(18).toString('base64url');
    let ref;
    for (;;) {                                   // e.g. BH-7K3Q9
      ref = 'BH-' + Array.from({ length: 5 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
      if (!db.prepare('SELECT 1 FROM orders WHERE ref = ?').get(ref)) break;
    }
    db.prepare(`INSERT INTO orders (token, ref, plan_id, plan_name, amount, method, payer_phone, ip, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(token, ref, plan.id, plan.name, plan.price, method, payerPhone, ip || null, nowIso());
    return api.getOrderByToken(token);
  },
  getOrderByToken(token) {
    if (!token || typeof token !== 'string' || token.length > 64) return null;
    const o = db.prepare(`SELECT o.*, v.code AS voucher_code FROM orders o LEFT JOIN vouchers v ON v.id = o.voucher_id
                          WHERE o.token = ?`).get(token);
    return o || null;
  },
  getOrder(id) {
    return db.prepare(`SELECT o.*, v.code AS voucher_code FROM orders o LEFT JOIN vouchers v ON v.id = o.voucher_id WHERE o.id = ?`).get(id) || null;
  },
  submitTxn(token, txnId) {
    const o = api.getOrderByToken(token);
    if (!o) return { ok: false, error: 'Order not found.' };
    if (o.status !== 'awaiting_payment' && o.status !== 'rejected') return { ok: false, error: 'This payment has already been submitted.' };
    const clean = String(txnId || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9.\-]{4,40}$/.test(clean)) return { ok: false, error: 'Please enter the transaction ID exactly as it appears in your SMS.' };
    const dup = db.prepare('SELECT ref FROM orders WHERE method = ? AND txn_id = ? AND id != ?').get(o.method, clean, o.id);
    if (dup) return { ok: false, error: 'That transaction ID has already been used for another order.' };
    db.prepare(`UPDATE orders SET txn_id = ?, status = 'submitted', submitted_at = ?, reject_reason = NULL WHERE id = ?`)
      .run(clean, nowIso(), o.id);
    return { ok: true };
  },
  listOrders({ status, limit = 200 } = {}) {
    const where = status ? 'WHERE o.status = ?' : '';
    return db.prepare(`SELECT o.*, v.code AS voucher_code FROM orders o LEFT JOIN vouchers v ON v.id = o.voucher_id
      ${where} ORDER BY CASE o.status WHEN 'submitted' THEN 0 ELSE 1 END, o.id DESC LIMIT ${Math.min(limit, 1000)}`)
      .all(...(status ? [status] : []));
  },
  pendingOrderCount() { return db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status = 'submitted'`).get().n; },
  /** Approve: create a fresh voucher for the plan, mark it sold, attach it to the order. */
  approveOrder(id) {
    db.exec('BEGIN');
    try {
      const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      if (!o) throw new Error('Order not found');
      if (o.status !== 'submitted') throw new Error('Only submitted payments can be approved');
      const ins = db.prepare('INSERT OR IGNORE INTO vouchers (code, plan_id, sold, sold_at) VALUES (?, ?, 1, ?)');
      let res; do { res = ins.run(randomCode(), o.plan_id, nowIso()); } while (!res.changes);
      db.prepare(`UPDATE orders SET status = 'approved', voucher_id = ?, decided_at = ? WHERE id = ?`).run(res.lastInsertRowid, nowIso(), id);
      db.exec('COMMIT');
      return api.getOrder(id);
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
  rejectOrder(id, reason) {
    const r = db.prepare(`UPDATE orders SET status = 'rejected', reject_reason = ?, decided_at = ? WHERE id = ? AND status = 'submitted'`)
      .run(String(reason || '').slice(0, 200) || 'Payment could not be confirmed.', nowIso(), id);
    if (!r.changes) throw new Error('Only submitted payments can be rejected');
  },

  // ---------- announcements ----------
  createAnnouncement({ message, level, minutes }) {
    const msg = String(message || '').replace(/\r\n?/g, '\n').trim();
    if (!msg) throw new Error('Write a message first.');
    if (msg.length > 300) throw new Error('Keep the message under 300 characters.');
    const lvl = level === 'flash' ? 'flash' : 'banner';
    const now = new Date(); const mins = Number(minutes);
    const expires = mins > 0 ? new Date(now.getTime() + Math.min(mins, 60 * 24 * 30) * 60000).toISOString() : null;
    const r = db.prepare('INSERT INTO announcements (message, level, created_at, expires_at) VALUES (?, ?, ?, ?)').run(msg, lvl, now.toISOString(), expires);
    return Number(r.lastInsertRowid);
  },
  activeAnnouncements() {
    return db.prepare(`SELECT id, message, level, created_at, expires_at FROM announcements
      WHERE ended_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY id DESC LIMIT 5`).all(nowIso());
  },
  listAnnouncements(limit = 30) {
    return db.prepare(`SELECT * FROM announcements ORDER BY id DESC LIMIT ${Math.min(Number(limit) || 30, 200)}`).all()
      .map(a => ({ ...a, active: !a.ended_at && (!a.expires_at || a.expires_at > nowIso()) }));
  },
  endAnnouncement(id) { db.prepare('UPDATE announcements SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(nowIso(), id); },

  // ---------- staff & agents ----------
  listUsers(role) { return db.prepare(`SELECT * FROM users ${role ? 'WHERE role = ?' : ''} ORDER BY active DESC, name`).all(...(role ? [role] : [])); },
  getUser(id) { return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null; },
  getUserByUsername(u) { return db.prepare('SELECT * FROM users WHERE username = ?').get(String(u || '').trim().toLowerCase()) || null; },
  createUser({ role, name, username, pwHash, phone, commission }) {
    return Number(db.prepare('INSERT INTO users (role, name, username, pw_hash, phone, commission, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(role, name, username, pwHash, phone || null, Number(commission) || 0, nowIso()).lastInsertRowid);
  },
  updateUser(id, fields) {
    const allowed = ['name', 'phone', 'commission', 'active', 'pw_hash'];
    const keys = Object.keys(fields).filter(k => allowed.includes(k)); if (!keys.length) return;
    db.prepare(`UPDATE users SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map(k => fields[k]), id);
  },
  // Agent money: top up / correct balance
  agentCredit(agentId, amount, kind, note, byName) {
    db.exec('BEGIN');
    try {
      const a = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'agent'").get(agentId);
      if (!a) throw new Error('Agent not found.');
      if (a.balance + amount < -0.005) throw new Error('That would make the balance negative.');
      db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(amount, agentId);
      db.prepare('INSERT INTO agent_ledger (agent_id, kind, amount, note, by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(agentId, kind, amount, note || null, byName || null, nowIso());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
  // Agent buys vouchers from their balance at the plan price minus their commission
  agentBuy(agentId, planId, quantity) {
    quantity = parseInt(quantity, 10);
    if (!(quantity >= 1 && quantity <= 200)) throw new Error('Choose between 1 and 200 vouchers.');
    db.exec('BEGIN');
    try {
      const a = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'agent' AND active = 1").get(agentId);
      if (!a) throw new Error('Account not active.');
      const plan = api.getPlan(planId); if (!plan || !plan.active) throw new Error('Please choose a plan.');
      const unit = Math.round(plan.price * (1 - a.commission / 100) * 100) / 100;
      const cost = Math.round(unit * quantity * 100) / 100;
      if (cost > a.balance + 0.005) throw new Error(`Not enough balance. ${quantity} × ${plan.name} costs ${cost}; you have ${Math.round(a.balance * 100) / 100}.`);
      const batchId = api._makeBatch(plan, quantity, `Agent: ${a.name}`, { createdBy: 'agent:' + a.username, agentId, salePrice: unit });
      db.prepare('UPDATE users SET balance = balance - ? WHERE id = ?').run(cost, agentId);
      db.prepare('INSERT INTO agent_ledger (agent_id, kind, amount, batch_id, note, by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(agentId, 'purchase', -cost, batchId, `${quantity} × ${plan.name} @ ${unit}`, a.name, nowIso());
      db.exec('COMMIT');
      return { batchId, cost, unit };
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
  agentLedger(agentId, limit = 100) { return db.prepare(`SELECT * FROM agent_ledger WHERE agent_id = ? ORDER BY id DESC LIMIT ${Math.min(limit, 1000)}`).all(agentId); },
  agentBatches(agentId) {
    return db.prepare(`SELECT b.*, p.name AS plan_name,
      (SELECT COUNT(*) FROM vouchers v WHERE v.batch_id = b.id AND v.first_used_at IS NOT NULL) AS used
      FROM batches b JOIN plans p ON p.id = b.plan_id WHERE b.agent_id = ? ORDER BY b.id DESC LIMIT 100`).all(agentId);
  },
  agentSummary() {
    const month = nowIso().slice(0, 7), today = nowIso().slice(0, 10);
    return db.prepare(`SELECT u.*,
      (SELECT COALESCE(SUM(-amount),0) FROM agent_ledger l WHERE l.agent_id = u.id AND l.kind = 'purchase' AND substr(l.created_at,1,10) = ?) AS spent_today,
      (SELECT COALESCE(SUM(-amount),0) FROM agent_ledger l WHERE l.agent_id = u.id AND l.kind = 'purchase' AND substr(l.created_at,1,7) = ?) AS spent_month,
      (SELECT COUNT(*) FROM vouchers v WHERE v.agent_id = u.id) AS vouchers,
      (SELECT COUNT(*) FROM vouchers v WHERE v.agent_id = u.id AND v.first_used_at IS NOT NULL) AS used
      FROM users u WHERE u.role = 'agent' ORDER BY u.active DESC, u.name`).all(today, month);
  },

  // ---------- routers ----------
  listRouters() { return db.prepare('SELECT * FROM routers ORDER BY active DESC, name').all(); },
  getRouter(id) { return db.prepare('SELECT * FROM routers WHERE id = ?').get(Number(id)) || null; },
  createRouter({ name, location, type, cfg = '{}', nas_id = null, notes = null }) {
    return Number(db.prepare('INSERT INTO routers (name, location, type, cfg, nas_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(name, location || null, type, cfg, nas_id, notes || null, nowIso()).lastInsertRowid);
  },
  updateRouter(id, fields) {
    const allowed = ['name', 'location', 'type', 'cfg', 'nas_id', 'notes', 'active'];
    const keys = Object.keys(fields).filter(k => allowed.includes(k)); if (!keys.length) return;
    db.prepare(`UPDATE routers SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map(k => fields[k]), Number(id));
  },
  deleteRouter(id) { db.prepare('DELETE FROM routers WHERE id = ?').run(Number(id)); },
  routerBySyncToken(token) { return token && /^[A-Za-z0-9_-]{20,60}$/.test(token) ? db.prepare('SELECT * FROM routers WHERE sync_token = ?').get(token) || null : null; },
  setRouterSync(id, fields) {
    const allowed = ['sync_token', 'sync_cursor', 'sync_at', 'sync_info'];
    const keys = Object.keys(fields).filter(k => allowed.includes(k)); if (!keys.length) return;
    db.prepare(`UPDATE routers SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map(k => fields[k]), Number(id));
  },
  // Codes a router should hold: not disabled, not finished, newer than what it already has
  vouchersForRouter(afterId, limit = 400) {
    return db.prepare(`SELECT v.*, p.name AS plan_name, p.duration_minutes, p.data_limit_mb, p.down_kbps, p.up_kbps
      FROM vouchers v JOIN plans p ON p.id = v.plan_id
      WHERE v.id > ? AND v.revoked = 0 AND (v.expires_at IS NULL OR v.expires_at > ?) ORDER BY v.id LIMIT ?`).all(afterId, nowIso(), limit).map(decorate);
  },
  maxVoucherId() { return db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM vouchers').get().m; },
  // Codes that stopped working since a time: their time ran out, or someone disabled them
  vouchersEndedSince(since) {
    return db.prepare(`SELECT code FROM vouchers WHERE (expires_at > ? AND expires_at <= ?) OR (revoked = 1 AND revoked_at > ?) LIMIT 2000`).all(since, nowIso(), since).map(r => r.code);
  },
  touchRouter(id, event) { db.prepare('UPDATE routers SET last_seen_at = ?, last_event = ? WHERE id = ?').run(nowIso(), String(event || '').slice(0, 200), Number(id)); },

  // ---------- activity log ----------
  logActivity(actor, action, detail, ip) {
    db.prepare('INSERT INTO activity (at, actor, action, detail, ip) VALUES (?, ?, ?, ?, ?)').run(nowIso(), String(actor).slice(0, 60), String(action).slice(0, 60), detail ? String(detail).slice(0, 300) : null, ip || null);
  },
  listActivity({ actor, limit = 300 } = {}) {
    return db.prepare(`SELECT * FROM activity ${actor ? 'WHERE actor = ?' : ''} ORDER BY id DESC LIMIT ${Math.min(Number(limit) || 300, 2000)}`).all(...(actor ? [actor] : []));
  },
  activityActors() { return db.prepare('SELECT DISTINCT actor FROM activity ORDER BY actor').all().map(r => r.actor); },
  countBatchesBy(createdBy, sinceIso) { return db.prepare('SELECT COALESCE(SUM(quantity),0) AS n FROM batches WHERE created_by = ? AND created_at >= ?').get(createdBy, sinceIso.replace('T', ' ').slice(0, 19)).n; },

  stats() {
    const all = db.prepare('SELECT v.*, COALESCE(v.sale_price, p.price) AS price FROM vouchers v JOIN plans p ON p.id = v.plan_id').all().map(decorate);
    const count = s => all.filter(v => v.status === s).length;
    const today = new Date().toISOString().slice(0, 10);
    const soldRows = all.filter(v => v.sold);
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      days.push({ day: d, revenue: soldRows.filter(v => (v.sold_at || '').startsWith(d)).reduce((a, v) => a + v.price, 0) });
    }
    return {
      total: all.length, unused: all.filter(v => v.status === 'unused' && !v.sold).length, active: count('active'),
      expired: count('expired'), revoked: count('revoked'),
      revenue: soldRows.reduce((a, v) => a + v.price, 0),
      revenueToday: soldRows.filter(v => (v.sold_at || '').startsWith(today)).reduce((a, v) => a + v.price, 0),
      soldToday: soldRows.filter(v => (v.sold_at || '').startsWith(today)).length,
      days,
    };
  },
};

module.exports = api;
