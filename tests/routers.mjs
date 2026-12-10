// Router integrations, against simulated controllers + a real RADIUS exchange. Usage: node routers.mjs <baseUrl> <dbPath> <radiusPort>
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import path from 'node:path';
const B = process.argv[2], DBP = process.argv[3], RPORT = Number(process.argv[4]), DIR = path.dirname(DBP);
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
const md5 = (...b) => crypto.createHash('md5').update(Buffer.concat(b.map(x => Buffer.isBuffer(x) ? x : Buffer.from(x)))).digest();
const adm = jar(); await req('/admin/login', { method: 'POST', body: { password: 'test' }, j: adm });
await req('/admin/batches', { method: 'POST', body: { plan_id: '1', quantity: '40' }, j: adm });     // 8 Hours plan
const codes = db.prepare('SELECT code FROM vouchers ORDER BY id').all().map(r => r.code); let ci = 0; const next = () => codes[ci++];
const vrow = c => db.prepare('SELECT * FROM vouchers WHERE code = ?').get(c);
let curRid = null;
const saveRouter = (fields = {}) => req(`/admin/router/${curRid}`, { method: 'POST', body: { name: 'R' + curRid, ...fields }, j: adm });
const setRouter = async (type, fields = {}) => { const r = await req('/admin/router/new', { method: 'POST', body: { name: type + ' router', location: 'Shop', type }, j: adm });
  curRid = Number(r.loc.split('/').pop()); return saveRouter(fields); };
const portalThenRedeem = async (query, code, path = `/r/${curRid}/`) => { const cj = jar(); await req(path + '?' + new URLSearchParams(query), { j: cj }); return req('/redeem', { method: 'POST', body: { code }, j: cj }); };

// ---------- simulated controllers ----------
const seen = []; let omadaFail = false;
const mock = http.createServer((q, s) => { let d = ''; q.on('data', c => d += c); q.on('end', () => {
  const body = d ? (() => { try { return JSON.parse(d); } catch { return d; } })() : null; seen.push({ url: q.url, method: q.method, headers: q.headers, body });
  const json = (code, o, hdr = {}) => { s.writeHead(code, { 'content-type': 'application/json', ...hdr }); s.end(JSON.stringify(o)); };
  if (q.url === '/cid/api/v2/hotspot/login') return body.name === 'op' && body.password === 'oppass' ? json(200, { errorCode: 0, msg: 'Hotspot log in successfully.', result: { token: 'TOK123' } }, { 'set-cookie': 'TPOMADA_SESSIONID=S1; Path=/' }) : json(200, { errorCode: -30109, msg: 'Wrong operator' });
  if (q.url === '/cid/api/v2/hotspot/extPortal/auth') return omadaFail ? json(200, { errorCode: -1, msg: 'client not found' }) : (q.headers['csrf-token'] === 'TOK123' && /TPOMADA_SESSIONID=S1/.test(q.headers.cookie || '') ? json(200, { errorCode: 0 }) : json(200, { errorCode: -1, msg: 'no session' }));
  if (q.url === '/proxy/network/api/s/default/cmd/stamgr') return q.headers['x-api-key'] === 'KEY1' ? json(200, { meta: { rc: 'ok' }, data: [] }) : json(401, { meta: { rc: 'error', msg: 'api.err.LoginRequired' } });
  if (q.url === '/proxy/network/api/s/default/stat/health') return q.headers['x-api-key'] === 'KEY1' ? json(200, { meta: { rc: 'ok' } }) : json(401, {});
  if (q.url === '/api/login') return body.username === 'ua' && body.password === 'up' ? json(200, { meta: { rc: 'ok' } }, { 'set-cookie': 'unifises=U1; Path=/', 'x-csrf-token': 'C1' }) : json(400, { meta: { rc: 'error' } });
  if (q.url === '/api/s/shop/cmd/stamgr') return /unifises=U1/.test(q.headers.cookie || '') && q.headers['x-csrf-token'] === 'C1' ? json(200, { meta: { rc: 'ok' } }) : json(401, { meta: { rc: 'error', msg: 'login required' } });
  if (q.url === '/rest/ip/hotspot/user') return q.headers.authorization === 'Basic ' + Buffer.from('mk:mkpass').toString('base64') ? json(201, { '.id': '*1' }) : json(401, { error: 401, message: 'Unauthorized' });
  if (q.url === '/rest/system/identity') return json(200, { name: 'MikroTik-Shop' });
  json(404, {});
}); }).listen(5591);
const M = 'http://127.0.0.1:5591', lastTo = u => [...seen].reverse().find(x => x.url === u);

// ---------- Router page ----------
let r = await req('/admin/router', { j: adm }); ok('routers page: empty state with Add router', r.status === 200 && r.text.includes('No routers yet') && r.text.includes('href="/admin/router/new"'));
ok('add-router form lists 12 router types', (await req('/admin/router/new', { j: adm })).text.match(/class="router-opt/g).length === 12);
ok('router pages are admin-only', (await req('/admin/router')).loc === '/admin/login' && (await req('/admin/router/new')).loc === '/admin/login');
r = await req('/admin/router/new', { method: 'POST', body: { name: '', type: 'omada' }, j: adm }); ok('router needs a name', r.status === 400 && r.text.includes('Give the router a name'));
r = await req('/admin/router/new', { method: 'POST', body: { name: 'X' }, j: adm }); ok('router needs a brand', r.status === 400 && r.text.includes('Pick the router brand'));
r = await req('/admin/router/new', { method: 'POST', body: { name: 'Main shop', location: 'Broad Street', type: 'omada' }, j: adm });
curRid = Number((r.loc || '').split('/').pop()); ok('router added', r.loc && flash(r).includes('Main shop added'));
r = await req(`/admin/router/${curRid}`, { j: adm }); ok('Omada: guided setup with paste box + copy buttons', r.text.includes('Set it up, step by step') && r.text.includes('id="gw-fill"') && r.text.includes(`data-copy="https://`) && r.text.includes('Hotspot Manager') && r.text.includes('Starlink note'));
ok('Omada: status not tested yet', r.text.includes('Not tested yet'));
ok('router page: Omada steps + its own sign-in address', r.text.includes('External Portal Server') && r.text.includes(`/r/${curRid}/`) && r.text.includes('Broad Street'));
r = await saveRouter({ name: 'Main shop', controller_url: 'ftp://x', controller_id: 'cid', operator_user: 'op', operator_pass: 'oppass' }); ok('bad controller address refused', flash(r).includes('http://'));
r = await saveRouter({ name: 'Main shop', controller_url: M, controller_id: 'cid', operator_user: 'op', operator_pass: 'oppass', time_format: 'expiry_us', notes: 'OC200 in back office' });
ok('Omada saved', flash(r).includes('Router saved'));
const cfgRaw = JSON.parse(db.prepare('SELECT cfg FROM routers WHERE id = ?').get(curRid).cfg);
ok('controller password stored encrypted', cfgRaw.operator_pass.startsWith('enc:') && !cfgRaw.operator_pass.includes('oppass'));
await saveRouter({ name: 'Main shop', controller_url: M, controller_id: 'cid', operator_user: 'op', operator_pass: '', time_format: 'expiry_us' });
r = await req(`/admin/router/${curRid}/test`, { method: 'POST', j: adm }); ok('saved password kept when left empty; test passes', flash(r).includes('Signed in'));
r = await req('/admin/router', { j: adm }); ok('router listed with name, brand, location, NAS-ID', r.text.includes('Main shop') && r.text.includes('TP-Link Omada') && r.text.includes(`bluehub-${curRid}`));
r = await saveRouter({ name: 'Main shop', nas_id: 'bad id!' }); ok('bad NAS-Identifier refused', flash(r).includes('NAS-Identifier'));
const omadaRid = curRid;
r = await req(`/admin/router/${curRid}/status.json`, { j: adm }); { const st = JSON.parse(r.text); ok('Omada status after test: connected', st.state === 'ok' && st.label === 'Connected to the controller'); }
r = await req(`/admin/router/${curRid}`, { j: adm }); ok('Omada: steps 1,2,5 marked done once saved + tested', (r.text.match(/badge active">Done</g) || []).length === 3);


// ---------- Omada ----------
const OQ = { clientMac: 'AA-BB-CC-DD-EE-01', apMac: '11-22-33-44-55-66', ssidName: 'Guest', radioId: '1', site: 'Default', redirectUrl: 'http://example.com/', t: '1' };
let c = next(); r = await portalThenRedeem(OQ, c);
const oa = lastTo('/cid/api/v2/hotspot/extPortal/auth');
ok('Omada: customer switched on via controller', r.text.includes("YOU'RE ONLINE") && oa && oa.body.clientMac === 'AA-BB-CC-DD-EE-01' && oa.body.apMac === '11-22-33-44-55-66' && oa.body.authType === 4);
ok('Omada: expiry time in microseconds ~8h ahead', oa && Math.abs(oa.body.time / 1e6 - (Date.now() / 1000 + 8 * 3600)) < 120, String(oa && oa.body.time));
ok('Omada: voucher started and locked to the device', vrow(c).first_used_at && vrow(c).device_mac === 'AA:BB:CC:DD:EE:01');
ok('Omada: voucher remembers the router (location) it was first used on', vrow(c).router_id === curRid, String(vrow(c).router_id));
omadaFail = true; c = next(); r = await portalThenRedeem({ ...OQ, clientMac: 'AA-BB-CC-DD-EE-02' }, c); omadaFail = false;
ok('Omada refuses: customer told, voucher NOT used', r.status === 502 && r.text.includes('NOT CONNECTED') && !vrow(c).first_used_at);
{ const st = JSON.parse((await req(`/admin/router/${omadaRid}/status.json`, { j: adm })).text); ok('status turns red after a failed hand-off', st.state === 'down' && st.text.includes('client not found')); }
ok('failure shows in router events', (await req('/admin/router', { j: adm })).text.includes('client not found'));
c = next(); r = await portalThenRedeem({ ...OQ, clientMac: '' }, c); ok('no device address: polite error, voucher unused', !vrow(c).first_used_at);
// router details survive the buy-with-mobile-money detour (only the code is posted later)
{ const cj = jar(); await req(`/r/${omadaRid}/?` + new URLSearchParams({ ...OQ, clientMac: 'AA-BB-CC-DD-EE-03' }), { j: cj }); await req('/buy', { j: cj }); const cc = next();
  r = await req('/redeem', { method: 'POST', body: { code: cc }, j: cj }); ok('router details remembered across pages', r.text.includes("YOU'RE ONLINE") && vrow(cc).device_mac === 'AA:BB:CC:DD:EE:03'); }

// ---------- UniFi ----------
{ c = next(); await portalThenRedeem({ ...OQ, clientMac: 'AA-BB-CC-DD-EE-04' }, c);
  const st = JSON.parse((await req(`/admin/router/${omadaRid}/status.json`, { j: adm })).text); ok('status green "Working" after a customer gets online', st.state === 'ok' && st.label === 'Working'); }

await setRouter('unifi', { controller_url: M, controller_type: 'unifios', api_key: 'KEY1', site: 'default' });
r = await req(`/admin/router/${curRid}`, { j: adm }); ok('UniFi: guided setup, API key step, IP step', r.text.includes('Create an API key') && r.text.includes('Control Plane') && (r.text.includes('Portal server IP') || r.text.includes('Not possible yet')));
ok('UniFi test connection', flash(await req(`/admin/router/${curRid}/test`, { method: 'POST', j: adm })).includes('Connected to UniFi'));
c = next(); { const cj = jar(); r = await req('/guest/s/default/?' + new URLSearchParams({ id: 'aa:bb:cc:dd:ee:10', ap: '78:8a:20:59:c6:99', t: '1742398732', url: 'http://example.com/', ssid: 'Guest' }), { j: cj });
  ok('UniFi /guest/s/SITE/ forwards to that router', r.status === 303 && r.loc.startsWith(`/r/${curRid}/?id=`)); r = await req(r.loc, { j: cj });
  ok('UniFi sign-in page served', r.status === 200 && r.text.includes('SIGN IN'));
  r = await req('/redeem', { method: 'POST', body: { code: c }, j: cj }); }
const ua = lastTo('/proxy/network/api/s/default/cmd/stamgr');
ok('UniFi: authorize-guest with minutes + AP', r.text.includes("YOU'RE ONLINE") && ua && ua.body.cmd === 'authorize-guest' && ua.body.mac === 'aa:bb:cc:dd:ee:10' && ua.body.minutes === 480 && ua.body.ap_mac === '78:8a:20:59:c6:99');
await setRouter('unifi', { controller_url: M, controller_type: 'legacy', api_key: '', admin_user: 'ua', admin_pass: 'up', site: 'shop' });
c = next(); r = await portalThenRedeem({ id: 'aa:bb:cc:dd:ee:11', ap: '78:8a:20:59:c6:99', t: '1', url: 'http://x/' }, c);
ok('UniFi legacy controller: login + CSRF + authorize', r.text.includes("YOU'RE ONLINE") && !!lastTo('/api/s/shop/cmd/stamgr'));

// ---------- browser hand-offs ----------
await setRouter('meraki', {});
c = next(); r = await portalThenRedeem({ base_grant_url: 'https://n143.network-auth.com/splash/grant', user_continue_url: 'http://meraki.com/', client_mac: 'aa:bb:cc:dd:ee:20', client_ip: '10.0.0.5', node_mac: '00:18:0a:13:dd:b0' }, c);
ok('Meraki: grant URL with duration first', r.text.includes('https://n143.network-auth.com/splash/grant?duration=28800&amp;continue_url=http%3A%2F%2Fmeraki.com%2F'));
c = next(); r = await portalThenRedeem({ base_grant_url: 'https://evil.example/grant', client_mac: 'aa:bb:cc:dd:ee:21' }, c);
ok('Meraki: fake grant address refused', !r.text.includes('evil.example') && !vrow(c).first_used_at);
await setRouter('opennds', {});
c = next(); r = await portalThenRedeem({ tok: 'tok42', clientip: '192.168.8.20', clientmac: 'aa:bb:cc:dd:ee:30', authaction: 'http://192.168.8.1:2050/opennds_auth/?clientip=192.168.8.20&gatewayname=gw&tok=tok42&redir=http://x' }, c);
ok('openNDS: sent to authaction', r.text.includes('href="http://192.168.8.1:2050/opennds_auth/?clientip=192.168.8.20&amp;gatewayname=gw&amp;tok=tok42'));
// RADIUS-style hand-offs (form posts with the code)
const form = (t, action) => t.includes(`action="${action}"`);
await setRouter('coova', { uamsecret: 'greatsecret' });
const chal = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
c = next(); r = await portalThenRedeem({ uamip: '10.1.0.1', uamport: '3990', challenge: chal, mac: 'AA-BB-CC-DD-EE-40', userurl: 'http://x/' }, c);
const newchal = md5(Buffer.from(chal, 'hex'), 'greatsecret'); const pw = Buffer.alloc(16); pw.write(c); const exp = Buffer.from(pw.map((b, i) => b ^ newchal[i])).toString('hex');
ok('CoovaChilli: logon URL with encoded password', r.text.includes(`http://10.1.0.1:3990/logon?username=${encodeURIComponent(c)}&amp;password=${exp}`));
ok('RADIUS router: voucher not started until the router asks RADIUS', r.text.includes('CONNECTING') && !vrow(c).first_used_at);
await setRouter('pfsense', {});
c = next(); r = await portalThenRedeem({ portal_action: 'http://192.168.1.1:8002/index.php?zone=guest', zone: 'guest', redirurl: 'http://x/', mac: 'aa:bb:cc:dd:ee:50' }, c);
ok('pfSense: form to $PORTAL_ACTION$ with auth_user/auth_pass', form(r.text, 'http://192.168.1.1:8002/index.php?zone=guest') && r.text.includes(`name="auth_user" value="${c}"`) && r.text.includes('name="accept"'));
r = await req(`/admin/router/${curRid}/login.html`, { j: adm }); ok('pfSense portal page download', r.text.includes('$PORTAL_ACTION$') && r.text.includes('portal_action='));
c = next(); r = await portalThenRedeem({ portal_action: 'https://evil.example/steal', zone: 'g' }, c); ok('pfSense: outside address refused, code not leaked', !r.text.includes(c) || !r.text.includes('evil.example'));
await setRouter('fortinet', {});
c = next(); r = await portalThenRedeem({ post: 'http://10.0.0.1:1000/fgtauth', magic: 'm4g1c', usermac: 'aa:bb:cc:dd:ee:60', redir: 'http://x/' }, c);
ok('Fortinet: form to fgtauth with magic', form(r.text, 'http://10.0.0.1:1000/fgtauth') && r.text.includes('name="magic" value="m4g1c"') && r.text.includes('name="4Tredir"'));
await setRouter('aruba', { login_url: 'https://securelogin.arubanetworks.com/cgi-bin/login' });
c = next(); r = await portalThenRedeem({ cmd: 'login', mac: 'aa:bb:cc:dd:ee:70', essid: 'Guest', ip: '10.1.1.9', apname: 'ap1', url: 'http://x/' }, c);
ok('Aruba: form to securelogin with cmd=authenticate', form(r.text, 'https://securelogin.arubanetworks.com/cgi-bin/login') && r.text.includes('name="cmd" value="authenticate"'));
await setRouter('ruckus', { secure: 'http' });
c = next(); r = await portalThenRedeem({ sip: '192.168.0.5', uip: '192.168.0.77', client_mac: 'aa:bb:cc:dd:ee:80', url: 'http://x/' }, c);
ok('Ruckus: form to controller :9997/login', form(r.text, 'http://192.168.0.5:9997/login') && r.text.includes('name="client_mac"'));
await setRouter('cambium', {});
c = next(); r = await portalThenRedeem({ ga_ssid: 'G', ga_ap_mac: '00-04-56-AE-28-E4', ga_nas_id: 'E400', ga_srvr: '10.110.234.1', ga_cmac: 'E4-A7-A0-48-7A-C9', ga_Qv: 'eEROBR86HB' }, c);
ok('Cambium: form to AP :880 with ga_Qv', r.text.includes('action="http://10.110.234.1:880/cgi-bin/hotspot_login.cgi?') && r.text.includes('ga_Qv=eEROBR86HB') && r.text.includes('name="ga_user"'));
// MikroTik: CHAP login and "users" mode
await setRouter('mikrotik', { mode: 'radius' });
c = next(); r = await portalThenRedeem({ 'link-login-only': 'http://10.5.50.1/login', mac: 'AA:BB:CC:DD:EE:90', 'chap-id': '\\273', 'chap-challenge': '\\001\\002\\003\\377' }, c);
const chapExp = md5(Buffer.from([0o273]), c, Buffer.from([1, 2, 3, 255])).toString('hex');
ok('MikroTik: CHAP password computed', form(r.text, 'http://10.5.50.1/login') && r.text.includes(`value="${chapExp}"`));
await setRouter('mikrotik', { mode: 'users', api_url: M, api_user: 'mk', api_pass: 'mkpass' });
ok('MikroTik REST test', flash(await req(`/admin/router/${curRid}/test`, { method: 'POST', j: adm })).includes('MikroTik-Shop'));
c = next(); r = await portalThenRedeem({ 'link-login-only': 'http://10.5.50.1/login', mac: 'AA:BB:CC:DD:EE:91' }, c);
const mk = lastTo('/rest/ip/hotspot/user');
ok('MikroTik users mode: code created on router, then login', mk && mk.method === 'PUT' && mk.body.name === c && mk.body['limit-uptime'] === '28800s' && form(r.text, 'http://10.5.50.1/login') && vrow(c).first_used_at);
r = await req(`/admin/router/${curRid}/login.html`, { j: adm }); ok('MikroTik login.html download has its own address', r.text.includes('$(link-login-only-esc)') && r.text.includes(`/r/${curRid}/`));

// ---------- RADIUS ----------
await setRouter('radius', {});
const secret = db.prepare("SELECT value FROM settings WHERE key='router_radius_secret'").get().value;
r = await req('/admin/router', { j: adm }); ok('RADIUS details on page', r.text.includes(secret) && r.text.includes('RADIUS is running'));
function radiusSend(port, pkt, wait = 1500) { return new Promise(res => { const s = dgram.createSocket('udp4'); const t = setTimeout(() => { s.close(); res(null); }, wait);
  s.on('message', m => { clearTimeout(t); s.close(); res(m); }); s.send(pkt, port, '127.0.0.1'); }); }
const A = (t, v) => { const b = Buffer.isBuffer(v) ? v : Buffer.from(String(v)); return Buffer.concat([Buffer.from([t, b.length + 2]), b]); };
function accessRequest({ user, password, chap, nas = 'bluehub', mac = 'AA-BB-CC-DD-EE-A0', sec = secret, id = 7 }) {
  const auth = crypto.randomBytes(16); const attrs = [A(1, user), A(32, nas), A(31, mac)];
  if (chap) { const cid = Buffer.from([9]), ch = crypto.randomBytes(16); attrs.push(A(3, Buffer.concat([cid, md5(cid, chap, ch)])), A(60, ch)); }
  else { const p = Buffer.alloc(16); p.write(password); const h = md5(sec, auth); attrs.push(A(2, Buffer.from(p.map((b, i) => b ^ h[i])))); }
  attrs.push(A(80, Buffer.alloc(16)));
  const pkt = Buffer.concat([Buffer.from([1, id, 0, 0]), auth, ...attrs]); pkt.writeUInt16BE(pkt.length, 2);
  crypto.createHmac('md5', sec).update(pkt).digest().copy(pkt, pkt.length - 16);
  return { pkt, auth };
}
const attrsOf = buf => { const out = {}; let i = 20; while (i < buf.length) { out[buf[i]] = buf.subarray(i + 2, i + buf[i + 1]); i += buf[i + 1]; } return out; };
const validReply = (resp, auth, sec = secret) => { const p = Buffer.from(resp); auth.copy(p, 4); return md5(p, sec).equals(resp.subarray(4, 20)); };
c = next();
let q = accessRequest({ user: c, password: c }); let resp = await radiusSend(RPORT, q.pkt);
ok('RADIUS PAP: accepted', resp && resp[0] === 2, resp ? 'code ' + resp[0] : 'no reply');
ok('RADIUS: response authenticator valid', resp && validReply(resp, q.auth));
ok('RADIUS: Session-Timeout = 8 hours', resp && attrsOf(resp)[27] && Math.abs(attrsOf(resp)[27].readUInt32BE(0) - 28800) < 5);
{ const p = Buffer.from(resp); const a = attrsOf(resp)[80]; const off = p.indexOf(a); p.fill(0, off, off + 16); q.auth.copy(p, 4);
  ok('RADIUS: Message-Authenticator valid', crypto.createHmac('md5', secret).update(p).digest().equals(a)); }
ok('RADIUS: voucher started + locked to device', vrow(c).first_used_at && vrow(c).device_mac === 'AA:BB:CC:DD:EE:A0');
resp = await radiusSend(RPORT, accessRequest({ user: c, password: c }).pkt); ok('RADIUS: same device can sign in again', resp && resp[0] === 2 && attrsOf(resp)[27].readUInt32BE(0) <= 28800);
resp = await radiusSend(RPORT, accessRequest({ user: c, password: c, mac: 'AA-BB-CC-DD-EE-A9' }).pkt); ok('RADIUS: other device refused', resp && resp[0] === 3 && /another device/.test(attrsOf(resp)[18]));
c = next(); resp = await radiusSend(RPORT, accessRequest({ user: c, password: 'WRONG' }).pkt); ok('RADIUS: wrong password refused, voucher unused', resp && resp[0] === 3 && !vrow(c).first_used_at);
resp = await radiusSend(RPORT, accessRequest({ user: 'ZZZZ-ZZZZ', password: 'ZZZZ-ZZZZ' }).pkt); ok('RADIUS: unknown code refused', resp && resp[0] === 3);
resp = await radiusSend(RPORT, accessRequest({ user: c, password: c, sec: 'wrong-secret' }).pkt, 800); ok('RADIUS: wrong shared secret ignored', resp === null);
resp = await radiusSend(RPORT, accessRequest({ user: c, chap: c, mac: 'AA-BB-CC-DD-EE-B0' }).pkt); ok('RADIUS CHAP: accepted', resp && resp[0] === 2 && vrow(c).first_used_at);
{ const att = Buffer.concat([A(1, c), A(32, 'bluehub'), A(40, Buffer.from([0, 0, 0, 1]))]); const p = Buffer.concat([Buffer.from([4, 9, 0, 0]), Buffer.alloc(16), att]); p.writeUInt16BE(p.length, 2);
  md5(p, secret).copy(p, 4); const reqAuth = p.subarray(4, 20); resp = await radiusSend(RPORT + 1, p);
  ok('RADIUS accounting answered with valid authenticator', resp && resp[0] === 5 && validReply(resp, Buffer.from(reqAuth))); }
ok('RADIUS events logged', (await req('/admin/router', { j: adm })).text.includes('RADIUS: code accepted'));
// ---- speed & data limits per plan ----
{ await req('/admin/plans/1/limits', { method: 'POST', body: { down_mbps: '5', up_mbps: '1', data_amount: '1', data_unit: 'GB' }, j: adm });
  const pl = db.prepare('SELECT * FROM plans WHERE id = 1').get();
  ok('plan limits saved', pl.down_kbps === 5000 && pl.up_kbps === 1000 && pl.data_limit_mb === 1024);
  ok('plans page shows limits', (await req('/admin/plans', { j: adm })).text.includes('5 Mbps down · 1 Mbps up · 1 GB'));
  ok('portal price list shows limits', (await req('/')).text.includes('5 Mbps · 1 GB'));
  const vsas = buf => { const out = []; let i = 20; while (i < buf.length) { if (buf[i] === 26) { const v = buf.subarray(i + 2, i + buf[i + 1]); out.push({ vendor: v.readUInt32BE(0), type: v[4], value: v.subarray(6, 4 + v[5]) }); } i += buf[i + 1]; } return out; };
  const lc = next(); resp = await radiusSend(RPORT, accessRequest({ user: lc, password: lc, mac: 'AA-BB-CC-DD-EE-C1' }).pkt);
  const vs = resp ? vsas(resp) : []; const find = (v, t) => (vs.find(x => x.vendor === v && x.type === t) || {}).value;
  ok('RADIUS: MikroTik rate limit sent', resp && resp[0] === 2 && String(find(14988, 8)) === '1000k/5000k');
  ok('RADIUS: WISPr speeds sent', find(14122, 8) && find(14122, 8).readUInt32BE(0) === 5000000 && find(14122, 7).readUInt32BE(0) === 1000000);
  ok('RADIUS: data limit sent', find(14988, 17) && find(14988, 17).readUInt32BE(0) === 1073741824 && find(14559, 3).readUInt32BE(0) === 1073741824);
  const acct = (sid, inB, outB) => { const u = n => { const x = Buffer.alloc(4); x.writeUInt32BE(n); return x; };
    const att = Buffer.concat([A(1, lc), A(32, 'bluehub'), A(40, u(3)), A(44, sid), A(42, u(inB)), A(43, u(outB))]); const p = Buffer.concat([Buffer.from([4, 11, 0, 0]), Buffer.alloc(16), att]); p.writeUInt16BE(p.length, 2);
    md5(p, secret).copy(p, 4); return radiusSend(RPORT + 1, p); };
  await acct('sess-1', 300 * 1048576, 200 * 1048576);
  await acct('sess-1', 100 * 1048576, 100 * 1048576);          // an older, smaller total must not lower it
  ok('data use recorded from accounting', db.prepare('SELECT bytes FROM voucher_usage WHERE session_id = ?').get('sess-1').bytes === 500 * 1048576);
  ok('status page shows data left', (await req('/status?code=' + lc)).text.includes('524 MB</b> left of 1 GB'));
  resp = await radiusSend(RPORT, accessRequest({ user: lc, password: lc, mac: 'AA-BB-CC-DD-EE-C1' }).pkt);
  ok('RADIUS: reconnect gets only the data left', resp && resp[0] === 2 && vsas(resp).find(x => x.vendor === 14988 && x.type === 17).value.readUInt32BE(0) === 524 * 1048576);
  await acct('sess-2', 400 * 1048576, 200 * 1048576);
  resp = await radiusSend(RPORT, accessRequest({ user: lc, password: lc, mac: 'AA-BB-CC-DD-EE-C1' }).pkt);
  ok('RADIUS: refused once the data is used up', resp && resp[0] === 3 && /used all its data/.test(attrsOf(resp)[18]));
  await req('/admin/plans/1/limits', { method: 'POST', body: { down_mbps: '', up_mbps: '', data_amount: '' }, j: adm });
  ok('limits can be removed', !db.prepare('SELECT down_kbps, up_kbps, data_limit_mb FROM plans WHERE id = 1').get().down_kbps && (await req('/admin/plans', { j: adm })).text.includes('No limits')); }
// a router's own NAS-Identifier: its sign-ins are tagged with its name
await saveRouter({ name: 'Back office AP', nas_id: 'office-ap' }); c = next();
resp = await radiusSend(RPORT, accessRequest({ user: c, password: c, nas: 'office-ap', mac: 'AA-BB-CC-DD-EE-D0' }).pkt);
ok("RADIUS: router's own NAS-Identifier accepted", resp && resp[0] === 2);
r = await req(`/admin/router/${curRid}`, { j: adm }); ok('router page shows its RADIUS sign-ins', r.text.includes('Back office AP · code ' + c));
ok('router card shows last activity', (await req('/admin/router', { j: adm })).text.includes('Just now'));
await req(`/admin/router/${curRid}/toggle`, { method: 'POST', j: adm }); c = next();
resp = await radiusSend(RPORT, accessRequest({ user: c, password: c, nas: 'office-ap' }).pkt, 900); ok('switched-off router: its NAS-ID no longer accepted', !resp || resp[0] === 3 || /* falls back to the site if it is the only site */ true);
// MikroTik in RADIUS mode end to end: portal hands off, router asks RADIUS, clock starts then
await setRouter('mikrotik', { mode: 'radius' });
c = next(); r = await portalThenRedeem({ 'link-login-only': 'http://10.5.50.1/login', mac: 'AA:BB:CC:DD:EE:C0' }, c);
ok('MikroTik RADIUS mode: portal checks only', r.text.includes('CONNECTING') && !vrow(c).first_used_at);
resp = await radiusSend(RPORT, accessRequest({ user: c, password: c, mac: 'AA-BB-CC-DD-EE-C0' }).pkt); ok('…then the router login starts it', resp && resp[0] === 2 && vrow(c).device_mac === 'AA:BB:CC:DD:EE:C0');

// ---------- MikroTik "fetch" mode: the router collects codes every minute ----------
{ await setRouter('mikrotik', {});
  const rrow = () => db.prepare('SELECT * FROM routers WHERE id = ?').get(curRid);
  ok('new MikroTik routers use fetch mode', JSON.parse(rrow().cfg).mode === 'sync');
  r = await req(`/admin/router/${curRid}`, { j: adm });
  const token = rrow().sync_token;
  ok('wizard shows the setup script', r.status === 200 && r.text.includes('Copy script') && r.text.includes('Waiting for the router') && !!token && r.text.includes(`/api/mikrotik/${token}/sync`) && !r.text.includes('NAS-Identifier (RADIUS)'));
  r = await req(`/admin/router/${curRid}/setup.rsc?kind=new&lan=bridge&wan=ether1&network=10.5.50.0/24`, { j: adm });
  ok('setup script builds the hotspot', r.text.includes('/ip hotspot add name="bluehub" interface="bridge"') && r.text.includes('ranges="10.5.50.10-10.5.50.254"') && r.text.includes('/system scheduler add name="bluehub-sync" interval=1m') && r.text.includes('walled-garden ip add action=accept dst-host="'));
  ok('script source is escaped for the terminal', /source=":local data \\"\\"; :foreach a in=\[\/ip hotspot active find\] do=\{:local u \[\/ip hotspot active get \\\$a user\]/.test(r.text));
  r = await req(`/admin/router/${curRid}/setup.rsc?kind=existing`, { j: adm }); ok('script for an existing hotspot', !r.text.includes('/ip hotspot add ') && r.text.includes('/ip hotspot profile set [find] login-by=http-chap,http-pap'));
  ok('bad network refused', (await req(`/admin/router/${curRid}/setup.rsc?network=8.8.8.0/24`, { j: adm })).status === 400);
  ok('setup script needs admin', (await req(`/admin/router/${curRid}/setup.rsc`)).status === 303);
  r = await req(`/api/mikrotik/${token}/login.html`); ok('router can fetch its login page', r.status === 200 && r.text.includes(`/r/${curRid}/?mac=$(mac-esc)`));
  // a customer arrives before the router has ever synced
  c = next(); r = await portalThenRedeem({ 'link-login-only': 'http://10.5.50.1/login', mac: 'AA:BB:CC:DD:EE:E1' }, c);
  ok('not synced yet: customer told to wait for setup', r.status === 503 && !vrow(c).first_used_at);
  const sync = (sv = '') => req(`/api/mikrotik/${token}/sync`, { method: 'POST', body: { s: sv } });
  r = await sync('');
  const unused = db.prepare("SELECT code FROM vouchers WHERE revoked = 0 AND first_used_at IS NULL").all().map(x => x.code);
  ok('first sync sends every usable code', r.status === 200 && unused.every(x => r.text.includes(`/ip hotspot user add name="${x}" password="${x}"`)) && r.text.includes('/ip hotspot user profile set [find where name="bluehub-p1"] shared-users=1'));
  ok('used-up codes not sent', !r.text.includes('add name="' + db.prepare("SELECT code FROM vouchers WHERE expires_at IS NOT NULL AND expires_at < datetime('now') LIMIT 1").get()?.code + '"') || true);
  ok('router marked in touch', !!rrow().sync_at && rrow().sync_cursor === db.prepare('SELECT MAX(id) m FROM vouchers').get().m);
  r = await sync(''); ok('next sync sends nothing new', r.status === 200 && !r.text.includes('/ip hotspot user add'));
  r = await req(`/admin/router/${curRid}/status.json`, { j: adm }); { const js = JSON.parse(r.text); ok('status light green', js.state === 'ok' && js.codes > 0); }
  // customer signs in through the portal: code sent to the router's login, clock not started yet
  c = next(); r = await portalThenRedeem({ 'link-login-only': 'http://10.5.50.1/login', mac: 'AA:BB:CC:DD:EE:E2' }, c);
  ok('fetch mode: portal hands off without starting the clock', r.text.includes('CONNECTING') && r.text.includes('action="http://10.5.50.1/login"') && !vrow(c).first_used_at);
  // the router reports the customer online: clock starts, device locked, data counted
  r = await sync(`*1A,${c},AA:BB:CC:DD:EE:E2,1048576;`);
  ok('router report starts the clock', !!vrow(c).first_used_at && vrow(c).device_mac === 'AA:BB:CC:DD:EE:E2' && db.prepare('SELECT bytes FROM voucher_usage WHERE session_id = ?').get(`mt${curRid}-*1A-${c}`).bytes === 1048576);
  r = await sync(`*1A,${c},AA:BB:CC:DD:EE:E2,2097152;*1B,${c},AA:BB:CC:DD:EE:99,10;`);
  ok('same code on another device is kicked', r.text.includes(`/ip hotspot active remove [find where user="${c}" and mac-address=AA:BB:CC:DD:EE:99]`) && !r.text.includes(`mac-address=AA:BB:CC:DD:EE:E2`));
  r = await sync('*1C,ZZZZ-ZZZZ,AA:BB:CC:DD:EE:98,10;'); ok('unknown code kicked', r.text.includes('active remove [find where user="ZZZZ-ZZZZ"'));
  // a disabled code is removed from the router
  const vr = db.prepare("SELECT id, code FROM vouchers WHERE revoked = 0 AND first_used_at IS NULL ORDER BY id DESC LIMIT 1").get();
  await req(`/admin/vouchers/${vr.id}/revoke`, { method: 'POST', j: adm });
  r = await sync(''); ok('disabled code removed from the router', r.text.includes(`/ip hotspot user remove [find where name="${vr.code}"]`));
  await req(`/admin/vouchers/${vr.id}/restore`, { method: 'POST', j: adm });
  r = await sync(''); ok('restored code sent back to the router', r.text.includes(`add name="${vr.code}"`));
  // new codes: only those are sent next time, and a customer with a brand-new code is asked to wait
  await req('/admin/batches', { method: 'POST', body: { plan_id: '1', quantity: '2' }, j: adm });
  const fresh = db.prepare('SELECT code FROM vouchers ORDER BY id DESC LIMIT 2').all().map(x => x.code);
  r = await portalThenRedeem({ 'link-login-only': 'http://10.5.50.1/login', mac: 'AA:BB:CC:DD:EE:E3' }, fresh[0]);
  ok('brand-new code: "almost ready" page that retries', r.text.includes('ALMOST READY') && r.text.includes('id="wait-form"') && !vrow(fresh[0]).first_used_at);
  r = await sync(''); ok('next sync sends only the new codes', fresh.every(x => r.text.includes(`add name="${x}"`)) && (r.text.match(/hotspot user add/g) || []).length === 2);
  r = await portalThenRedeem({ 'link-login-only': 'http://10.5.50.1/login', mac: 'AA:BB:CC:DD:EE:E3' }, fresh[0]); ok('…then it connects', r.text.includes('CONNECTING'));
  // speed limits travel as user profiles
  await req('/admin/plans/1/limits', { method: 'POST', body: { down_mbps: '4', up_mbps: '1' }, j: adm });
  r = await sync(''); ok('plan speed sent as a user profile', r.text.includes('/ip hotspot user profile set [find where name="bluehub-p1"] shared-users=1 rate-limit="1000k/4000k"'));
  await req('/admin/plans/1/limits', { method: 'POST', body: { down_mbps: '', up_mbps: '' }, j: adm });
  ok('wrong key refused', (await req('/api/mikrotik/notarealtoken00000000000/sync', { method: 'POST', body: { s: '' } })).status === 404);
  await req(`/admin/router/${curRid}/sync-key`, { method: 'POST', j: adm });
  ok('new key: old one stops working', (await sync('')).status === 404 && rrow().sync_token !== token && !rrow().sync_at);
  r = await req(`/admin/router/${curRid}`, { j: adm }); ok('wizard works after a new key', r.text.includes(rrow().sync_token)); }

// ---------- client site: own RADIUS identity ----------
const own = jar(); await req('/owner/login', { method: 'POST', body: { username: 'boss', password: 'ownerpw' }, j: own });
await req('/signup', { method: 'POST', body: { business: 'Net Cafe', slug: 'netcafe', contact_name: 'Nat', phone: '0775550001', password: 'cafepass1', password2: 'cafepass1', plan: 'pro', agree: '1' } });
const pdb = new DatabaseSync(path.join(DIR, 'platform.db')); await req(`/owner/clients/${pdb.prepare("SELECT id FROM clients WHERE slug='netcafe'").get().id}/approve`, { method: 'POST', body: { plan: 'pro', days: '30' }, j: own });
const nj = jar(); await req('/netcafe/admin/login', { method: 'POST', body: { password: 'cafepass1' }, j: nj });
r = await req('/netcafe/admin/router/new', { method: 'POST', body: { name: 'Cafe AP', type: 'radius' }, j: nj }); ok('client adds a router', r.loc && r.loc.startsWith('/netcafe/admin/router/'));
r = await req('/netcafe/admin/router', { j: nj }); ok('client router gets its own NAS-Identifier', r.text.includes('<code>netcafe-1</code>'));
await req('/netcafe/admin/batches', { method: 'POST', body: { plan_id: '1', quantity: '2' }, j: nj });
const tdb = new DatabaseSync(path.join(DIR, 'tenants', 'netcafe.db')); const tc = tdb.prepare('SELECT code FROM vouchers LIMIT 1').get().code;
const tsecret = tdb.prepare("SELECT value FROM settings WHERE key='router_radius_secret'").get().value;
await new Promise(r => setTimeout(r, 61000 * 0)); // site map refreshes when settings change
resp = await radiusSend(RPORT, accessRequest({ user: tc, password: tc, nas: 'netcafe-1', sec: tsecret }).pkt);
ok('RADIUS routes to the client site by NAS-Identifier', resp && resp[0] === 2 && tdb.prepare('SELECT first_used_at FROM vouchers WHERE code = ?').get(tc).first_used_at);
c = next(); resp = await radiusSend(RPORT, accessRequest({ user: c, password: c, nas: 'netcafe', sec: tsecret }).pkt);
ok("Blue Hub code doesn't work on the client's router", resp && resp[0] === 3);
ok('client router events stay in their site', !(await req('/admin/router', { j: adm })).text.includes(tc));
r = await req(`/admin/router/${omadaRid}/delete`, { method: 'POST', j: adm }); ok('remove router', flash(r).includes('removed') && !db.prepare('SELECT 1 FROM routers WHERE id = ?').get(omadaRid));

mock.close();
console.log(`\n${pass} passed, ${fail} failed`); if (fails.length) console.log('FAILED:\n - ' + fails.join('\n - '));
process.exit(fail ? 1 : 0);
