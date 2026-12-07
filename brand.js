// Branding: business name, currency, contact, theme colours and uploaded images.
// Defaults come from environment variables (so a new client copy can be preset at deploy time);
// anything saved on the admin Branding page overrides them.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('./db');
const tenant = require('./tenant');

const ENV_DEFAULTS = {
  name: process.env.BRAND_NAME || 'Blue Hub',
  currency: process.env.CURRENCY || 'LRD',
  contact_local: process.env.CONTACT_PHONE || '0555589512',
  contact_intl: process.env.CONTACT_PHONE_INTL || '231880220132',
  primary: process.env.THEME_PRIMARY || '#020560',
  accent: process.env.THEME_ACCENT || '#ffcc00',
};
const ORIGINAL = { primary: '#020560', accent: '#ffcc00' };   // the colours the stylesheet is written in

// Uploaded images and the built-in files used when nothing has been uploaded
const ASSETS = {
  'logo.png': { file: 'logo.png', mime: 'image/png' },
  'icon-192.png': { file: 'icon-192.png', mime: 'image/png' },
  'icon-512.png': { file: 'icon-512.png', mime: 'image/png' },
  'icon-maskable-512.png': { file: 'icon-maskable-512.png', mime: 'image/png' },
  'apple-touch-icon.png': { file: 'apple-touch-icon.png', mime: 'image/png' },
  'qr-logo.png': { file: 'qr-logo.png', mime: 'image/png' },
  'bg.jpg': { file: 'bg-beach.jpg', mime: 'image/jpeg' },
};
// Ready-made backgrounds (public/wallpapers): every plan can pick one
const WALLPAPERS = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'wallpapers', 'wallpapers.json'), 'utf8')); } catch { return []; } })();
const wallpaperOk = id => WALLPAPERS.some(w => w.id === id);
const LOGO_SET = ['logo.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'qr-logo.png'];

const HEX = /^#[0-9a-f]{6}$/i;
// Each site's branding is cached until it changes
const cache = new Map();

// Defaults: Blue Hub uses the env variables; a client site starts from its sign-up details
function defaultsFor(t) {
  if (t.main) return ENV_DEFAULTS;
  const r = t.record || {};
  const intl = String(r.phone || '').replace(/\D/g, '').replace(/^0/, '231');
  return { name: r.business || 'WiFi', currency: 'LRD', contact_local: r.phone || '', contact_intl: intl, primary: ORIGINAL.primary, accent: ORIGINAL.accent };
}

function load() {
  const t = tenant.ctx(); const D = defaultsFor(t);
  const s = db.getSettings();
  const colours = tenant.has('custom_colours');
  const pick = (k, d) => (s['brand_' + k] != null && s['brand_' + k] !== '' ? s['brand_' + k] : d);
  const current = {
    name: pick('name', D.name),
    currency: pick('currency', D.currency),
    contact_local: pick('contact_local', D.contact_local),
    contact_intl: pick('contact_intl', D.contact_intl),
    primary: colours && HEX.test(pick('primary', '')) ? pick('primary').toLowerCase() : D.primary.toLowerCase(),
    accent: colours && HEX.test(pick('accent', '')) ? pick('accent').toLowerCase() : D.accent.toLowerCase(),
    assetsVersion: (s.brand_assets_version || '0') + (tenant.has('custom_logo') ? '' : 'd') + (s.brand_wallpaper ? '-' + s.brand_wallpaper : ''),
    wallpaper: wallpaperOk(s.brand_wallpaper) ? s.brand_wallpaper : '',
  };
  current.version = crypto.createHash('md5').update(JSON.stringify(current)).digest('hex').slice(0, 8);
  cache.set(t.slug, { current, css: null, featKey: featKey() });
  return current;
}
const featKey = () => (tenant.has('custom_colours') ? 'c' : '') + (tenant.has('custom_logo') ? 'l' : '');
function state() { const e = cache.get(tenant.slug()); if (e && e.featKey === featKey()) return e; load(); return cache.get(tenant.slug()); }
const get = () => state().current;

// ---------- colour helpers ----------
const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
  return [h, s, l];
}
function hslToHex(h, s, l) {
  const f = n => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return rgbToHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}
function luminance(hex) {
  return hexToRgb(hex).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; })
    .reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };

// Colour readability checks shown on the Branding page
function checkColours(primary, accent) {
  const warnings = [];
  if (contrast('#ffffff', primary) < 4.5) warnings.push('White text on the main colour is hard to read. Pick a darker main colour.');
  if (contrast(primary, accent) < 4.5) warnings.push('Button text (main colour) on the accent colour is hard to read. Pick a lighter accent, or a darker main colour.');
  return warnings;
}

// ---------- themed stylesheet ----------
// The stylesheet is written in Blue Hub's navy/yellow; for other colours we swap them, plus
// the tints derived from them, keeping each tint's lightness so contrast stays the same.
const PRIMARY_TINTS = { '#1a3fb0': [.74, .40], '#1b3f86': [.66, .32], '#aeb3e0': [.5, .78], '#b9bde8': [.55, .82], '#c9cdf3': [.6, .87], '#c9d0f5': [.6, .87],
  '#e6e8ff': [.8, .95], '#8a8db8': [.3, .63], '#6b6f99': [.2, .51], '#4a4f80': [.27, .40], '#1d2470': [.6, .28], '#33407a': [.4, .34] };
const ACCENT_TINTS = { '#ffe27a': [1, .74], '#c99a00': [1, .39] };
function themedCss() {
  const st = state(); if (st.css) return st.css;
  const b = st.current;
  let css = fs.readFileSync(path.join(__dirname, 'public', 'style.css'), 'utf8');
  css = css.replace(/url\("\/static\/bg-beach\.jpg"\)/g, `url("/brand/bg.jpg?v=${b.assetsVersion}")`);
  if (b.primary !== ORIGINAL.primary || b.accent !== ORIGINAL.accent) {
    const [ph, ps] = rgbToHsl(hexToRgb(b.primary)); const [ah, as] = rgbToHsl(hexToRgb(b.accent));
    const [pr, pg, pb] = hexToRgb(b.primary), [ar, ag, ab] = hexToRgb(b.accent);
    const map = { '#020560': b.primary, '#ffcc00': b.accent };
    for (const [hex, [sat, l]] of Object.entries(PRIMARY_TINTS)) map[hex] = hslToHex(ph, Math.min(ps, sat), l);
    for (const [hex, [sat, l]] of Object.entries(ACCENT_TINTS)) map[hex] = hslToHex(ah, Math.min(as, sat), l);
    css = css.replace(/#[0-9a-f]{6}\b/gi, m => map[m.toLowerCase()] || m)
      .replace(/rgba\(\s*2\s*,\s*5\s*,\s*96\s*,/g, `rgba(${pr},${pg},${pb},`)
      .replace(/rgba\(\s*255\s*,\s*204\s*,\s*0\s*,/g, `rgba(${ar},${ag},${ab},`)
      .replace(/%23020560/g, '%23' + b.primary.slice(1));          // colours inside inline SVG data URLs
  }
  st.css = css;
  return css;
}

// ---------- images ----------
function getAsset(name) {
  const meta = ASSETS[name]; if (!meta) return null;
  const row = tenant.has('custom_logo') ? db.db.prepare('SELECT mime, data FROM assets WHERE name = ?').get(name) : null;
  if (row) return { mime: row.mime, data: Buffer.from(row.data) };
  if (name === 'bg.jpg' && get().wallpaper) {
    const wf = path.join(__dirname, 'public', 'wallpapers', get().wallpaper + '.jpg');
    if (fs.existsSync(wf)) return { mime: 'image/jpeg', data: fs.readFileSync(wf) };
  }
  // Built-in images: Blue Hub's own for the main site, a neutral WiFi logo for client sites
  const generic = !tenant.ctx().main && LOGO_SET.includes(name);
  const file = path.join(__dirname, 'public', generic ? 'generic' : '', meta.file);
  return fs.existsSync(file) ? { mime: meta.mime, data: fs.readFileSync(file) } : null;
}
const isPng = b => b.length > 8 && b.readUInt32BE(0) === 0x89504e47;
const isJpeg = b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
function decodeImage(dataUrl, allowed, maxBytes) {
  const m = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m || !allowed.includes(m[1])) throw new Error('Please upload a PNG or JPG image.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > maxBytes) throw new Error('That image is too large.');
  if (!(m[1] === 'image/png' ? isPng(buf) : isJpeg(buf))) throw new Error('That file is not a valid image.');
  return { mime: m[1], data: buf };
}
function bumpAssets() { db.setSettings({ brand_assets_version: Date.now().toString(36) }); }
function saveLogoSet(images) {
  const decoded = LOGO_SET.map(n => [n, decodeImage(images[n], ['image/png'], 1.5e6)]);
  const up = db.db.prepare('INSERT INTO assets (name, mime, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at');
  db.db.exec('BEGIN'); try { for (const [n, img] of decoded) up.run(n, img.mime, img.data, new Date().toISOString()); db.db.exec('COMMIT'); } catch (e) { db.db.exec('ROLLBACK'); throw e; }
  bumpAssets(); refresh();
}
function saveBackground(dataUrl) {
  const img = decodeImage(dataUrl, ['image/jpeg', 'image/png'], 2.5e6);
  db.setSettings({ brand_wallpaper: '' });
  db.db.prepare('INSERT INTO assets (name, mime, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at')
    .run('bg.jpg', img.mime, img.data, new Date().toISOString());
  bumpAssets(); refresh();
}
// Picking a wallpaper replaces an uploaded background photo
function setWallpaper(id) {
  if (!wallpaperOk(id)) throw new Error('Pick one of the backgrounds shown.');
  db.db.prepare("DELETE FROM assets WHERE name = 'bg.jpg'").run();
  db.setSettings({ brand_wallpaper: id }); bumpAssets(); refresh();
}
function resetImages(which) {
  if (which === 'background') db.setSettings({ brand_wallpaper: '' });
  const names = which === 'background' ? ['bg.jpg'] : LOGO_SET;
  const del = db.db.prepare('DELETE FROM assets WHERE name = ?'); for (const n of names) del.run(n);
  bumpAssets(); refresh();
}
const hasCustom = name => tenant.has('custom_logo') && !!db.db.prepare('SELECT 1 FROM assets WHERE name = ?').get(name);

// ---------- settings ----------
function saveSettings({ name, currency, contact_local, contact_intl, primary, accent }) {
  name = String(name || '').trim(); currency = String(currency || '').trim().toUpperCase();
  if (!name || name.length > 40) throw new Error('Business name must be 1–40 characters.');
  if (!/^[A-Z$€£₦¢]{1,5}$/.test(currency)) throw new Error('Currency should be a short code like LRD or USD.');
  const local = String(contact_local || '').replace(/\s+/g, ''); const intl = String(contact_intl || '').replace(/\D/g, '');
  if (local && !/^\+?\d{7,15}$/.test(local)) throw new Error('Contact number looks wrong. Use digits only, e.g. 0555589512.');
  if (intl && !/^\d{8,15}$/.test(intl)) throw new Error('International number should be digits with country code, e.g. 231880220132.');
  if (!HEX.test(primary || '') || !HEX.test(accent || '')) throw new Error('Pick both colours.');
  db.setSettings({ brand_name: name, brand_currency: currency, brand_contact_local: local, brand_contact_intl: intl,
    brand_primary: primary.toLowerCase(), brand_accent: accent.toLowerCase() });
  refresh();
}
function resetSettings() {
  db.setSettings({ brand_name: '', brand_currency: '', brand_contact_local: '', brand_contact_intl: '', brand_primary: '', brand_accent: '' });
  refresh();
}

function refresh() { return load(); }
const forgetAll = () => cache.clear();
const forget = slug => cache.delete(slug);       // after a client's details or plan change

module.exports = { forgetAll,
  WALLPAPERS, setWallpaper, get, refresh, forget, defaultsFor, themedCss, getAsset, saveLogoSet, saveBackground, resetImages, hasCustom,
  saveSettings, resetSettings, checkColours, contrast, ENV_DEFAULTS, ASSETS,
  url: name => `/brand/${name}?v=${get().assetsVersion}`,
};
