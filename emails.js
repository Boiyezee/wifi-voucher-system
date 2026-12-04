// Email messages for client sign-ups, and the helper that sends them in the background.
const mailer = require('./mailer');
const platform = require('./platform');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = iso => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';

// Simple, email-client-safe layout (tables + inline styles)
function wrap({ brand, title, intro, rows = [], button, outro }) {
  const table = rows.length ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:18px 0">${rows.map(([k, v]) =>
    `<tr><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:14px;width:38%">${esc(k)}</td><td style="padding:8px 0;border-bottom:1px solid #e5e7eb;color:#111827;font-size:14px;font-weight:600">${esc(v)}</td></tr>`).join('')}</table>` : '';
  const btn = button ? `<p style="margin:22px 0"><a href="${esc(button.href)}" style="display:inline-block;background:#020560;color:#ffcc00;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">${esc(button.label)}</a></p>` : '';
  const html = `<!doctype html><html><body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px"><tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#020560;color:#ffffff;padding:18px 24px;font-size:18px;font-weight:700">${esc(brand)}</td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 10px;font-size:20px;color:#111827">${esc(title)}</h1>
<p style="margin:0;color:#374151;font-size:15px;line-height:1.55">${esc(intro)}</p>
${table}${btn}${outro ? `<p style="margin:0;color:#374151;font-size:15px;line-height:1.55">${esc(outro)}</p>` : ''}
</td></tr>
<tr><td style="padding:14px 24px;background:#f9fafb;color:#9ca3af;font-size:12px">Sent by ${esc(brand)}.</td></tr>
</table></td></tr></table></body></html>`;
  const text = [title, '', intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), ...(button ? ['', `${button.label}: ${button.href}`] : []), ...(outro ? ['', outro] : [])].join('\n');
  return { html, text };
}

const templates = {
  ownerSignup({ c, origin, brand, planName }) {
    return { subject: `New sign-up: ${c.business} (${c.slug})`, ...wrap({ brand,
      title: 'A new client signed up',
      intro: `${c.business} wants a WiFi voucher site. It's waiting for your approval.`,
      rows: [['Business', c.business], ['Address', `${origin}/${c.slug}/`], ['Contact', c.contact_name], ['Phone', c.phone], ['Email', c.email || '—'], ['Plan', planName]],
      button: { label: 'Review in Control Panel', href: `${origin}/owner/clients/${c.id}` } }) };
  },
  clientReceived({ c, origin, brand, settings }) {
    return { subject: `We received your sign-up, ${c.business}`, ...wrap({ brand,
      title: `Thanks, ${c.contact_name.split(' ')[0]}!`,
      intro: `Your WiFi voucher site has been created and is waiting for approval. We'll contact you on ${c.phone}.`,
      rows: [['Your site', `${origin}/${c.slug}/`], ['Your admin', `${origin}/${c.slug}/admin`]],
      outro: `Once approved, sign in to your admin with the password you chose.${settings.contact_local ? ` Questions? Call or WhatsApp ${settings.contact_local}.` : ''}` }) };
  },
  clientApproved({ c, origin, brand, planName, settings }) {
    return { subject: `Your WiFi site is live: ${c.business}`, ...wrap({ brand,
      title: 'Your site is live',
      intro: `Good news: ${c.business} is approved and your voucher site is now online.`,
      rows: [['Customer page', `${origin}/${c.slug}/`], ['Your admin', `${origin}/${c.slug}/admin`], ['Plan', planName], ['Paid until', day(c.expires_at)]],
      button: { label: 'Open your admin', href: `${origin}/${c.slug}/admin` },
      outro: `Start by setting your prices under Plans and your colours under Branding.${settings.contact_local ? ` Need help? Call or WhatsApp ${settings.contact_local}.` : ''}` }) };
  },
  clientRejected({ c, brand, settings }) {
    return { subject: `About your sign-up: ${c.business}`, ...wrap({ brand,
      title: 'We could not approve your sign-up',
      intro: `Sorry, we weren't able to approve the WiFi voucher site for ${c.business} at this time.`,
      outro: settings.contact_local ? `If you think this is a mistake, please call or WhatsApp ${settings.contact_local}.` : 'If you think this is a mistake, please get in touch.' }) };
  },
  test({ brand }) {
    return { subject: `Test email from ${brand}`, ...wrap({ brand, title: 'Email is working', intro: 'This is a test from your Control Panel. Sign-up notifications will arrive like this.' }) };
  },
};

// Send in the background; every attempt goes in the email log
function deliver(kind, to, msg, brand) {
  const recipients = [].concat(to).filter(Boolean);
  if (!recipients.length) return Promise.resolve({ ok: false, error: 'No recipient' });
  return mailer.send({ to: recipients, subject: msg.subject, html: msg.html, text: msg.text, fromName: brand })
    .then(r => { platform.logEmail(kind, recipients.join(', '), msg.subject, r); if (!r.ok) console.error('email failed:', kind, r.error); return r; })
    .catch(e => { const r = { ok: false, error: String(e.message || e) }; platform.logEmail(kind, recipients.join(', '), msg.subject, r); return r; });
}

// Events. `ctx` = { origin, brand }
function onSignup(c, ctx) {
  const s = platform.settings(); const planName = platform.planById(c.plan).name;
  if (s.email_owner_signup === '1') deliver('owner: new sign-up', platform.notifyList(), templates.ownerSignup({ c, planName, ...ctx }), ctx.brand);
  if (s.email_client_received === '1' && c.email) deliver('client: sign-up received', c.email, templates.clientReceived({ c, settings: s, ...ctx }), ctx.brand);
}
function onApproved(c, ctx) {
  const s = platform.settings();
  if (s.email_client_approved === '1' && c.email) deliver('client: approved', c.email, templates.clientApproved({ c, planName: platform.planById(c.plan).name, settings: s, ...ctx }), ctx.brand);
}
function onRejected(c, ctx) {
  const s = platform.settings();
  if (s.email_client_rejected === '1' && c.email) deliver('client: rejected', c.email, templates.clientRejected({ c, settings: s, ...ctx }), ctx.brand);
}
const sendTest = (to, ctx) => deliver('test', to, templates.test(ctx), ctx.brand);

module.exports = { onSignup, onApproved, onRejected, sendTest, templates };
