// Database layer — uses Node's built-in SQLite (Node 22.5+), no npm packages needed.
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'vouchers.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);

db.exec(`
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
`);

// Seed some starter plans on first run
if (db.prepare('SELECT COUNT(*) AS n FROM plans').get().n === 0) {
  const ins = db.prepare('INSERT INTO plans (name, duration_minutes, price) VALUES (?, ?, ?)');
  ins.run('1 Hour', 60, 20);
  ins.run('1 Day', 1440, 50);
  ins.run('1 Week', 10080, 250);
  ins.run('1 Month', 43200, 800);
}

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
  db,
  normalizeCode,

  listPlans(all = false) {
    return db.prepare(`SELECT * FROM plans ${all ? '' : 'WHERE active = 1'} ORDER BY duration_minutes`).all();
  },
  getPlan(id) { return db.prepare('SELECT * FROM plans WHERE id = ?').get(id); },
  createPlan({ name, duration_minutes, price, data_limit_mb }) {
    return db.prepare('INSERT INTO plans (name, duration_minutes, price, data_limit_mb) VALUES (?, ?, ?, ?)')
      .run(name, duration_minutes, price, data_limit_mb || null);
  },
  togglePlan(id) { db.prepare('UPDATE plans SET active = 1 - active WHERE id = ?').run(id); },

  generateBatch(planId, quantity, note) {
    const plan = api.getPlan(planId);
    if (!plan) throw new Error('Plan not found');
    quantity = Math.min(Math.max(parseInt(quantity, 10) || 0, 1), 500);
    db.exec('BEGIN');
    try {
      const batchId = db.prepare('INSERT INTO batches (plan_id, quantity, note) VALUES (?, ?, ?)')
        .run(planId, quantity, note || null).lastInsertRowid;
      const ins = db.prepare('INSERT OR IGNORE INTO vouchers (code, plan_id, batch_id) VALUES (?, ?, ?)');
      let made = 0;
      while (made < quantity) { if (ins.run(randomCode(), planId, batchId).changes) made++; }
      db.exec('COMMIT');
      return Number(batchId);
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  },

  listBatches() {
    return db.prepare(`
      SELECT b.*, p.name AS plan_name, p.price,
        (SELECT COUNT(*) FROM vouchers v WHERE v.batch_id = b.id AND v.first_used_at IS NOT NULL) AS used
      FROM batches b JOIN plans p ON p.id = b.plan_id ORDER BY b.id DESC`).all();
  },

  listVouchers({ status, q, batch, limit = 200 } = {}) {
    const where = []; const args = [];
    if (batch) { where.push('v.batch_id = ?'); args.push(batch); }
    if (q) { where.push('(v.code LIKE ? OR v.device_mac LIKE ?)'); args.push(`%${q.toUpperCase()}%`, `%${q}%`); }
    const rows = db.prepare(`
      SELECT v.*, p.name AS plan_name, p.price, p.duration_minutes
      FROM vouchers v JOIN plans p ON p.id = v.plan_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY v.id DESC LIMIT ${Math.min(limit, 5000)}`).all(...args).map(decorate);
    return status ? rows.filter(r => r.status === status) : rows;
  },

  getVoucher(code) {
    return decorate(db.prepare(`
      SELECT v.*, p.name AS plan_name, p.duration_minutes, p.data_limit_mb
      FROM vouchers v JOIN plans p ON p.id = v.plan_id WHERE v.code = ?`).get(normalizeCode(code)));
  },

  /**
   * Redeem / re-authenticate a voucher from a device.
   * - First use starts the clock and locks the voucher to that device (MAC if known, else IP).
   * - The same device can log in again until it expires.
   */
  redeem(code, { mac, ip } = {}) {
    const v = api.getVoucher(code);
    if (!v) return { ok: false, error: 'Invalid voucher code.' };
    if (v.status === 'revoked') return { ok: false, error: 'This voucher has been disabled.' };
    if (v.status === 'expired') return { ok: false, error: 'This voucher has expired.' };

    if (v.status === 'unused') {
      const start = new Date();
      const expires = new Date(start.getTime() + v.duration_minutes * 60000);
      db.prepare(`UPDATE vouchers SET first_used_at = ?, expires_at = ?, device_mac = ?, device_ip = ?,
                  sold = 1, sold_at = COALESCE(sold_at, ?) WHERE id = ?`)
        .run(start.toISOString(), expires.toISOString(), mac || null, ip || null, start.toISOString(), v.id);
      return { ok: true, firstUse: true, voucher: api.getVoucher(code) };
    }

    // active: only the bound device may reuse it
    const sameDevice = v.device_mac ? (mac && mac.toLowerCase() === v.device_mac.toLowerCase()) : (ip && ip === v.device_ip);
    if (!sameDevice) return { ok: false, error: 'This voucher is already in use on another device.' };
    if (ip && ip !== v.device_ip) db.prepare('UPDATE vouchers SET device_ip = ? WHERE id = ?').run(ip, v.id);
    return { ok: true, firstUse: false, voucher: api.getVoucher(code) };
  },

  revoke(id) { db.prepare('UPDATE vouchers SET revoked = 1 WHERE id = ?').run(id); },
  restore(id) { db.prepare('UPDATE vouchers SET revoked = 0 WHERE id = ?').run(id); },
  markSold(id) { db.prepare('UPDATE vouchers SET sold = 1, sold_at = ? WHERE id = ? AND sold = 0').run(nowIso(), id); },
  resetDevice(id) { db.prepare('UPDATE vouchers SET device_mac = NULL, device_ip = NULL WHERE id = ?').run(id); },

  stats() {
    const all = db.prepare('SELECT v.*, p.price FROM vouchers v JOIN plans p ON p.id = v.plan_id').all().map(decorate);
    const count = s => all.filter(v => v.status === s).length;
    const today = new Date().toISOString().slice(0, 10);
    const soldRows = all.filter(v => v.sold);
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      days.push({ day: d, revenue: soldRows.filter(v => (v.sold_at || '').startsWith(d)).reduce((a, v) => a + v.price, 0) });
    }
    return {
      total: all.length, unused: count('unused'), active: count('active'),
      expired: count('expired'), revoked: count('revoked'),
      revenue: soldRows.reduce((a, v) => a + v.price, 0),
      revenueToday: soldRows.filter(v => (v.sold_at || '').startsWith(today)).reduce((a, v) => a + v.price, 0),
      soldToday: soldRows.filter(v => (v.sold_at || '').startsWith(today)).length,
      days,
    };
  },
};

module.exports = api;
