// Built-in RADIUS server (RFC 2865/2866): routers ask it whether a voucher code may go online.
// Username = password = voucher code. Replies with Session-Timeout = time left on the voucher.
// Turn on with RADIUS_PORT (e.g. 1812; accounting uses the next port). Needs hosting that allows UDP
// (a VPS or a PC at the site); web-only hosts such as Render can't receive RADIUS.
const dgram = require('node:dgram');
const crypto = require('node:crypto');

const T = { USER_NAME: 1, USER_PASSWORD: 2, CHAP_PASSWORD: 3, NAS_IP: 4, REPLY_MESSAGE: 18, SESSION_TIMEOUT: 27, IDLE_TIMEOUT: 28,
  CALLING_STATION_ID: 31, NAS_IDENTIFIER: 32, ACCT_STATUS_TYPE: 40, ACCT_INTERIM: 85, CHAP_CHALLENGE: 60, MESSAGE_AUTHENTICATOR: 80, FRAMED_IP: 8,
  VSA: 26, ACCT_INPUT_OCTETS: 42, ACCT_OUTPUT_OCTETS: 43, ACCT_SESSION_ID: 44, ACCT_INPUT_GW: 52, ACCT_OUTPUT_GW: 53 };
// Vendor numbers for the speed / data attributes most hotspot routers understand
const VENDOR = { MIKROTIK: 14988, WISPR: 14122, CHILLI: 14559 };
const CODE = { ACCESS_REQUEST: 1, ACCESS_ACCEPT: 2, ACCESS_REJECT: 3, ACCOUNTING_REQUEST: 4, ACCOUNTING_RESPONSE: 5 };
const md5 = (...b) => crypto.createHash('md5').update(Buffer.concat(b.map(x => Buffer.isBuffer(x) ? x : Buffer.from(x)))).digest();

function parse(buf) {
  if (buf.length < 20) throw new Error('short packet');
  const len = buf.readUInt16BE(2); if (len < 20 || len > buf.length) throw new Error('bad length');
  const attrs = []; let i = 20;
  while (i + 2 <= len) { const t = buf[i], l = buf[i + 1]; if (l < 2 || i + l > len) throw new Error('bad attribute'); attrs.push({ type: t, value: buf.subarray(i + 2, i + l), offset: i }); i += l; }
  const get = t => (attrs.find(a => a.type === t) || {}).value;
  return { code: buf[0], id: buf[1], len, authenticator: buf.subarray(4, 20), attrs, get, raw: buf.subarray(0, len) };
}
const attr = (t, v) => { const b = Buffer.isBuffer(v) ? v : Buffer.from(String(v)); return Buffer.concat([Buffer.from([t, b.length + 2]), b]); };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(Math.max(0, Math.min(0xffffffff, Math.floor(n)))); return b; };

// PAP: password XOR md5(secret + authenticator), chained per 16 bytes
function decodePap(enc, secret, auth) {
  const out = Buffer.alloc(enc.length); let prev = auth;
  for (let i = 0; i < enc.length; i += 16) { const h = md5(Buffer.from(secret), prev); for (let j = 0; j < 16 && i + j < enc.length; j++) out[i + j] = enc[i + j] ^ h[j]; prev = enc.subarray(i, i + 16); }
  return out.toString('utf8').replace(/\0+$/, '');
}
const encodePap = (pw, secret, auth) => {            // used by tests
  const p = Buffer.alloc(Math.ceil(Math.max(1, Buffer.byteLength(pw)) / 16) * 16); p.write(pw);
  const out = Buffer.alloc(p.length); let prev = auth;
  for (let i = 0; i < p.length; i += 16) { const h = md5(Buffer.from(secret), prev); for (let j = 0; j < 16; j++) out[i + j] = p[i + j] ^ h[j]; prev = out.subarray(i, i + 16); }
  return out;
};
function checkChap(chapPw, challenge, password) {
  if (!chapPw || chapPw.length !== 17) return false;
  return crypto.timingSafeEqual(md5(chapPw.subarray(0, 1), Buffer.from(password), challenge), chapPw.subarray(1));
}
// Message-Authenticator: HMAC-MD5 over the packet with the attribute zeroed
function messageAuth(packet, secret, auth) {
  const p = Buffer.from(packet); auth.copy(p, 4); return crypto.createHmac('md5', secret).update(p).digest();
}
function verifyMessageAuth(req, secret) {
  const a = req.attrs.find(x => x.type === T.MESSAGE_AUTHENTICATOR); if (!a) return null;
  const p = Buffer.from(req.raw); p.fill(0, a.offset + 2, a.offset + 18);
  const want = crypto.createHmac('md5', secret).update(p).digest();
  return a.value.length === 16 && crypto.timingSafeEqual(want, a.value);
}
function build(code, req, attrs, secret) {
  const ma = attr(T.MESSAGE_AUTHENTICATOR, Buffer.alloc(16));
  const body = Buffer.concat([...attrs, ma]);
  const p = Buffer.concat([Buffer.from([code, req.id, 0, 0]), Buffer.alloc(16), body]); p.writeUInt16BE(p.length, 2);
  // Message-Authenticator uses the request authenticator; then the response authenticator over everything
  messageAuth(p, secret, req.authenticator).copy(p, p.length - 16);
  req.authenticator.copy(p, 4);
  md5(p, Buffer.from(secret)).copy(p, 4);
  return p;
}

/**
 * start({ port, findSite(nasId, ip) -> { secret, run(fn) } | null, authorize(code, password, mac, ip, site) -> {ok, seconds, error}, log })
 */
function start({ port, host = '0.0.0.0', findSite, authorize, onAccounting = () => {}, log = () => {} }) {
  const auth = dgram.createSocket('udp4'), acct = dgram.createSocket('udp4');
  auth.on('message', async (msg, rinfo) => {
    let req; try { req = parse(msg); } catch { return; }
    if (req.code !== CODE.ACCESS_REQUEST) return;
    const nasId = (req.get(T.NAS_IDENTIFIER) || '').toString();
    const site = findSite(nasId, rinfo.address); if (!site) return log('reject', { why: `unknown NAS "${nasId}" from ${rinfo.address}` });
    const secret = site.secret;
    if (verifyMessageAuth(req, secret) === false) return log('reject', { why: 'bad Message-Authenticator (wrong secret?)', nasId }, site);
    const user = (req.get(T.USER_NAME) || '').toString().trim();
    const mac = (req.get(T.CALLING_STATION_ID) || '').toString();
    const ipb = req.get(T.FRAMED_IP); const ip = ipb && ipb.length === 4 ? [...ipb].join('.') : '';
    let pwOk = false;
    const papEnc = req.get(T.USER_PASSWORD), chap = req.get(T.CHAP_PASSWORD);
    const reply = (code, attrs) => auth.send(build(code, req, attrs, secret), rinfo.port, rinfo.address);
    try {
      const r = await site.run(() => authorize(user, mac, ip));
      if (r.ok) {
        const pw = r.password || user;
        pwOk = papEnc ? decodePap(papEnc, secret, req.authenticator).toUpperCase().replace(/[^A-Z0-9]/g, '') === pw.replace(/[^A-Z0-9]/g, '')
          : chap ? (checkChap(chap, req.get(T.CHAP_CHALLENGE) || req.authenticator, pw) || checkChap(chap, req.get(T.CHAP_CHALLENGE) || req.authenticator, pw.replace('-', ''))) : false;
      }
      if (r.ok && pwOk) {
        const commit = await site.run(() => authorize(user, mac, ip, true, site));   // now start the clock / bind the device
        if (!commit.ok) { log('reject', { user, why: commit.error, nasId }, site); return reply(CODE.ACCESS_REJECT, [attr(T.REPLY_MESSAGE, commit.error)]); }
        log('accept', { user, mac, nasId, seconds: commit.seconds }, site);
        return reply(CODE.ACCESS_ACCEPT, [attr(T.SESSION_TIMEOUT, u32(commit.seconds)), attr(T.ACCT_INTERIM, u32(300)), attr(T.REPLY_MESSAGE, 'Welcome'), ...limitAttrs(commit)]);
      }
      const why = r.ok ? 'Wrong password for this code' : r.error;
      log('reject', { user, mac, why, nasId }, site);
      reply(CODE.ACCESS_REJECT, [attr(T.REPLY_MESSAGE, why)]);
    } catch (e) { log('error', { why: e.message }, site); }
  });
  acct.on('message', (msg, rinfo) => {
    let req; try { req = parse(msg); } catch { return; }
    if (req.code !== CODE.ACCOUNTING_REQUEST) return;
    const site = findSite((req.get(T.NAS_IDENTIFIER) || '').toString(), rinfo.address); if (!site) return;
    // Accounting requests are signed with the shared secret: check it before answering
    const p = Buffer.from(req.raw); p.fill(0, 4, 20);
    if (!md5(p, Buffer.from(site.secret)).equals(req.authenticator)) return log('reject', { why: 'accounting with wrong secret' }, site);
    const st = req.get(T.ACCT_STATUS_TYPE), n = t => { const b = req.get(t); return b && b.length === 4 ? b.readUInt32BE(0) : 0; };
    const bytes = (n(T.ACCT_INPUT_GW) + n(T.ACCT_OUTPUT_GW)) * 4294967296 + n(T.ACCT_INPUT_OCTETS) + n(T.ACCT_OUTPUT_OCTETS);
    try { onAccounting({ site, user: (req.get(T.USER_NAME) || '').toString(), status: st ? st.readUInt32BE(0) : 0, sessionId: (req.get(T.ACCT_SESSION_ID) || '').toString(), bytes }); } catch {}
    const r = Buffer.concat([Buffer.from([CODE.ACCOUNTING_RESPONSE, req.id, 0, 20]), req.authenticator]);
    md5(r, Buffer.from(site.secret)).copy(r, 4);
    acct.send(r, rinfo.port, rinfo.address);
  });
  auth.on('error', e => log('error', { why: 'RADIUS: ' + e.message })); acct.on('error', e => log('error', { why: 'RADIUS accounting: ' + e.message }));
  auth.bind(port, host); acct.bind(port + 1, host);
  return { close: () => { try { auth.close(); acct.close(); } catch {} } };
}

const vsa = (vendor, type, value) => { const v = Buffer.isBuffer(value) ? value : Buffer.from(String(value)); return attr(T.VSA, Buffer.concat([u32(vendor), Buffer.from([type, v.length + 2]), v])); };
// Speed and data limits in the attributes MikroTik, CoovaChilli and WISPr routers read
function limitAttrs({ down_kbps, up_kbps, data_left_bytes } = {}) {
  const out = [];
  if (down_kbps || up_kbps) {
    out.push(vsa(VENDOR.MIKROTIK, 8, `${up_kbps ? up_kbps + 'k' : '0'}/${down_kbps ? down_kbps + 'k' : '0'}`));   // Mikrotik-Rate-Limit: upload/download
    if (up_kbps) out.push(vsa(VENDOR.WISPR, 7, u32(Math.min(up_kbps * 1000, 4294967295))));      // WISPr-Bandwidth-Max-Up (bit/s)
    if (down_kbps) out.push(vsa(VENDOR.WISPR, 8, u32(Math.min(down_kbps * 1000, 4294967295))));  // WISPr-Bandwidth-Max-Down
    if (up_kbps) out.push(vsa(VENDOR.CHILLI, 4, u32(Math.min(up_kbps * 1000, 4294967295))));     // ChilliSpot-Bandwidth-Max-Up
    if (down_kbps) out.push(vsa(VENDOR.CHILLI, 5, u32(Math.min(down_kbps * 1000, 4294967295))));  // ChilliSpot-Bandwidth-Max-Down
  }
  if (data_left_bytes > 0) {
    const b = Math.floor(data_left_bytes), lo = b % 4294967296, hi = Math.floor(b / 4294967296);
    out.push(vsa(VENDOR.MIKROTIK, 17, u32(lo)));                                  // Mikrotik-Total-Limit
    if (hi) out.push(vsa(VENDOR.MIKROTIK, 18, u32(hi)));                          // Mikrotik-Total-Limit-Gigawords
    out.push(vsa(VENDOR.CHILLI, 3, u32(Math.min(b, 4294967295))));                // ChilliSpot-Max-Total-Octets
  }
  return out;
}

module.exports = { start, parse, attr, build, encodePap, decodePap, md5, limitAttrs, vsa, VENDOR, T, CODE };
