// Router / access-point integrations.
// Each driver knows: how to recognise its redirect (the query string the router adds when it sends a
// customer to our sign-in page), what settings it needs, how to set it up, and how to hand the customer
// back to the router once their voucher code is accepted.
//
//   kind 'api'    – we switch the customer on by calling the router/controller over the internet
//   kind 'browser'– the customer's browser is sent back to the router with a grant (no password)
//   kind 'radius' – the customer's browser posts the code to the router, which asks our RADIUS server
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');

// ---------- helpers ----------
const normMac = m => { const h = String(m || '').replace(/[^0-9a-f]/gi, ''); return h.length === 12 ? h.toUpperCase().match(/../g).join(':') : null; };
const dashMac = m => (normMac(m) || '').replace(/:/g, '-');
const secondsLeft = v => v.status === 'active' ? Math.max(60, v.remaining_seconds) : v.duration_minutes * 60;
function hostOf(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.hostname.toLowerCase() : null; } catch { return null; } }
// Router addresses customers may be handed to: private/local addresses only, plus vendor cloud hosts.
// This stops someone crafting a link that would send a customer's code to an outside site.
function privateHost(h) {
  if (!h) return false;
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.)/.test(h)
    || h.endsWith('.local') || h.endsWith('.lan') || h === 'localhost' || !h.includes('.');
}
const extraHosts = s => String(s.allowed_hosts || process.env.ROUTER_LOGIN_HOSTS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const allowed = (url, s, extra = []) => { const h = hostOf(url); return !!h && (privateHost(h) || extraHosts(s).includes(h) || extra.some(p => p instanceof RegExp ? p.test(h) : p === h)); };
const safeRedirect = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';

// HTTP(S) JSON client for controllers (self-signed certificates are common on routers)
function request(url, { method = 'GET', headers = {}, body, insecure = true, timeout = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch { return reject(new Error('Bad controller address')); }
    const lib = u.protocol === 'https:' ? https : http;
    const data = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const h = { accept: 'application/json', ...headers }; if (data != null) { h['content-type'] ||= 'application/json'; h['content-length'] = Buffer.byteLength(data); }
    const req = lib.request(u, { method, headers: h, rejectUnauthorized: !insecure, timeout }, res => {
      let buf = ''; res.on('data', c => { buf += c; if (buf.length > 2e6) req.destroy(); });
      res.on('end', () => { let json = null; try { json = JSON.parse(buf); } catch {}
        const cookies = (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
        resolve({ status: res.statusCode, headers: res.headers, json, text: buf, cookies }); });
    });
    req.on('timeout', () => req.destroy(new Error('The router/controller did not answer in time')));
    req.on('error', e => reject(new Error(e.code === 'ECONNREFUSED' ? 'Connection refused by the router/controller' : e.code === 'ENOTFOUND' ? 'Router/controller address not found' : e.message)));
    if (data != null) req.write(data); req.end();
  });
}
const trimUrl = u => String(u || '').trim().replace(/\/+$/, '');

// MikroTik CHAP: id and challenge arrive as octal-escaped strings like "\\273"
const octal = s => Buffer.from(String(s || '').replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))), 'latin1');
const mikrotikChap = (id, pw, chal) => crypto.createHash('md5').update(Buffer.concat([octal(id), Buffer.from(pw), octal(chal)])).digest('hex');
// CoovaChilli UAM: password XOR md5(challenge [+ uamsecret]), hex encoded
function coovaPassword(pw, challengeHex, uamsecret) {
  let chal = Buffer.from(String(challengeHex || ''), 'hex');
  if (uamsecret) chal = crypto.createHash('md5').update(Buffer.concat([chal, Buffer.from(uamsecret)])).digest();
  const p = Buffer.alloc(Math.max(16, Math.ceil(Buffer.byteLength(pw) / 16) * 16)); p.write(pw);
  const out = Buffer.alloc(p.length); for (let i = 0; i < p.length; i++) out[i] = p[i] ^ chal[i % chal.length];
  return out.toString('hex');
}

// ---------- the drivers ----------
const RADIUS_NOTE = 'This router checks codes with our RADIUS login server. RADIUS needs hosting that allows it (a VPS or a PC at the site); see the RADIUS box below.';
const D = {};
const def = d => { D[d.id] = d; };

def({ id: 'mikrotik', name: 'MikroTik (RouterOS hotspot)', kind: 'radius', popular: true,
  detect: q => !!(q['link-login-only'] || q['link-login']),
  keep: ['link-login-only', 'link-login', 'link-orig', 'chap-id', 'chap-challenge', 'mac', 'ip', 'dst'],
  mac: q => q.mac, ip: q => q.ip,
  fields: [
    { key: 'mode', label: 'How the router knows the codes', type: 'select', options: [['sync', 'The router collects codes from Blue Hub every minute (recommended: works with Starlink, no extra server)'], ['radius', 'RADIUS (needs a server that can receive RADIUS)'], ['users', 'Hotspot users pushed to the router (REST API, RouterOS v7, router reachable from the internet)']], default: 'sync' },
    { key: 'api_url', label: 'Router REST API address', placeholder: 'https://203.0.113.10:8443', showIf: ['mode', 'users'] },
    { key: 'api_user', label: 'API username', showIf: ['mode', 'users'] }, { key: 'api_pass', label: 'API password', secret: true, showIf: ['mode', 'users'] },
  ],
  needsRadius: s => (s.mode || 'radius') === 'radius',
  routerStartsClock: s => s.mode === 'sync',      // the router reports who signed in; that starts the clock
  wizard: s => s.mode === 'sync',
  setup: c => c.s.mode === 'sync' ? [] : [
    `In WinBox: <b>IP → Hotspot → Server Profiles</b>, open your profile. Under <b>Login</b> tick <b>HTTP PAP</b> (and HTTP CHAP).`,
    c.s.mode === 'users' ? `Turn on the REST API (<b>IP → Services → www-ssl</b>) and make the router reachable from the internet, then fill in the API fields above. Each code is created as a hotspot user before the customer is let in.`
      : `Under <b>RADIUS</b> tick <b>Use RADIUS</b>. Then <b>RADIUS → +</b>: Service <b>hotspot</b>, Address <code>${c.radius.host}</code>, Secret <code>${c.radius.secret}</code>, Authentication port <code>${c.radius.port}</code>, Accounting port <code>${c.radius.port + 1}</code>. Set <b>System → Identity</b> to <code>${c.radius.nasId}</code> (sent as NAS-Identifier).`,
    `Replace the hotspot's <b>login.html</b> (Files → hotspot) with the file from <b>Download login.html</b> below. It sends customers to <code>${c.portal}</code>.`,
    `<b>IP → Hotspot → Walled Garden</b>: add <code>${c.host}</code> so customers can open the sign-in page and pay before they're online.`,
  ],
  loginHtml: c => `<html><head><meta http-equiv="refresh" content="0;url=${c.portal}?mac=$(mac-esc)&ip=$(ip)&link-login-only=$(link-login-only-esc)&link-orig=$(link-orig-esc)&chap-id=$(chap-id-esc)&chap-challenge=$(chap-challenge-esc)"></head><body>Loading…</body></html>`,
  async before({ s, code, v }) {           // "users" mode: create the code as a hotspot user first
    if (s.mode !== 'users' || !s.api_url) return;
    const auth = 'Basic ' + Buffer.from(`${s.api_user || ''}:${s.api_pass || ''}`).toString('base64');
    const r = await request(trimUrl(s.api_url) + '/rest/ip/hotspot/user', { method: 'PUT', headers: { authorization: auth },
      body: { name: code, password: code, 'limit-uptime': secondsLeft(v) + 's', comment: 'voucher', ...(v.data_limit_mb ? { 'limit-bytes-total': String(v.data_limit_mb * 1048576) } : {}) } });
    if (r.status >= 300 && !/already|exists/i.test(r.text)) throw new Error(`MikroTik API said ${r.status}: ${(r.json && (r.json.detail || r.json.message)) || r.text.slice(0, 120)}`);
  },
  async test(s) {
    if (s.mode === 'sync') return 'Fetch mode: the light under "Set it up" shows whether the router is in touch. It turns green within a minute of running the setup script.';
    if (s.mode !== 'users') return 'RADIUS mode: nothing to test from here. Sign in once from the hotspot to check.';
    if (!s.api_url) throw new Error('Fill in the REST API address.');
    const r = await request(trimUrl(s.api_url) + '/rest/system/identity', { headers: { authorization: 'Basic ' + Buffer.from(`${s.api_user || ''}:${s.api_pass || ''}`).toString('base64') } });
    if (r.status !== 200) throw new Error(`MikroTik API said ${r.status}`);
    return `Connected to ${(r.json && r.json.name) || 'the router'}.`;
  },
  handoff({ q, code, s }) {
    const target = q['link-login-only'] || q['link-login'];
    if (!allowed(target, s)) return { kind: 'error', message: 'The router address looks wrong, so your code was not sent.' };
    const chap = q['chap-id'] && q['chap-challenge'];
    return { kind: 'form', action: target, fields: { username: code, password: chap ? mikrotikChap(q['chap-id'], code, q['chap-challenge']) : code, dst: q.dst || q['link-orig'] || '', popup: 'false' } };
  },
});

def({ id: 'omada', name: 'TP-Link Omada (EAP / gateway, OC200/OC300, software or cloud controller)', kind: 'api', popular: true,
  detect: q => !!(q.clientMac && (q.apMac || q.gatewayMac)),
  keep: ['clientMac', 'clientIp', 'apMac', 'gatewayMac', 'ssidName', 'radioId', 'vid', 'site', 'redirectUrl', 't'],
  mac: q => q.clientMac, ip: q => q.clientIp,
  fields: [
    { key: 'controller_url', label: 'Controller address (with port)', placeholder: 'https://203.0.113.10:8043 or your cloud controller address', required: true },
    { key: 'controller_id', label: 'Controller ID (the code in the controller URL)', placeholder: 'e.g. 8d3e1b9c2f…', required: true },
    { key: 'operator_user', label: 'Hotspot operator username', required: true }, { key: 'operator_pass', label: 'Hotspot operator password', secret: true, required: true },
    { key: 'time_format', label: 'Time format sent to the controller', type: 'select', options: [['expiry_us', 'Expiry time (microseconds), recommended'], ['duration_us', 'Duration (microseconds)'], ['duration_ms', 'Duration (milliseconds)']], default: 'expiry_us',
      help: 'Change this only if customers are cut off too early or too late.' },
  ],
  setup: c => [
    `In the Omada controller: <b>Site → Network Config → Authentication → Portal → Create New Portal</b>. Choose your SSID(s), Authentication Type <b>External Portal Server</b>, and Portal URL <code>${c.portal}</code>.`,
    `<b>Hotspot Manager → Operators → Add</b>: create an operator just for this system, with this site. Enter its username and password above.`,
    `In the portal's <b>Access Control → Pre-Authentication Access</b>, add <code>${c.host}</code> so customers can open the sign-in page and pay before they're online.`,
    `The controller must be reachable from the internet (cloud controller, or forward its HTTPS port). Copy the Controller ID from the controller's address bar.`,
  ],
  async omadaSession(s) {
    const base = `${trimUrl(s.controller_url)}/${String(s.controller_id || '').trim()}`;
    const r = await request(`${base}/api/v2/hotspot/login`, { method: 'POST', body: { name: s.operator_user, password: s.operator_pass } });
    if (!r.json || r.json.errorCode !== 0) throw new Error(`Omada login failed: ${(r.json && r.json.msg) || 'HTTP ' + r.status}`);
    return { base, token: r.json.result && r.json.result.token, cookies: r.cookies };
  },
  async test(s) { await this.omadaSession(s); return 'Signed in to the Omada controller as the hotspot operator.'; },
  async handoff({ q, v, s }) {
    const sess = await this.omadaSession(s);
    const secs = secondsLeft(v);
    const time = s.time_format === 'duration_ms' ? secs * 1000 : s.time_format === 'duration_us' ? secs * 1e6 : (Date.now() + secs * 1000) * 1000;
    const body = q.gatewayMac ? { clientMac: q.clientMac, gatewayMac: q.gatewayMac, vid: q.vid, site: q.site, time, authType: 4 }
      : { clientMac: q.clientMac, apMac: q.apMac, ssidName: q.ssidName, radioId: Number(q.radioId) || 0, site: q.site, time, authType: 4 };
    const r = await request(`${sess.base}/api/v2/hotspot/extPortal/auth`, { method: 'POST', headers: { 'Csrf-Token': sess.token || '', cookie: sess.cookies }, body });
    if (!r.json || r.json.errorCode !== 0) throw new Error(`Omada refused: ${(r.json && r.json.msg) || 'HTTP ' + r.status}`);
    return { kind: 'done', url: safeRedirect(q.redirectUrl) };
  },
});

def({ id: 'unifi', name: 'Ubiquiti UniFi (Cloud Gateway / UniFi OS, or Network Application)', kind: 'api', popular: true,
  detect: q => !!(q.id && q.ap && q.t),
  keep: ['id', 'ap', 't', 'url', 'ssid', 'unifi_site'],
  mac: q => q.id,
  fields: [
    { key: 'controller_url', label: 'Console / controller address', placeholder: 'https://203.0.113.10 (UniFi OS) or https://host:8443', required: true },
    { key: 'controller_type', label: 'Type', type: 'select', options: [['unifios', 'UniFi OS console (Cloud Gateway, UDM, Cloud Key Gen2+)'], ['legacy', 'UniFi Network Application on a PC/server (port 8443)']], default: 'unifios' },
    { key: 'api_key', label: 'API key (UniFi OS, recommended)', secret: true, help: 'Or leave empty and use a local admin username and password below.' },
    { key: 'admin_user', label: 'Local admin username' }, { key: 'admin_pass', label: 'Local admin password', secret: true },
    { key: 'site', label: 'Site ID', default: 'default' },
  ],
  setup: c => [
    `<b>Settings → Hotspot (or Guest Control) → Captive Portal</b>: choose <b>External Portal Server</b> and enter this server's <b>IP address</b>${c.ip ? ` (<code>${c.ip}</code>)` : ''}. UniFi sends customers to <code>http://IP/guest/s/SITE/</code>, which this system answers.`,
    `UniFi only accepts an IP address here, so this needs hosting with a fixed IP (a VPS), not a web-only host.`,
    `Pre-authorization access (walled garden): add <code>${c.host}</code>.`,
    `Create an API key (<b>Settings → Control Plane → Integrations</b>) or a local admin, and fill in the fields above. The console must be reachable from the internet.`,
  ],
  async unifiCall(s, path, body) {
    const base = trimUrl(s.controller_url), os = s.controller_type !== 'legacy', site = encodeURIComponent(s.site || 'default');
    const api = `${base}${os ? '/proxy/network' : ''}/api/s/${site}${path}`;
    if (s.api_key) return request(api, { method: body ? 'POST' : 'GET', headers: { 'X-API-KEY': s.api_key }, body });
    const login = await request(`${base}${os ? '/api/auth/login' : '/api/login'}`, { method: 'POST', body: { username: s.admin_user, password: s.admin_pass } });
    if (login.status !== 200) throw new Error(`UniFi login failed (HTTP ${login.status})`);
    const csrf = login.headers['x-csrf-token'] || login.headers['x-updated-csrf-token'] || '';
    return request(api, { method: body ? 'POST' : 'GET', headers: { cookie: login.cookies, ...(csrf ? { 'x-csrf-token': csrf } : {}) }, body });
  },
  async test(s) { const r = await this.unifiCall(s, '/stat/health'); if (r.status !== 200) throw new Error(`UniFi said HTTP ${r.status}`); return 'Connected to UniFi Network.'; },
  async handoff({ q, v, s }) {
    const body = { cmd: 'authorize-guest', mac: String(normMac(q.id) || '').toLowerCase(), minutes: Math.ceil(secondsLeft(v) / 60) };
    if (normMac(q.ap)) body.ap_mac = normMac(q.ap).toLowerCase();
    if (v.data_limit_mb) body.bytes = v.data_limit_mb;   // UniFi's "bytes" is a data quota in MB
    if (v.down_kbps) body.down = v.down_kbps;             // speed limits in kbps
    if (v.up_kbps) body.up = v.up_kbps;
    const r = await this.unifiCall(s, '/cmd/stamgr', body);
    if (r.status !== 200 || (r.json && r.json.meta && r.json.meta.rc !== 'ok')) throw new Error(`UniFi refused: ${(r.json && r.json.meta && r.json.meta.msg) || 'HTTP ' + r.status}`);
    return { kind: 'done', url: safeRedirect(q.url) };
  },
});

def({ id: 'meraki', name: 'Cisco Meraki (MR access points, click-through splash)', kind: 'browser', popular: true,
  detect: q => !!q.base_grant_url,
  keep: ['base_grant_url', 'user_continue_url', 'node_mac', 'client_ip', 'client_mac', 'gateway_id'],
  mac: q => q.client_mac, ip: q => q.client_ip,
  fields: [],
  setup: c => [
    `Meraki Dashboard: <b>Wireless → Access control</b> for your SSID → Splash page <b>Click-through</b>.`,
    `<b>Wireless → Splash page → Custom splash URL</b>: <code>${c.portal}</code>.`,
    `<b>Walled garden</b>: enable it and add <code>${c.host}</code>.`,
    `Set the splash frequency at least as long as your longest voucher (Meraki may cap access at that).`,
  ],
  handoff({ q, v, s }) {
    if (!allowed(q.base_grant_url, s, [/(^|\.)network-auth\.com$/, /(^|\.)meraki\.com$/])) return { kind: 'error', message: 'The Meraki address looks wrong.' };
    const g = new URL(q.base_grant_url);   // duration first: some Meraki versions only read it there
    return { kind: 'redirect', url: `${g.origin}${g.pathname}?duration=${secondsLeft(v)}&continue_url=${encodeURIComponent(safeRedirect(q.user_continue_url) || 'http://www.google.com')}` };
  },
});

def({ id: 'opennds', name: 'OpenWrt with openNDS (also GL.iNet, many OpenWrt routers)', kind: 'browser',
  detect: q => !!(q.tok && (q.authaction || q.gatewayaddress)),
  keep: ['tok', 'authaction', 'gatewayaddress', 'gatewayname', 'clientip', 'clientmac', 'redir'],
  mac: q => q.clientmac, ip: q => q.clientip,
  fields: [],
  setup: c => [
    `Install openNDS on the router, then set FAS: <code>uci set opennds.@opennds[0].fasremotefqdn='${c.host}'</code>, <code>uci set opennds.@opennds[0].fasport='443'</code>, <code>uci set opennds.@opennds[0].faspath='${c.base}/'</code>, <code>uci set opennds.@opennds[0].fas_secure_enabled='0'</code>, then <code>uci commit opennds; service opennds restart</code>.`,
    `Set <code>sessiontimeout</code> in openNDS to your longest voucher; this system still stops a code working after its time is used.`,
    `openNDS opens the FAS address in its walled garden automatically.`,
  ],
  handoff({ q, s }) {
    const url = q.authaction ? `${q.authaction}${q.authaction.includes('tok=') ? '' : (q.authaction.includes('?') ? '&' : '?') + 'tok=' + encodeURIComponent(q.tok)}`
      : `http://${q.gatewayaddress}/opennds_auth/?tok=${encodeURIComponent(q.tok)}&redir=${encodeURIComponent(q.redir || '')}`;
    if (!allowed(url, s)) return { kind: 'error', message: 'The router address looks wrong.' };
    return { kind: 'redirect', url };
  },
});

def({ id: 'coova', name: 'CoovaChilli hotspots (Teltonika RUT/RUTX, OpenWrt CoovaChilli, DD-WRT)', kind: 'radius', popular: true,
  detect: q => !!(q.uamip && q.challenge),
  keep: ['uamip', 'uamport', 'challenge', 'mac', 'ip', 'userurl', 'nasid', 'called', 'res'],
  mac: q => q.mac, ip: q => q.ip,
  fields: [{ key: 'uamsecret', label: 'UAM secret (as set on the router)', secret: true, help: 'Leave empty if the router has no UAM secret.' }],
  setup: c => [
    `Teltonika: <b>Services → Hotspot</b>. Set Authentication mode <b>RADIUS</b>, RADIUS server <code>${c.radius.host}</code>, ports <code>${c.radius.port}</code>/<code>${c.radius.port + 1}</code>, secret <code>${c.radius.secret}</code>, NAS identifier <code>${c.radius.nasId}</code>.`,
    `Landing page: <b>External</b>, address <code>${c.portal}</code>. If you set a UAM secret there, enter the same one above.`,
    `Walled garden / allowed domains: add <code>${c.host}</code>.`,
  ],
  handoff({ q, code, s }) {
    const url = `http://${q.uamip}:${Number(q.uamport) || 3990}/logon?username=${encodeURIComponent(code)}&password=${coovaPassword(code, q.challenge, s.uamsecret)}&userurl=${encodeURIComponent(q.userurl || '')}`;
    if (!allowed(url, s)) return { kind: 'error', message: 'The router address looks wrong.' };
    return { kind: 'redirect', url };
  },
});

def({ id: 'pfsense', name: 'pfSense captive portal', kind: 'radius',
  detect: q => !!q.portal_action,
  keep: ['portal_action', 'zone', 'redirurl', 'mac', 'ip'],
  mac: q => q.mac, ip: q => q.ip,
  fields: [],
  setup: c => [
    `<b>Services → Captive Portal</b> → your zone. Authentication method <b>RADIUS</b>: server <code>${c.radius.host}</code>, port <code>${c.radius.port}</code>, secret <code>${c.radius.secret}</code>, protocol <b>PAP</b>; NAS identifier <code>${c.radius.nasId}</code>.`,
    `Tick <b>Use custom captive portal page</b> and upload the file from <b>Download portal page</b> below as the Portal page contents.`,
    `<b>Allowed Hostnames</b>: add <code>${c.host}</code>.`,
  ],
  loginHtml: c => `<html><head><meta http-equiv="refresh" content="0;url=${c.portal}?portal_action=$PORTAL_ACTION$&zone=$PORTAL_ZONE$&redirurl=$PORTAL_REDIRURL$&mac=$CLIENT_MAC$&ip=$CLIENT_IP$"></head><body>Loading…</body></html>`,
  handoff({ q, code, s }) {
    if (!allowed(q.portal_action, s)) return { kind: 'error', message: 'The router address looks wrong.' };
    return { kind: 'form', action: q.portal_action, fields: { auth_user: code, auth_pass: code, redirurl: q.redirurl || '', zone: q.zone || '', accept: 'Continue' } };
  },
});

def({ id: 'fortinet', name: 'Fortinet FortiGate / FortiAP (external captive portal)', kind: 'radius',
  detect: q => !!(q.magic && q.post),
  keep: ['magic', 'post', 'usermac', 'userip', 'apmac', 'apip', 'ssid', 'redir'],
  mac: q => q.usermac, ip: q => q.userip,
  fields: [],
  setup: c => [
    `Add a RADIUS server (<b>User & Authentication → RADIUS Servers</b>): IP <code>${c.radius.host}</code>, secret <code>${c.radius.secret}</code>, port <code>${c.radius.port}</code>, authentication method <b>PAP</b>; put it in a user group.`,
    `On the SSID/interface: Security mode <b>Captive Portal</b>, portal type <b>External</b>, authentication portal <code>${c.portal}</code>, user group = the RADIUS group.`,
    `Exempt <code>${c.host}</code> from the captive portal (Exempt destinations).`,
  ],
  handoff({ q, code, s }) {
    if (!allowed(q.post, s)) return { kind: 'error', message: 'The router address looks wrong.' };
    return { kind: 'form', action: q.post, fields: { username: code, password: code, magic: q.magic, '4Tredir': safeRedirect(q.redir) || 'http://www.google.com' } };
  },
});

def({ id: 'aruba', name: 'HPE Aruba Instant / Instant On / Central (external captive portal)', kind: 'radius',
  detect: q => !!(q.essid && (q.apname || q.switchip || q.vcname)),
  keep: ['cmd', 'mac', 'essid', 'ip', 'apname', 'apmac', 'vcname', 'switchip', 'url'],
  mac: q => q.mac, ip: q => q.ip,
  fields: [{ key: 'login_url', label: 'Login address on the AP/controller', default: 'https://securelogin.arubanetworks.com/cgi-bin/login', help: 'Use your own certificate hostname if you installed one on the AP.' }],
  setup: c => [
    `<b>Security → Authentication Servers → New</b> (RADIUS): IP <code>${c.radius.host}</code>, port <code>${c.radius.port}</code>, accounting port <code>${c.radius.port + 1}</code>, secret <code>${c.radius.secret}</code>, NAS identifier <code>${c.radius.nasId}</code>.`,
    `<b>Security → External Captive Portal → New</b>: type <b>RADIUS Authentication</b>, host <code>${c.host}</code>, URL <code>${c.base}/</code>, port 443, Use https on.`,
    `On the guest SSID, select the external captive portal and the RADIUS server, and add <code>${c.host}</code> to the walled garden.`,
  ],
  handoff({ q, code, s }) {
    const action = s.login_url || 'https://securelogin.arubanetworks.com/cgi-bin/login';
    if (!allowed(action, s, ['securelogin.arubanetworks.com', hostOf(s.login_url || '') || ''].filter(Boolean))) return { kind: 'error', message: 'The login address looks wrong.' };
    return { kind: 'form', action, fields: { user: code, password: code, cmd: 'authenticate', url: safeRedirect(q.url) } };
  },
});

def({ id: 'ruckus', name: 'Ruckus Unleashed / ZoneDirector / SmartZone (Hotspot WISPr)', kind: 'radius',
  detect: q => !!(q.sip && (q.client_mac || q.uip)),
  keep: ['sip', 'uip', 'client_mac', 'mac', 'url', 'ssid', 'nbiIP', 'lid', 'dn'],
  mac: q => /^ENC/i.test(q.client_mac || '') ? null : q.client_mac,
  fields: [{ key: 'secure', label: 'Send logins over', type: 'select', options: [['http', 'HTTP port 9997 (default)'], ['https', 'HTTPS port 9998 (needs a valid certificate on the controller)']], default: 'http' }],
  setup: c => [
    `Add a RADIUS service: server <code>${c.radius.host}</code>, port <code>${c.radius.port}</code> (accounting <code>${c.radius.port + 1}</code>), secret <code>${c.radius.secret}</code>.`,
    `Create a <b>Hotspot (WISPr)</b> service: Login page <b>external</b> <code>${c.portal}</code>; authentication = the RADIUS service.`,
    `Walled garden: add <code>${c.host}</code>. Create a WLAN of type <b>Hotspot (WISPr)</b> using it.`,
  ],
  handoff({ q, code, s }) {
    const action = s.secure === 'https' ? `https://${q.sip}:9998/login` : `http://${q.sip}:9997/login`;
    if (!allowed(action, s)) return { kind: 'error', message: 'The controller address looks wrong.' };
    return { kind: 'form', action, fields: { username: code, password: code, client_mac: q.client_mac || q.mac || '', uip: q.uip || '', url: safeRedirect(q.url) } };
  },
});

def({ id: 'cambium', name: 'Cambium cnPilot / XV / cnMaestro (external hotspot)', kind: 'radius',
  detect: q => !!(q.ga_srvr && q.ga_Qv),
  keep: ['ga_ssid', 'ga_ap_mac', 'ga_nas_id', 'ga_srvr', 'ga_cmac', 'ga_Qv', 'ga_orig_url'],
  mac: q => q.ga_cmac,
  fields: [],
  setup: c => [
    `In the WLAN profile (AP or cnMaestro): <b>Guest Access → Portal Mode: External Hotspot</b>, Access Policy <b>RADIUS</b>, External Page URL <code>${c.portal}</code>.`,
    `RADIUS server <code>${c.radius.host}</code>, port <code>${c.radius.port}</code> (accounting <code>${c.radius.port + 1}</code>), secret <code>${c.radius.secret}</code>, NAS-ID <code>${c.radius.nasId}</code>.`,
    `Walled garden: add <code>${c.host}</code>.`,
  ],
  handoff({ q, code, s }) {
    const qs = Object.entries(q).filter(([k]) => k.startsWith('ga_')).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    const action = privateHost(q.ga_srvr) ? `http://${q.ga_srvr}:880/cgi-bin/hotspot_login.cgi?${qs}` : `https://${q.ga_srvr}/cn-ctlr/ext-guest/ga-ext-login?${qs}`;
    if (!allowed(action, s, [/(^|\.)cambiumnetworks\.com$/])) return { kind: 'error', message: 'The access point address looks wrong.' };
    return { kind: 'form', action, fields: { ga_user: code, ga_pass: code } };
  },
});

def({ id: 'radius', name: 'Any other router with RADIUS (Grandstream, Ruijie/Reyee, EnGenius, Zyxel, Huawei, …)', kind: 'radius',
  detect: () => false, keep: [], mac: () => null, fields: [],
  setup: c => [
    `On the router/controller, set guest/hotspot authentication to <b>RADIUS</b>: server <code>${c.radius.host}</code>, authentication port <code>${c.radius.port}</code>, accounting port <code>${c.radius.port + 1}</code>, shared secret <code>${c.radius.secret}</code>, NAS-Identifier <code>${c.radius.nasId}</code>, PAP or CHAP.`,
    `Customers sign in on the router's own login page with the voucher code as both <b>username and password</b>. Your sign-in page <code>${c.portal}</code> stays available for buying codes with mobile money (add <code>${c.host}</code> to the walled garden).`,
  ],
  handoff: () => ({ kind: 'none' }),
});

const ORDER = ['mikrotik', 'omada', 'unifi', 'meraki', 'opennds', 'coova', 'pfsense', 'fortinet', 'aruba', 'ruckus', 'cambium', 'radius'];
const list = () => ORDER.map(id => D[id]);
const get = id => D[id] || null;
const needsRadius = (d, s) => !!d && (typeof d.needsRadius === 'function' ? d.needsRadius(s || {}) : d.kind === 'radius');

// Which router sent this customer? Returns { driver, params, mac, ip } or null.
function detect(query, preferId) {
  const q = query || {};
  const order = preferId && D[preferId] ? [D[preferId], ...list().filter(d => d.id !== preferId)] : list();
  for (const d of order) {
    if (!d.detect(q)) continue;
    const params = {}; for (const k of d.keep) if (q[k] != null && q[k] !== '') params[k] = String(q[k]).slice(0, 600);
    return { driver: d, params, mac: normMac(d.mac(q)), ip: d.ip ? String(d.ip(q) || '').slice(0, 45) : '' };
  }
  return null;
}

module.exports = { list, get, detect, needsRadius, request, coovaPassword, mikrotikChap, normMac, dashMac, secondsLeft, privateHost };
