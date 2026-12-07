// Backup and restore of ALL data: the Blue Hub site, the platform (clients, billing, messages) and every client site.
// A backup is one gzip file holding a consistent copy (VACUUM INTO) of each SQLite database.
// Restore copies the rows back into the open databases table by table, so nothing needs restarting.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const dbm = require('./db');
const platform = require('./platform');
const tenant = require('./tenant');

const MAGIC = 'bluehub-backup';
const tmpFile = () => path.join(os.tmpdir(), `bh-${process.pid}-${crypto.randomBytes(6).toString('hex')}.db`);

function snapshot(conn) {
  const f = tmpFile();
  try { conn.exec(`VACUUM INTO '${f}'`); return fs.readFileSync(f); } finally { try { fs.unlinkSync(f); } catch {} }
}
const tenantSlugs = () => { try { return fs.readdirSync(dbm.TENANT_DIR).filter(f => f.endsWith('.db')).map(f => f.slice(0, -3)).filter(tenant.validSlug); } catch { return []; } };

function create() {
  const files = { 'main.db': snapshot(dbm.mainConn), 'platform.db': snapshot(platform.pdb) };
  const known = new Set(platform.list().map(c => c.slug));
  for (const slug of tenantSlugs()) if (known.has(slug)) files[`tenants/${slug}.db`] = snapshot(dbm.tenantConn(slug, platform.get(slug)));
  const doc = { app: MAGIC, version: 1, created_at: new Date().toISOString(),
    clients: known.size, files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.toString('base64')])) };
  return zlib.gzipSync(Buffer.from(JSON.stringify(doc)), { level: 9 });
}

function parse(buf) {
  let doc;
  try { doc = JSON.parse((buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf).toString('utf8')); }
  catch { throw new Error('That file is not a Blue Hub backup.'); }
  if (!doc || doc.app !== MAGIC || !doc.files || !doc.files['platform.db'] || !doc.files['main.db']) throw new Error('That file is not a Blue Hub backup.');
  for (const k of Object.keys(doc.files)) if (!/^(main|platform)\.db$|^tenants\/[a-z0-9-]+\.db$/.test(k)) throw new Error('The backup file is damaged.');
  return doc;
}

// Replace every table's rows in `conn` with the rows from the backup database file.
function copyInto(conn, b64) {
  const f = tmpFile(); fs.writeFileSync(f, Buffer.from(b64, 'base64'));
  try {
    const check = new DatabaseSync(f, { readOnly: true }); try { check.prepare('SELECT count(*) FROM sqlite_master').get(); } finally { check.close(); }
    conn.exec(`ATTACH DATABASE '${f}' AS bk`);
    try {
      const tables = conn.prepare("SELECT name FROM bk.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
      const mine = new Set(conn.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name));
      const fk = conn.prepare('PRAGMA foreign_keys').get().foreign_keys; conn.exec('PRAGMA foreign_keys = OFF');
      conn.exec('BEGIN');
      try {
        for (const t of mine) conn.exec(`DELETE FROM main."${t}"`);
        for (const t of tables) {
          if (!mine.has(t)) continue;
          const have = new Set(conn.prepare(`PRAGMA main.table_info("${t}")`).all().map(c => c.name));
          const cols = conn.prepare(`PRAGMA bk.table_info("${t}")`).all().map(c => c.name).filter(c => have.has(c)).map(c => `"${c}"`).join(', ');
          if (cols) conn.exec(`INSERT INTO main."${t}" (${cols}) SELECT ${cols} FROM bk."${t}"`);
        }
        conn.exec('COMMIT');
      } catch (e) { conn.exec('ROLLBACK'); throw e; } finally { if (fk) conn.exec('PRAGMA foreign_keys = ON'); }
    } finally { conn.exec('DETACH DATABASE bk'); }
  } finally { try { fs.unlinkSync(f); } catch {} }
}

function restore(buf) {
  const doc = parse(buf);
  copyInto(platform.pdb, doc.files['platform.db']);
  copyInto(dbm.mainConn, doc.files['main.db']);
  const keep = new Set();
  for (const [k, v] of Object.entries(doc.files)) {
    const m = k.match(/^tenants\/([a-z0-9-]+)\.db$/); if (!m) continue;
    keep.add(m[1]); copyInto(dbm.tenantConn(m[1], platform.get(m[1])), v);
  }
  // Client sites that aren't in the backup would otherwise reappear if someone signs up with the same name later
  for (const slug of tenantSlugs()) if (!keep.has(slug)) dbm.deleteTenantData(slug);
  return { created_at: doc.created_at, clients: platform.list().length, sites: keep.size };
}

module.exports = { create, restore, parse };
