// Email sending over HTTPS (Brevo or Resend). Render's free plan blocks SMTP ports,
// so we use the providers' web APIs instead. Configure with environment variables:
//   EMAIL_API_KEY   your Brevo key (xkeysib-…) or Resend key (re_…)
//   EMAIL_FROM      the sender address you verified with the provider
//   EMAIL_FROM_NAME the sender name (default: your business name)
//   EMAIL_PROVIDER  optional: 'brevo' or 'resend' (detected from the key if not set)
const ENDPOINTS = { brevo: 'https://api.brevo.com/v3/smtp/email', resend: 'https://api.resend.com/emails' };

function config() {
  const key = process.env.EMAIL_API_KEY || '';
  const provider = (process.env.EMAIL_PROVIDER || (key.startsWith('re_') ? 'resend' : key ? 'brevo' : '')).toLowerCase();
  return { key, provider, from: process.env.EMAIL_FROM || '', fromName: process.env.EMAIL_FROM_NAME || '',
    url: process.env.EMAIL_API_URL || ENDPOINTS[provider] };      // EMAIL_API_URL: only for tests
}
const status = () => {
  const c = config();
  if (!c.key) return { ready: false, reason: 'EMAIL_API_KEY is not set' };
  if (!ENDPOINTS[c.provider]) return { ready: false, reason: `Unknown EMAIL_PROVIDER "${c.provider}" (use brevo or resend)` };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.from)) return { ready: false, reason: 'EMAIL_FROM is not set to a valid address' };
  return { ready: true, provider: c.provider === 'brevo' ? 'Brevo' : 'Resend', from: c.from };
};

// Returns { ok, error }
async function send({ to, subject, text, html, fromName }) {
  const st = status(); if (!st.ready) return { ok: false, error: st.reason };
  const c = config(); const list = [].concat(to).filter(Boolean);
  if (!list.length) return { ok: false, error: 'No recipient' };
  const name = c.fromName || fromName || 'WiFi';
  const body = c.provider === 'brevo'
    ? { sender: { name, email: c.from }, to: list.map(email => ({ email })), subject, htmlContent: html, textContent: text }
    : { from: `${name} <${c.from}>`, to: list, subject, html, text };
  const headers = c.provider === 'brevo'
    ? { 'api-key': c.key, 'content-type': 'application/json', accept: 'application/json' }
    : { authorization: `Bearer ${c.key}`, 'content-type': 'application/json' };
  try {
    const r = await fetch(c.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (r.ok) return { ok: true };
    let msg = ''; try { const j = await r.json(); msg = j.message || j.error || JSON.stringify(j); } catch {}
    return { ok: false, error: `${st.provider} said ${r.status}${msg ? ': ' + String(msg).slice(0, 200) : ''}` };
  } catch (e) { return { ok: false, error: e.name === 'TimeoutError' ? 'Timed out' : String(e.message || e).slice(0, 200) }; }
}

module.exports = { send, status };
