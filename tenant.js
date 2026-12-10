// Which client site the current request belongs to.
// Blue Hub (the original site) is the "main" tenant at the root: slug ''.
// Client sites live under /<slug>/ and each has its own SQLite file.
const { AsyncLocalStorage } = require('node:async_hooks');
const als = new AsyncLocalStorage();
const MAIN = { slug: '', base: '', main: true, features: null, record: null };

const ctx = () => als.getStore() || MAIN;
const run = (t, fn) => als.run(t, fn);

// Addresses used by the app itself, so they can't be taken as a client address
const RESERVED = new Set(['admin', 'static', 'brand', 'buy', 'order', 'status', 'redeem', 'api', 'loading', 'offline',
  'healthz', 'owner', 'signup', 'login', 'logout', 'www', 'app', 'help', 'support', 'about', 'terms', 'privacy',
  'agent', 'agents', 'business', 'pricing', 'contact', 'favicon.ico', 'robots.txt', 'sw.js', 'qr.svg', 'manifest.webmanifest', 'announcements.json', 'bluehub', 'blue-hub']);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
const validSlug = s => SLUG.test(s || '') && !RESERVED.has(s) && !s.includes('--');

// Top-level paths the app serves. In a client site, these are rewritten to /<slug>/...
const APP_PATHS = 'admin|agent|static|brand|buy|order|status|redeem|api|loading|offline|healthz|qr\\.svg|manifest\\.webmanifest|sw\\.js|announcements\\.json';
const PATH_RE = new RegExp(`(["'\`(])\\/(?=(?:${APP_PATHS})(?:[/"'\`?#)]|$))`, 'g');
const ROOT_ATTR_RE = /((?:href|action)=")\/(?=")/g;

function prefixUrls(text) {
  const { base, slug } = ctx();
  if (!base) return text;
  return String(text)
    .replace(PATH_RE, `$1${base}/`)
    .replace(ROOT_ATTR_RE, `$1${base}/`)
    .replace(/\bbh_(ann_seen|last_order)\b/g, `bh_$1_${slug.replace(/-/g, '_')}`);   // keep browser storage per site
}
// Cookie names are per site so one site's login never counts on another
const cookieName = n => { const s = ctx().slug; return s ? `${n}_${s.replace(/-/g, '_')}` : n; };
const cookiePath = () => ctx().base || '/';

// Plan features. Blue Hub (main) has everything.
const FEATURES = {
  custom_colours: 'Custom colours',
  custom_logo: 'Own logo & background photo',
  mobile_money: 'Mobile money purchases',
  announcements: 'Announcements',
  staff: 'Cashier accounts & activity log',
  agents: 'Resellers / agents',
};
const has = f => { const t = ctx(); return t.main || !!(t.features && t.features[f]); };
// How many locations (places with routers) this site may have. 0 = no limit.
const locLimit = () => { const t = ctx(); if (t.main || !t.features) return 0; const n = t.features.locations; return n === true || n == null ? 0 : Number(n) || 0; };

module.exports = { ctx, run, MAIN, RESERVED, validSlug, prefixUrls, cookieName, cookiePath, FEATURES, has, locLimit,
  slug: () => ctx().slug, base: () => ctx().base };
