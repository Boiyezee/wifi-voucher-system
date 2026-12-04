// Admin "Announce" page: send a banner or flash popup to customers on the Blue Hub pages / app.
const { esc, layout, fmtDate } = require('./views');

const DURATIONS = [[60, '1 hour'], [180, '3 hours'], [360, '6 hours'], [1440, '24 hours'], [4320, '3 days'], [0, 'Until I end it']];

function timeLeft(a) {
  if (!a.expires_at) return 'until you end it';
  const s = Math.max(0, (new Date(a.expires_at) - Date.now()) / 1000);
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.ceil(s % 3600 / 60);
  return 'ends in ' + (d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`);
}

function adminAnnouncements({ list, activeNow, flash }) {
  const active = list.filter(a => a.active), past = list.filter(a => !a.active);
  const typeBadge = a => a.level === 'flash' ? '<span class="ann-type flash">Flash popup</span>' : '<span class="ann-type banner">Banner</span>';
  const card = a => `<li class="ann-item${a.active ? ' is-active' : ''}">
    <div class="ann-item-top">${typeBadge(a)}<span class="small muted">${fmtDate(a.created_at)}${a.active ? ' · ' + timeLeft(a) : a.ended_at ? ' · ended ' + fmtDate(a.ended_at) : ' · expired'}</span></div>
    <p class="ann-msg">${esc(a.message)}</p>
    ${a.active ? `<form method="post" action="/admin/announcements/${a.id}/end" onsubmit="return confirm('Take this announcement down now?')"><button class="btn ann-end">End now</button></form>` : ''}
  </li>`;
  return layout('Announce', `
<h1>Announce</h1>
<p class="muted lead">Send a message to customers. It appears on the Blue Hub pages and the installed app, within about 30 seconds for anyone who has it open, and the next time others open it. It can't appear inside other apps or websites.</p>
<div class="ann-grid">
  <section class="card">
    <h2>New announcement</h2>
    <form method="post" action="/admin/announcements" class="stack ann-form">
      <label>Message
        <textarea name="message" rows="4" maxlength="300" required placeholder="e.g. WiFi will be off today from 2–3 pm for maintenance. Sorry for the inconvenience."></textarea>
        <span class="small muted ann-count" aria-live="polite">0 / 300</span>
      </label>
      <fieldset class="ann-types">
        <legend>Show it as</legend>
        <label class="ann-opt"><input type="radio" name="level" value="banner" checked>
          <span><b>Banner</b><small>A strip across the top of the page. For general notices.</small></span></label>
        <label class="ann-opt"><input type="radio" name="level" value="flash">
          <span><b>Flash popup</b><small>A popup customers must tap OK on. For urgent news.</small></span></label>
      </fieldset>
      <label>Keep it up for
        <select name="minutes">${DURATIONS.map(([m, t]) => `<option value="${m}"${m === 360 ? ' selected' : ''}>${t}</option>`).join('')}</select>
      </label>
      <div class="ann-preview" aria-hidden="true"><span class="small muted">Preview</span><div class="ann-prev-box banner"><span class="ann-prev-ico">📢</span><span class="ann-prev-text">Your message appears here.</span></div></div>
      <button class="btn primary">Send announcement</button>
    </form>
    <p class="small muted">${activeNow} customer${activeNow === 1 ? ' is' : 's are'} online with an active voucher right now.</p>
  </section>
  <section>
    <h2 class="section-h">Showing now ${active.length ? `<span class="nav-count">${active.length}</span>` : ''}</h2>
    <ul class="ann-list">${active.map(card).join('') || '<li class="ann-empty muted">Nothing showing right now.</li>'}</ul>
    <h2 class="section-h">Past announcements</h2>
    <ul class="ann-list">${past.map(card).join('') || '<li class="ann-empty muted">None yet.</li>'}</ul>
  </section>
</div>
<script>
(function(){
  var f = document.querySelector('.ann-form'), ta = f.querySelector('textarea'), count = f.querySelector('.ann-count'),
      box = f.querySelector('.ann-prev-box'), text = f.querySelector('.ann-prev-text');
  function upd(){ var v = ta.value.trim(); count.textContent = ta.value.length + ' / 300'; text.textContent = v || 'Your message appears here.';
    box.className = 'ann-prev-box ' + (f.querySelector('input[name=level]:checked').value); }
  f.addEventListener('input', upd); f.addEventListener('change', upd); upd();
})();
</script>`, { admin: true, flash });
}

module.exports = { adminAnnouncements };
