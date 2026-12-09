// Time-based one-time codes (RFC 6238), the 6-digit codes authenticator apps show
// (Google Authenticator, Microsoft Authenticator, Authy, 2FAS...). No outside service needed.
const crypto = require('node:crypto');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function unbase32(s) {
  const clean = String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, ''); let bits = 0, val = 0; const out = [];
  for (const ch of clean) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
const newSecret = () => base32(crypto.randomBytes(20));

function codeAt(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const stepNow = (t = Date.now()) => Math.floor(t / 30000);

// Accepts the code for now, 30 s before or 30 s after (phone clocks drift). Returns the step it matched, or null.
// Pass the last step already used so the same code can't be used twice.
function verify(secret, code, { lastStep = -1, t = Date.now() } = {}) {
  code = String(code || '').replace(/\D/g, '');
  if (code.length !== 6 || !secret) return null;
  for (const d of [0, -1, 1]) {
    const s = stepNow(t) + d;
    if (s <= lastStep) continue;
    if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code))) return s;
  }
  return null;
}

// What the QR code holds, so the app adds the account with a name
const uri = (secret, account, issuer) => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

// One-time backup codes, like "k7mq-2xpd". We keep only their hashes.
const backupCodes = (n = 8) => Array.from({ length: n }, () => { const a = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.randomBytes(8); let s = ''; for (let i = 0; i < 8; i++) s += a[b[i] % a.length]; return s.slice(0, 4) + '-' + s.slice(4); });
const hashCode = c => crypto.createHash('sha256').update(String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');

module.exports = { newSecret, codeAt, stepNow, verify, uri, backupCodes, hashCode, base32, unbase32 };
