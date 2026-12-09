// Mobile money purchase pages (customer) and the admin Payments page.
const V = require('./views');
const { esc, money, layout, fmtDate } = V;   // brand name/contact are read live from V (they can change)

const METHODS = {
  mtn: { name: 'MTN MoMo', short: 'MoMo', ussd: '*156#', color: '#ffcb05', ink: '#1a1a1a', logo: '/static/pay-mtn.png' },
  orange: { name: 'Orange Money', short: 'Orange Money', ussd: '*144#', color: '#ff7900', ink: '#1a1a1a', logo: '/static/pay-orange.png' },
};

const mmLogo = (m, size, cls = 'mm-logo') => `<img class="${cls}" src="${METHODS[m].logo}" width="${size}" height="${size}" alt="${METHODS[m].name}">`;

// Which methods are switched on and have a receiving number
function enabledMethods(settings) {
  if (!V.tenant.has('mobile_money')) return [];
  return Object.keys(METHODS).filter(m => settings[`${m}_enabled`] === '1' && (settings[`${m}_number`] || '').trim());
}

const waHelp = (o) => `https://wa.me/${esc(V.CONTACT_INTL)}?text=${encodeURIComponent(
  `Hello ${V.BRAND}, I paid for a WiFi voucher. Reference ${o.ref}${o.txn_id ? ', transaction ID ' + o.txn_id : ''}.`)}`;

const logo = () => `<img class="v-logo v-logo-sm" src="${V.brand.url('logo.png')}" alt="${esc(V.BRAND)} logo">`;

function buyPage({ plans, settings, error, values = {} }) {
  const methods = enabledMethods(settings);
  if (!methods.length) {
    return layout('Buy a voucher', `<div class="v-card">${logo()}<h1 class="v-title">BUY A VOUCHER</h1>
      <p class="v-sub">Mobile money payments aren't available right now. Please buy a voucher from our attendant.</p>
      <a class="v-btn" href="/">BACK</a></div>`, { bodyClass: 'voucher' });
  }
  const selPlan = String(values.plan_id || plans[1]?.id || plans[0]?.id || '');
  const selMethod = values.method && methods.includes(values.method) ? values.method : methods[0];
  return layout('Buy a voucher', `
<div class="v-card v-card-wide">
  <a class="v-back" href="/" aria-label="Back to sign in" title="Back to sign in"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></a>
  ${logo()}
  <h1 class="v-title">BUY A VOUCHER</h1>
  <p class="v-sub">Pay with mobile money and get your code on this screen.</p>
  ${error ? `<div class="v-error">${esc(error)}</div>` : ''}
  <form method="post" action="/buy" class="v-buyform">
    <fieldset class="v-choice">
      <legend>1. Choose a plan</legend>
      ${plans.map(p => `<label class="v-opt">
        <input type="radio" name="plan_id" value="${p.id}" ${String(p.id) === selPlan ? 'checked' : ''} required>
        <span class="v-opt-body"><span>${esc(p.name)}</span><b>${money(p.price)}</b></span></label>`).join('')}
    </fieldset>
    <fieldset class="v-choice v-choice-pay">
      <legend>2. Pay with</legend>
      ${methods.map(m => `<label class="v-opt">
        <input type="radio" name="method" value="${m}" ${m === selMethod ? 'checked' : ''} required>
        <span class="v-opt-body v-pay"><span class="v-pay-l">${mmLogo(m, 44)}<span class="v-pay-t"><b>${METHODS[m].name}</b><small>Dial ${METHODS[m].ussd}</small></span></span><span class="v-check" aria-hidden="true"></span></span></label>`).join('')}
    </fieldset>
    <label class="v-field">
      <span>3. Your mobile money number</span>
      <input class="v-input v-input-light" name="payer_phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="e.g. 0881234567"
        value="${esc(values.payer_phone || '')}" required maxlength="16">
      <small>The number you will send the money from.</small>
    </label>
    <button class="v-btn">CONTINUE</button>
    <p class="v-legal">By continuing you agree to the <a href="/terms#if-you-buy-wifi-from-a-business-that-uses-blue-hub" target="_blank" rel="noopener">WiFi terms</a> and <a href="/privacy" target="_blank" rel="noopener">privacy policy</a>.</p>
    <a class="v-link" href="/">Back to sign in</a>
  </form>
</div>`, { bodyClass: 'voucher' });
}

function orderPage({ order, settings, error }) {
  const m = METHODS[order.method];
  const num = (settings[`${order.method}_number`] || '').trim();
  const name = (settings[`${order.method}_name`] || '').trim();
  const remember = `<script>try{localStorage.setItem('bh_last_order', ${JSON.stringify(order.token)})}catch(e){}</script>`;
  // Back: while unpaid, return to the buy form with the same choices filled in; otherwise to sign-in
  const backHref = order.status === 'awaiting_payment'
    ? `/buy?${new URLSearchParams({ plan_id: String(order.plan_id), method: order.method, payer_phone: order.payer_phone })}`
    : '/';
  const backLabel = order.status === 'awaiting_payment' ? 'Back to change plan or number' : 'Back to sign in';
  const back = `<a class="v-back" href="${esc(backHref)}" aria-label="${backLabel}" title="${backLabel}"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></a>`;
  const head = `${back}${logo()}<p class="v-ref">Reference <b>${esc(order.ref)}</b></p>`;
  const summary = `<div class="v-paywith">${mmLogo(order.method, 40)}<div><b>${esc(order.plan_name)} · ${money(order.amount)}</b><small>Paying with ${m.name}</small></div></div>`;
  const help = `<a class="v-link" href="${waHelp(order)}" target="_blank" rel="noopener">Need help? WhatsApp us</a>`;
  const txnForm = (label) => `
  <form method="post" action="/order/${encodeURIComponent(order.token)}/txn" class="v-buyform">
    <label class="v-field">
      <span>${label}</span>
      <input class="v-input v-input-light v-code" name="txn_id" placeholder="Transaction ID" required maxlength="40" autocapitalize="characters" spellcheck="false" autocomplete="off">
      <small>It's in the confirmation SMS from ${m.name} after you pay.</small>
    </label>
    <button class="v-btn">I HAVE PAID</button>
  </form>`;

  let body;
  if (order.status === 'awaiting_payment') {
    body = `<h1 class="v-title">SEND PAYMENT</h1>${summary}
  ${error ? `<div class="v-error">${esc(error)}</div>` : ''}
  <ol class="v-steps">
    <li>Dial <b class="v-ussd">${m.ussd}</b> on <b>${esc(order.payer_phone)}</b> and choose to send / transfer money.</li>
    <li>Send exactly <b>${money(order.amount)}</b> to <b class="v-num">${esc(num)}</b>${name ? ` <span class="v-name">(${esc(name)})</span>` : ''}.</li>
    <li>If asked for a reference or note, enter <b>${esc(order.ref)}</b>.</li>
    <li>Enter the transaction ID from your confirmation SMS below.</li>
  </ol>
  ${txnForm('Transaction ID')}${help}`;
  } else if (order.status === 'submitted') {
    body = `<h1 class="v-title">CHECKING PAYMENT</h1>${summary}
  <div class="v-wait" role="status" aria-live="polite"><span class="v-spin" aria-hidden="true"></span>
    <p>We're confirming your payment<br>(transaction <b>${esc(order.txn_id)}</b>).</p>
    <p class="v-small">Keep this page open. Your voucher code appears here automatically, usually within a few minutes.</p></div>
  ${help}
  <script>(function(){var t=${JSON.stringify(order.token)};function c(){fetch('/order/'+encodeURIComponent(t)+'/status',{cache:'no-store'}).then(function(r){return r.json()}).then(function(d){if(d.status!=='submitted')location.reload();else setTimeout(c,5000)}).catch(function(){setTimeout(c,8000)})}setTimeout(c,5000)})();</script>`;
  } else if (order.status === 'approved') {
    body = `<h1 class="v-title">PAYMENT CONFIRMED</h1>${summary}
  <p class="v-sub">Your voucher code:</p>
  <div class="v-voucher" aria-label="Voucher code">${esc(order.voucher_code)}</div>
  <p class="v-small">Write it down or take a screenshot. Time starts when you first connect.</p>
  <form method="post" action="/redeem"><input type="hidden" name="code" value="${esc(order.voucher_code)}">
    <button class="v-btn">CONNECT NOW</button></form>
  <a class="v-link" href="/">Back to sign in</a>`;
  } else {  // rejected
    body = `<h1 class="v-title">NOT CONFIRMED</h1>${summary}
  <div class="v-error">${esc(order.reject_reason || 'We could not confirm this payment.')}</div>
  <p class="v-sub">Check the transaction ID in your SMS and try again, or contact us.</p>
  ${error ? `<div class="v-error">${esc(error)}</div>` : ''}
  ${txnForm('Correct transaction ID')}${help}`;
  }
  return layout('Your purchase', `<div class="v-card v-card-wide">${head}${body}</div>${remember}`, { bodyClass: 'voucher' });
}

const statusLabel = { awaiting_payment: 'Not paid yet', submitted: 'Check & approve', approved: 'Approved', rejected: 'Rejected' };

// "Check a payment text message": the paste box, and what we found
function smsCard(sms) {
  const tick = (ok, label, val) => `<li class="${ok === true ? 'ok' : ok === false ? 'bad' : 'na'}"><span aria-hidden="true">${ok === true ? '✓' : ok === false ? '✗' : '–'}</span>${label}${val ? `: <b>${esc(val)}</b>` : ''}${ok === false ? ' <small>(does not match)</small>' : ''}</li>`;
  let out = '';
  if (sms && !sms.parsed) out = `<p class="sms-none">That doesn't look like a payment message. Paste the whole text, including the amount and transaction ID.</p>`;
  else if (sms) {
    const p = sms.parsed;
    const read = `<p class="small muted sms-read">Read from the message: ${[p.amount != null ? `${p.currency || ''} ${p.amount}` : null, p.txn ? `transaction ${p.txn}` : null, p.phone ? `from ${p.phone}` : null, p.name].filter(Boolean).map(esc).join(' · ') || 'nothing useful'}</p>`;
    const one = (r, waiting) => { const o = r.item; return `<article class="sms-match">
      <div class="sms-match-head"><b>${esc(o.ref)}</b> · ${esc(o.plan_name)} · <b>${money(o.amount)}</b> <span class="small muted">${fmtDate(o.submitted_at || o.created_at)}</span></div>
      <ul class="sms-checks">${waiting ? '' : tick(r.checks.txn, 'Transaction ID', o.txn_id)}${tick(r.checks.amount, 'Amount', money(o.amount))}${tick(r.checks.phone, 'Paid from', o.payer_phone)}</ul>
      ${waiting ? `<p class="small">The customer paid but hasn't typed the transaction ID yet. Approving fills in <code>${esc(p.txn || '')}</code> from the message.</p>` : ''}
      ${r.checks.amount === false ? `<p class="sms-warn">The amount in the message is different. Only approve if you're sure.</p>` : ''}
      <form method="post" action="/admin/orders/${o.id}/approve">${waiting ? `<input type="hidden" name="txn" value="${esc(p.txn || '')}">` : ''}<button class="btn approve"${waiting && !p.txn ? ' disabled' : ''}>Approve ${esc(o.ref)}</button></form>
    </article>`; };
    out = read + (sms.used ? `<p class="sms-warn">This transaction ID was already used to approve <b>${esc(sms.used.ref)}</b>. Don't approve it twice.</p>` : '')
      + (sms.matches.length ? `<p class="sms-found">✓ Found ${sms.matches.length === 1 ? 'the payment' : `${sms.matches.length} possible payments`}</p>${sms.matches.slice(0, 3).map(r => one(r, false)).join('')}`
        : sms.waiting.length ? `<p class="sms-found">✓ Found a customer who paid this amount from this number</p>${sms.waiting.slice(0, 3).map(r => one(r, true)).join('')}`
        : sms.used ? '' : `<p class="sms-none">No payment waiting matches this message. The customer may not have sent their details yet; they will show up below when they do.</p>`);
  }
  return `<section class="card sms-card" id="sms">
    <h2>Check a payment text message</h2>
    <p class="small muted">Copy the MoMo or Orange Money message you received and paste it here. We find the payment it belongs to, so you don't have to compare numbers by hand.</p>
    <form method="post" action="/admin/payments/sms" class="stack"><label class="sr" for="sms-text">Payment message</label>
      <textarea id="sms-text" name="sms" rows="3" maxlength="2000" required placeholder="e.g. You have received LRD 100.00 from 0881234567. Transaction ID: 8457291034…">${sms ? esc(sms.text) : ''}</textarea>
      <button class="btn primary">Find the payment</button></form>
    ${out ? `<div class="sms-out" role="status" id="sms-out">${out}</div><script>document.getElementById('sms-out').scrollIntoView({ block: 'center' });</script>` : ''}
  </section>`;
}
function adminPayments({ orders, settings, filter, flash, sms }) {
  const pending = orders.filter(o => o.status === 'submitted');
  const rest = orders.filter(o => o.status !== 'submitted');
  const row = (o) => `<tr class="${o.status === 'submitted' ? 'row-pending' : ''}">
    <td><code>${esc(o.ref)}</code><div class="small muted">${fmtDate(o.submitted_at || o.created_at)}</div></td>
    <td>${esc(o.plan_name)}<div class="small"><b>${money(o.amount)}</b></div></td>
    <td>${METHODS[o.method] ? mmLogo(o.method, 22, 'mm-logo mm-logo-sm') : ''}${esc(METHODS[o.method]?.name || o.method)}<div class="small muted">from ${esc(o.payer_phone)}</div></td>
    <td>${o.txn_id ? `<code>${esc(o.txn_id)}</code>` : '<span class="muted">—</span>'}</td>
    <td><span class="pay-status ${o.status}">${statusLabel[o.status] || o.status}</span>
      ${o.voucher_code ? `<div class="small">Code <code>${esc(o.voucher_code)}</code></div>` : ''}
      ${o.reject_reason && o.status === 'rejected' ? `<div class="small muted">${esc(o.reject_reason)}</div>` : ''}</td>
    <td class="pay-actions">${o.status === 'submitted' ? `
      <form method="post" action="/admin/orders/${o.id}/approve" onsubmit="return confirm('Approve ${esc(o.ref)}? Only approve if you received ${money(o.amount)} with transaction ${esc(o.txn_id)}.')"><button class="btn approve">Approve</button></form>
      <form method="post" action="/admin/orders/${o.id}/reject" class="reject-form">
        <input name="reason" placeholder="Reason (optional)" maxlength="200" aria-label="Reason for rejecting ${esc(o.ref)}">
        <button class="btn reject">Reject</button></form>` : ''}</td>
  </tr>`;
  const table = (rows, empty) => `<div class="card table-card"><table>
    <thead><tr><th>Reference</th><th>Plan</th><th>Paid with</th><th>Transaction ID</th><th>Status</th><th></th></tr></thead>
    <tbody>${rows.map(row).join('') || `<tr><td colspan="6" class="muted">${empty}</td></tr>`}</tbody></table></div>`;
  const methodSettings = (m) => `<fieldset class="pay-set">
    <legend>${mmLogo(m, 26, 'mm-logo mm-logo-sm')}${METHODS[m].name}</legend>
    <label class="check"><input type="checkbox" name="${m}_enabled" value="1" ${settings[`${m}_enabled`] === '1' ? 'checked' : ''}> Accept ${METHODS[m].name}</label>
    <label>Receiving number<input name="${m}_number" value="${esc(settings[`${m}_number`] || '')}" placeholder="${m === 'mtn' ? 'e.g. 0881234567' : 'e.g. 0771234567'}" maxlength="20"></label>
    <label>Account name (shown to customers)<input name="${m}_name" value="${esc(settings[`${m}_name`] || '')}" placeholder="Name on the account" maxlength="60"></label>
  </fieldset>`;
  return layout('Payments', `
<h1>Payments</h1>
<p class="muted lead">Customers who pay with mobile money appear here. Paste the payment text message below to find the matching payment, or check the amount and transaction ID yourself before approving. Approving creates their voucher and shows it on their screen.</p>
<div class="pay-grid">
  <div class="pay-main">
    ${smsCard(sms)}
    <h2 class="section-h">Waiting for you ${pending.length ? `<span class="nav-count">${pending.length}</span>` : ''}</h2>
    ${table(pending, 'Nothing to check right now.')}
    <h2 class="section-h">History</h2>
    ${table(rest, 'No payments yet.')}
  </div>
${V.isCashier() ? '' : `  <section class="card pay-side">
    <h2>Mobile money settings</h2>
    <form method="post" action="/admin/payments/settings" class="stack">
      ${methodSettings('mtn')}${methodSettings('orange')}
      <button class="btn primary">Save settings</button>
    </form>
    <p class="small muted">The "Buy with mobile money" button only shows on the voucher page when at least one method is switched on and has a number.</p>
  </section>`}
</div>
<script>
// Refresh every 20s to show new payments, unless you're typing
${sms ? '' : `setInterval(function(){ var a=document.activeElement, t=document.getElementById('sms-text'); if((!a || !/INPUT|TEXTAREA|SELECT/.test(a.tagName)) && !(t && t.value)) location.reload(); }, 20000);`}
</script>`, { admin: true, flash });
}

module.exports = { METHODS, enabledMethods, buyPage, orderPage, adminPayments };
