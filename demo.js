// The public demo site at /demo/: a made-up business with realistic sample data, so people can look around
// before signing up. Visitors can open every page but can't change anything (see server.js).
// The sample data is rebuilt once a day so "today" always has sales.
const crypto = require('node:crypto');
const platform = require('./platform');
const tenant = require('./tenant');
const dbm = require('./db');
const { hashPassword } = require('./auth');

const SLUG = 'demo';
const NAME = 'Seaside Café WiFi';
const isDemo = slug => slug === SLUG;

function ensureClient() {
  let c = platform.get(SLUG);
  if (!c) {
    platform.pdb.prepare(`INSERT INTO clients (slug, business, contact_name, phone, email, pw_hash, plan, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(SLUG, NAME, 'Demo', '', null, hashPassword(crypto.randomBytes(24).toString('hex')), 'pro', new Date().toISOString());
    c = platform.get(SLUG);
  }
  if (c.status !== 'active' || !c.expires_at || c.expires_at < '2090') {
    platform.pdb.prepare(`UPDATE clients SET status = 'active', plan = 'pro', expires_at = '2099-12-31T00:00:00.000Z', approved_at = COALESCE(approved_at, ?), api_key = COALESCE(api_key, ?) WHERE id = ?`)
      .run(new Date().toISOString(), crypto.randomBytes(18).toString('base64url'), c.id);
    c = platform.get(SLUG);
  }
  return c;
}

const iso = d => d.toISOString();
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = a => a[Math.floor(Math.random() * a.length)];
// a time on day `daysAgo` between 8:00 and 21:00 UTC, never in the future
function at(daysAgo, now = Date.now()) {
  const d = new Date(now - daysAgo * 86400e3); d.setUTCHours(rand(8, 20), rand(0, 59), rand(0, 59), 0);
  return d.getTime() > now ? new Date(now - rand(5, 180) * 60e3) : d;
}

function seed() {
  const c = ensureClient();
  const t = { slug: c.slug, base: '/' + c.slug, main: false, record: c, features: platform.featuresFor(c) };
  return tenant.run(t, () => {
    const db = dbm.db, api = dbm;
    {
      for (const tb of ['agent_ledger', 'orders', 'vouchers', 'batches', 'users', 'activity', 'announcements', 'routers']) db.exec(`DELETE FROM ${tb}`);
      api.setSettings({ brand_name: NAME, mtn_enabled: '1', mtn_number: '0000000000', mtn_name: 'Seaside Café', orange_enabled: '1', orange_number: '0000000000', orange_name: 'Seaside Café' });
      // plans
      const want = [['1 Hour', 60, 25], ['1 Day', 1440, 100], ['1 Week', 10080, 500], ['1 Month', 43200, 1500]];
      const have = api.listPlans(true);
      const plans = want.map(([name, mins, price]) => have.find(p => p.duration_minutes === mins) || api.getPlan(Number(api.createPlan({ name, duration_minutes: mins, price }).lastInsertRowid)));
      for (const p of plans) db.prepare('UPDATE plans SET active = 1 WHERE id = ?').run(p.id);
      // team
      const cashier = api.createUser({ role: 'cashier', name: 'Mary Kollie', username: 'mary', pwHash: hashPassword(crypto.randomBytes(16).toString('hex')), phone: '0880000001' });
      const agent = api.createUser({ role: 'agent', name: 'Kpana Corner Shop', username: 'kpana', pwHash: hashPassword(crypto.randomBytes(16).toString('hex')), phone: '0770000002', commission: 10 });
      api.agentCredit(agent, 5000, 'topup', 'Cash top-up', 'admin');
      // vouchers: printed batches, most of them sold over the last two weeks
      const now = Date.now();
      const mk = (planIdx, qty, daysAgo, by, note) => {
        const p = plans[planIdx]; const id = api.generateBatch(p.id, qty, note, by);
        db.prepare('UPDATE batches SET created_at = ? WHERE id = ?').run(iso(at(daysAgo, now)).replace('T', ' ').slice(0, 19), id);
        return { id, p };
      };
      const batches = [mk(0, 60, 14, 'admin', 'Counter cards'), mk(1, 50, 12, 'admin', 'Daily passes'), mk(2, 20, 10, 'cashier:mary', 'Weekly'), mk(3, 10, 9, 'admin', 'Monthly regulars'), mk(1, 20, 2, 'cashier:mary', 'Weekend top-up')];
      const upd = db.prepare('UPDATE vouchers SET sold = 1, sold_at = ?, sale_price = ?, first_used_at = ?, expires_at = ?, device_mac = ? WHERE id = ?');
      const mac = () => Array.from({ length: 6 }, () => rand(0, 255).toString(16).padStart(2, '0')).join(':').toUpperCase();
      for (const { id, p } of batches) {
        const vs = db.prepare('SELECT id FROM vouchers WHERE batch_id = ? ORDER BY id').all(id);
        const sellShare = p.duration_minutes >= 43200 ? 0.6 : 0.75;
        vs.forEach((v, i) => {
          if (i >= Math.floor(vs.length * sellShare)) return;
          // spread sales; about one in six on today so the dashboard looks alive
          const daysAgo = Math.random() < 0.16 ? 0 : rand(0, 13);
          const sold = at(daysAgo, now);
          const used = Math.random() < 0.9 ? new Date(Math.min(now - 60e3, sold.getTime() + rand(1, 40) * 60e3)) : null;
          upd.run(iso(sold), p.price, used && iso(used), used && iso(new Date(used.getTime() + p.duration_minutes * 60e3)), used && mac(), v.id);
        });
      }
      // reseller bought some vouchers
      const plan1d = plans[1];
      try { api.agentBuy(agent, plan1d.id, 10); } catch {}
      // mobile money orders: two waiting for the owner to check, a few done
      const order = (planIdx, method, phone, txn, status, daysAgo) => {
        const p = plans[planIdx]; const created = iso(at(daysAgo, now));
        const ref = 'DM' + crypto.randomBytes(3).toString('hex').toUpperCase();
        db.prepare(`INSERT INTO orders (token, ref, plan_id, plan_name, amount, method, payer_phone, txn_id, status, created_at, submitted_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(crypto.randomBytes(16).toString('hex'), ref, p.id, p.name, p.price, method, phone, txn, status, created, created, status === 'submitted' ? null : created);
      };
      order(1, 'mtn', '0880000011', 'MP' + rand(1e7, 9e7), 'submitted', 0);
      order(2, 'orange', '0770000012', 'OM' + rand(1e7, 9e7), 'submitted', 0);
      order(0, 'mtn', '0880000013', 'MP' + rand(1e7, 9e7), 'approved', 1);
      order(1, 'orange', '0770000014', 'OM' + rand(1e7, 9e7), 'approved', 3);
      order(0, 'mtn', '0880000015', 'MP' + rand(1e7, 9e7), 'rejected', 4);
      db.prepare("UPDATE orders SET reject_reason = 'Payment not received' WHERE status = 'rejected'").run();
      // announcement, router, activity
      api.createAnnouncement({ message: 'Happy hour: 1-day passes at the counter from 5 to 7 pm!', level: 'banner', minutes: 0 });
      // three branches; vouchers that were used are spread over them, more at the busiest one
      const rts = [['Front counter', 'Seaside Café, Broad Street', 'demo-1', 5], ['Lobby access point', 'Sinkor Guesthouse', 'demo-2', 3], ['Market stall', 'Red Light Market', 'demo-3', 2]]
        .map(([name, location, nas_id, w]) => ({ id: api.createRouter({ name, location, type: 'mikrotik', cfg: '{}', nas_id, notes: 'Sample router' }), w }));
      const pick = () => { let x = Math.random() * 10; for (const r of rts) { if ((x -= r.w) < 0) return r.id; } return rts[0].id; };
      const setR = db.prepare('UPDATE vouchers SET router_id = ? WHERE id = ?');
      for (const v of db.prepare('SELECT id FROM vouchers WHERE first_used_at IS NOT NULL').all()) setR.run(pick(), v.id);
      const log = db.prepare('INSERT INTO activity (at, actor, action, detail) VALUES (?, ?, ?, ?)');
      [['admin', 'Generated vouchers', '60 × 1 Hour', 14], ['admin', 'Generated vouchers', '50 × 1 Day', 12], ['cashier:mary', 'Generated vouchers', '20 × 1 Week', 10],
       ['admin', 'Topped up reseller', 'Kpana Corner Shop, LRD 5,000', 8], ['agent:kpana', 'Bought vouchers', '10 × 1 Day', 5], ['admin', 'Approved MoMo order', '1 Hour, LRD 25', 1],
       ['cashier:mary', 'Generated vouchers', '20 × 1 Day', 2], ['admin', 'Posted announcement', 'Happy hour', 0]]
        .forEach(([who, a, d, ago]) => log.run(iso(at(ago, now)), who, a, d));
      api.setSettings({ demo_seeded_on: new Date().toISOString().slice(0, 10) });
    }
  });
}

// Rebuild the sample data when the day changes (or after a restore wiped it)
let seededOn = '';
function ensureFresh() {
  const today = new Date().toISOString().slice(0, 10);
  if (seededOn === today) return;
  const c = ensureClient();
  const t = { slug: c.slug, base: '/' + c.slug, main: false, record: c, features: platform.featuresFor(c) };
  const s = tenant.run(t, () => dbm.getSettings());
  if (s.demo_seeded_on !== today) seed();
  seededOn = today;
}
const reset = () => { seededOn = ''; };

module.exports = { SLUG, NAME, isDemo, ensureFresh, reset, seed };
