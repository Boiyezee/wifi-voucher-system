// Team pages (cashiers, resellers/agents, activity log) and the reseller portal.
const V = require('./views');
const { esc, layout, money, fmtDate, badge } = V;
const tenant = require('./tenant');

const tabs = (active, show) => `<div class="team-tabs" role="tablist">${[['/admin/team', 'Cashiers', 'staff'], ['/admin/team/agents', 'Resellers', 'agents'], ['/admin/team/activity', 'Activity log', 'staff']]
  .map(([h, l, f]) => `<a href="${h}" role="tab"${l === active ? ' aria-selected="true" class="on"' : ''}>${l}${show[f] ? '' : ' 🔒'}</a>`).join('')}</div>`;
const locked = f => `<section class="card upgrade-card"><h2>🔒 ${esc(tenant.FEATURES[f])} isn't in your plan</h2><p>See <a href="/admin/account">Account</a> to upgrade.</p></section>`;
const status = u => u.active ? badge('active') : '<span class="badge revoked">off</span>';
const pwField = (label = 'Password') => `<label>${label}<input type="password" name="password" minlength="6" required autocomplete="new-password"></label>`;

function cashiers({ users, madeToday, show, flash, host }) {
  return layout('Team', `
<h1>Team</h1>${tabs('Cashiers', show)}
${show.staff ? `<p class="muted lead">Cashiers sign in on the normal admin sign-in page (${esc(host)}/admin) with their username. They can sell and print vouchers, check payments and look up vouchers. They can't see revenue, change prices or settings, or disable vouchers.</p>
<div class="grid2">
  <div class="card table-card"><table>
    <thead><tr><th>Name</th><th>Username</th><th>Made today</th><th>Status</th><th></th></tr></thead>
    <tbody>${users.map(u => `<tr><td><b>${esc(u.name)}</b>${u.phone ? `<div class="small muted">${esc(u.phone)}</div>` : ''}</td><td><code>${esc(u.username)}</code></td>
      <td>${madeToday[u.username] || 0}</td><td>${status(u)}</td>
      <td class="team-act"><form method="post" action="/admin/team/users/${u.id}/${u.active ? 'deactivate' : 'activate'}"><button class="link${u.active ? ' danger' : ''}">${u.active ? 'Switch off' : 'Switch on'}</button></form>
        <details><summary class="link">New password</summary><form method="post" action="/admin/team/users/${u.id}/password" class="stack">${pwField('New password')}<button class="btn">Save</button></form></details>
        <a href="/admin/team/activity?actor=${encodeURIComponent('cashier:' + u.username)}">Activity</a></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No cashiers yet.</td></tr>'}</tbody>
  </table></div>
  <section class="card"><h2>Add a cashier</h2>
    <form method="post" action="/admin/team/users" class="stack"><input type="hidden" name="role" value="cashier">
      <label>Full name<input name="name" maxlength="60" required></label>
      <label>Username<input name="username" maxlength="30" required pattern="[a-zA-Z0-9._-]{3,30}" autocapitalize="none" spellcheck="false" placeholder="e.g. joe"></label>
      <label>Phone (optional)<input name="phone" maxlength="20" inputmode="tel"></label>
      ${pwField()}
      <button class="btn primary">Add cashier</button>
    </form></section>
</div>` : locked('staff')}`, { admin: true, flash });
}

function agents({ list, show, flash, host }) {
  return layout('Team', `
<h1>Team</h1>${tabs('Resellers', show)}
${show.agents ? `<p class="muted lead">Resellers (agents) pay you upfront. You top up their balance, and they buy and print vouchers themselves at your price minus their commission, at <b>${esc(host)}/agent</b>. Their vouchers count as sold straight away.</p>
<div class="card table-card"><table>
  <thead><tr><th>Reseller</th><th>Commission</th><th>Balance</th><th>Bought today</th><th>This month</th><th>Vouchers (used)</th><th>Status</th><th></th></tr></thead>
  <tbody>${list.map(a => `<tr><td><b>${esc(a.name)}</b><div class="small muted"><code>${esc(a.username)}</code>${a.phone ? ' · ' + esc(a.phone) : ''}</div></td>
    <td>${Number(a.commission)}%</td><td><b>${money(a.balance)}</b></td><td>${money(a.spent_today)}</td><td>${money(a.spent_month)}</td><td>${a.vouchers} (${a.used})</td><td>${status(a)}</td>
    <td><a class="btn" href="/admin/team/agents/${a.id}">Manage</a></td></tr>`).join('') || '<tr><td colspan="8" class="muted">No resellers yet.</td></tr>'}</tbody>
</table></div>
<section class="card" style="max-width:560px"><h2>Add a reseller</h2>
  <form method="post" action="/admin/team/users" class="stack"><input type="hidden" name="role" value="agent">
    <label>Full name or shop name<input name="name" maxlength="60" required></label>
    <div class="brand-row"><label>Username<input name="username" maxlength="30" required pattern="[a-zA-Z0-9._-]{3,30}" autocapitalize="none" spellcheck="false" placeholder="e.g. mamashop"></label>
    <label>Commission %<input type="number" name="commission" min="0" max="90" step="0.5" value="10" required></label></div>
    <label>Phone (optional)<input name="phone" maxlength="20" inputmode="tel"></label>
    ${pwField()}
    <button class="btn primary">Add reseller</button>
  </form></section>` : locked('agents')}`, { admin: true, flash });
}

function agentDetail({ a, ledger, batches, flash }) {
  return layout('Team', `
<p><a href="/admin/team/agents">← All resellers</a></p>
<div class="owner-head"><h1>${esc(a.name)}</h1>${status(a)}</div>
<div class="tiles">
  <div class="tile"><span>Balance</span><b>${money(a.balance)}</b></div>
  <div class="tile"><span>Commission</span><b>${Number(a.commission)}%</b></div>
  <div class="tile"><span>Username</span><b class="tile-sm">${esc(a.username)}</b><small>${esc(a.phone || '')}</small></div>
</div>
<div class="grid2">
  <section class="card"><h2>Top up balance</h2>
    <p class="small muted">Record money you received from this reseller. It's added to their balance straight away.</p>
    <form method="post" action="/admin/team/agents/${a.id}/topup" class="stack">
      <label>Amount received (${esc(V.CURRENCY)})<input type="number" name="amount" min="1" step="0.01" required></label>
      <label>Note (optional)<input name="note" maxlength="120" placeholder="e.g. Cash, or MoMo txn 12345"></label>
      <button class="btn approve">Add to balance</button>
    </form>
    <form method="post" action="/admin/team/agents/${a.id}/adjust" class="stack">
      <h3>Correct the balance</h3>
      <label>Amount (use minus to take off, e.g. -500)<input type="number" name="amount" step="0.01" required></label>
      <label>Reason<input name="note" maxlength="120" required></label>
      <button class="btn">Save correction</button>
    </form>
  </section>
  <section class="card"><h2>Settings</h2>
    <form method="post" action="/admin/team/agents/${a.id}/commission" class="stack inline-form"><label>Commission %<input type="number" name="commission" min="0" max="90" step="0.5" value="${Number(a.commission)}" required></label><button class="btn">Save</button></form>
    <form method="post" action="/admin/team/users/${a.id}/password" class="stack inline-form">${pwField('New password')}<button class="btn">Set password</button></form>
    <form method="post" action="/admin/team/users/${a.id}/${a.active ? 'deactivate' : 'activate'}"><button class="btn ${a.active ? 'reject' : 'approve'}">${a.active ? 'Switch off this reseller' : 'Switch on again'}</button></form>
    <p class="small muted">Switching off stops new purchases. Vouchers they already bought keep working.</p>
  </section>
</div>
<div class="grid2">
  <section class="card table-card"><h2>Money</h2><table>
    <thead><tr><th>Date</th><th>What</th><th>Amount</th><th>By</th></tr></thead>
    <tbody>${ledger.map(l => `<tr><td class="small">${fmtDate(l.created_at)}</td><td>${{ topup: 'Top-up', purchase: 'Bought vouchers', adjust: 'Correction' }[l.kind] || l.kind}<div class="small muted">${esc(l.note || '')}</div></td>
      <td class="${l.amount < 0 ? 'neg' : 'pos'}">${l.amount < 0 ? '−' : '+'}${money(Math.abs(l.amount))}</td><td class="small">${esc(l.by_name || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>'}</tbody>
  </table></section>
  <section class="card table-card"><h2>Voucher batches</h2><table>
    <thead><tr><th>#</th><th>Plan</th><th>Qty</th><th>Used</th><th>Date</th><th></th></tr></thead>
    <tbody>${batches.map(b => `<tr><td>${b.id}</td><td>${esc(b.plan_name)}</td><td>${b.quantity}</td><td>${b.used}</td><td class="small">${fmtDate(b.created_at)}</td><td><a href="/admin/vouchers?batch=${b.id}">View</a></td></tr>`).join('') || '<tr><td colspan="6" class="muted">None yet.</td></tr>'}</tbody>
  </table></section>
</div>`, { admin: true, flash });
}

function activity({ rows, actors, actor, show }) {
  return layout('Team', `
<h1>Team</h1>${tabs('Activity log', show)}
${show.staff ? `<form class="filters" method="get"><select name="actor" aria-label="Who"><option value="">Everyone</option>${actors.map(a => `<option value="${esc(a)}"${a === actor ? ' selected' : ''}>${esc(V.actorLabel(a))}</option>`).join('')}</select><button class="btn">Show</button></form>
<div class="card table-card"><table>
  <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
  <tbody>${rows.map(r => `<tr><td class="small">${fmtDate(r.at)}</td><td>${esc(V.actorLabel(r.actor))}</td><td>${esc(r.action)}</td><td class="small act-detail">${esc(r.detail || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nothing logged yet.</td></tr>'}</tbody>
</table></div>` : locked('staff')}`, { admin: true });
}

// ---------- reseller portal ----------
function agentLogin({ error }) {
  return layout('Reseller sign in', `
<div class="auth-card">
  <h1>Reseller</h1>
  <p class="auth-sub">Sign in to sell ${esc(V.BRAND)} vouchers</p>
  ${error ? `<div class="auth-error">${esc(error)}</div>` : ''}
  <form method="post" action="/agent/login">
    <label for="username">Username</label>
    <input id="username" name="username" required autofocus autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="30">
    <label for="password">Password</label>
    <input id="password" type="password" name="password" required autocomplete="current-password">
    <button class="auth-btn">Sign In</button>
  </form>
</div>`, { bodyClass: 'auth' });
}
const agentBar = a => `<header class="topbar"><a class="logo" href="/agent"><img src="${V.brand.url('logo.png')}" alt="" width="34" height="34">${esc(V.BRAND)} <span>Reseller</span></a>
<form class="logout" method="post" action="/agent/logout"><button class="logout-btn" type="submit">Log out</button></form></header>`;
function agentHome({ a, plans, batches, ledger, flash }) {
  const unit = p => Math.round(p.price * (1 - a.commission / 100) * 100) / 100;
  return layout('Reseller', `
<h1>Hello, ${esc(a.name.split(' ')[0])}</h1>
<div class="tiles">
  <div class="tile"><span>Your balance</span><b>${money(a.balance)}</b><small>Ask ${esc(V.BRAND)} to top up</small></div>
  <div class="tile"><span>Your commission</span><b>${Number(a.commission)}%</b></div>
</div>
<div class="grid2">
  <section class="card"><h2>Buy vouchers</h2>
    <form method="post" action="/agent/buy" class="stack" id="agent-buy">
      <label>Plan<select name="plan_id" required>${plans.map(p => `<option value="${p.id}" data-unit="${unit(p)}">${esc(p.name)}: you pay ${money(unit(p))} (sell for ${money(p.price)})</option>`).join('')}</select></label>
      <label>How many<input type="number" name="quantity" min="1" max="200" value="10" required></label>
      <p class="agent-total">Total: <b id="agent-total"></b></p>
      <button class="btn primary big">Buy &amp; print</button>
    </form>
    <script>(function(){var f=document.getElementById('agent-buy'),t=document.getElementById('agent-total'),cur=${JSON.stringify(V.CURRENCY)};
      function u(){var o=f.plan_id.selectedOptions[0];var n=Math.max(0,parseInt(f.quantity.value,10)||0);t.textContent=o?cur+' '+(Math.round(o.getAttribute('data-unit')*n*100)/100).toLocaleString():'';}
      f.addEventListener('input',u);u();})();</script>
  </section>
  <section class="card table-card"><h2>Your batches</h2><table>
    <thead><tr><th>#</th><th>Plan</th><th>Qty</th><th>Used</th><th>Date</th><th></th></tr></thead>
    <tbody>${batches.map(b => `<tr><td>${b.id}</td><td>${esc(b.plan_name)}</td><td>${b.quantity}</td><td>${b.used}</td><td class="small">${fmtDate(b.created_at)}</td><td><a href="/agent/batches/${b.id}/print">Print</a></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No vouchers bought yet.</td></tr>'}</tbody>
  </table></section>
</div>
<section class="card table-card"><h2>Balance history</h2><table>
  <thead><tr><th>Date</th><th>What</th><th>Amount</th></tr></thead>
  <tbody>${ledger.map(l => `<tr><td class="small">${fmtDate(l.created_at)}</td><td>${{ topup: 'Top-up', purchase: 'Bought vouchers', adjust: 'Correction' }[l.kind] || l.kind}<div class="small muted">${esc(l.kind === 'purchase' ? l.note || '' : '')}</div></td><td class="${l.amount < 0 ? 'neg' : 'pos'}">${l.amount < 0 ? '−' : '+'}${money(Math.abs(l.amount))}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing yet.</td></tr>'}</tbody>
</table></section>`, { admin: true, flash, topbar: agentBar(a) });
}

module.exports = { cashiers, agents, agentDetail, activity, agentLogin, agentHome };
