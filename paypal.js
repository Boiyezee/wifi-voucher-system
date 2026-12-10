// PayPal Checkout (Orders API v2), no extra packages.
// Switches on when these are set on the server (Render > Environment):
//   PAYPAL_CLIENT_ID, PAYPAL_SECRET   from developer.paypal.com > Apps & Credentials
//   PAYPAL_ENV = live                 (anything else = sandbox, for testing with fake money)
// The client is sent to PayPal, approves, comes back, and we capture the money and renew their site at once.
const API = () => (process.env.PAYPAL_API_URL || (process.env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com')).replace(/\/+$/, '');
const ready = () => !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_SECRET);
const live = () => process.env.PAYPAL_ENV === 'live';

async function call(path, { method = 'GET', headers = {}, body } = {}) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(API() + path, { method, headers: { accept: 'application/json', ...headers }, body, signal: ctrl.signal });
    const text = await r.text(); let j = {}; try { j = JSON.parse(text || '{}'); } catch {}
    if (!r.ok) { const e = new Error((j.details && j.details[0] && j.details[0].description) || j.message || j.error_description || `PayPal error ${r.status}`); e.issue = j.details && j.details[0] && j.details[0].issue; e.status = r.status; throw e; }
    return j;
  } catch (e) { if (e.name === 'AbortError') throw new Error('PayPal did not answer in time. Please try again.'); throw e; }
  finally { clearTimeout(timer); }
}
let tok = null;
async function token() {
  if (tok && tok.exp > Date.now() + 60000) return tok.v;
  const j = await call('/v1/oauth2/token', { method: 'POST', body: 'grant_type=client_credentials',
    headers: { authorization: 'Basic ' + Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_SECRET}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' } });
  tok = { v: j.access_token, exp: Date.now() + (Number(j.expires_in) || 300) * 1000 }; return tok.v;
}
const authed = async (path, opts = {}) => call(path, { ...opts, headers: { authorization: 'Bearer ' + await token(), 'content-type': 'application/json', ...(opts.headers || {}) } });

// Returns { id, approveUrl }
async function createOrder({ amount, description, reference, returnUrl, cancelUrl }) {
  const j = await authed('/v2/checkout/orders', { method: 'POST', headers: { 'PayPal-Request-Id': 'bh-' + reference },
    body: JSON.stringify({ intent: 'CAPTURE',
      purchase_units: [{ reference_id: String(reference).slice(0, 120), custom_id: String(reference).slice(0, 120), description: String(description).slice(0, 120), amount: { currency_code: 'USD', value: Number(amount).toFixed(2) } }],
      payment_source: { paypal: { experience_context: { brand_name: 'Blue Hub', user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING', return_url: returnUrl, cancel_url: cancelUrl } } } }) });
  const link = (j.links || []).find(l => l.rel === 'payer-action' || l.rel === 'approve');
  if (!j.id || !link) throw new Error('PayPal did not return a payment page.');
  return { id: j.id, approveUrl: link.href };
}
// Captures an approved order. Returns { status, captureId, amount, currency, payer }
async function capture(orderId) {
  let j;
  try { j = await authed(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, { method: 'POST', headers: { 'PayPal-Request-Id': 'cap-' + orderId }, body: '{}' }); }
  catch (e) { if (e.issue === 'ORDER_ALREADY_CAPTURED') j = await authed(`/v2/checkout/orders/${encodeURIComponent(orderId)}`); else throw e; }
  const cap = (((j.purchase_units || [])[0] || {}).payments || {}).captures || [];
  const c = cap[0] || {};
  return { status: c.status || j.status, captureId: c.id || '', amount: c.amount ? c.amount.value : '', currency: c.amount ? c.amount.currency_code : '',
    payer: (j.payer && j.payer.email_address) || '', orderStatus: j.status };
}
module.exports = { ready, live, createOrder, capture };
