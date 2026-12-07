// MikroTik "fetch" mode: the router collects voucher codes from Blue Hub every minute over HTTPS.
// Works behind Starlink / mobile networks (the router only makes outgoing requests) and needs no
// RADIUS server. This file writes the RouterOS scripts: the one-paste setup and each sync reply.

const SAFE_CODE = /^[A-Z0-9-]{4,40}$/;
const q = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$') + '"';
// For text placed inside source="..." of a script pasted into the terminal
const inner = s => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');

// "10.5.50.0/24" -> { net, prefix, gw, from, to }  (only /16 to /29 private networks)
function parseNet(cidr) {
  const m = String(cidr || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
  if (!m) return null;
  const o = m.slice(1, 5).map(Number), prefix = Number(m[5]);
  if (o.some(x => x > 255) || prefix < 16 || prefix > 29) return null;
  const ip = ((o[0] << 24) >>> 0) + (o[1] << 16) + (o[2] << 8) + o[3];
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0, base = (ip & mask) >>> 0, size = 2 ** (32 - prefix);
  const priv = o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168);
  if (!priv) return null;
  const s = n => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  return { net: `${s(base)}/${prefix}`, prefix, gw: s(base + 1), from: s(base + Math.min(10, size - 3)), to: s(base + size - 2) };
}
const okIface = s => /^[A-Za-z0-9._-]{1,40}$/.test(String(s || ''));

// The script the owner pastes into WinBox → New Terminal. Safe to run more than once.
function setupScript({ name, apiBase, host, kind = 'new', lan = 'bridge', wan = 'ether1', network = '10.5.50.0/24' }) {
  const n = parseNet(network); if (kind === 'new' && !n) throw new Error('Network: use a private range like 10.5.50.0/24.');
  if (kind === 'new' && (!okIface(lan) || !okIface(wan))) throw new Error('Interface names: letters, numbers, dots and dashes only.');
  const syncUrl = apiBase + 'sync', loginUrl = apiBase + 'login.html';
  const guard = (find, add) => `:if ([:len [${find}]] = 0) do={${add}}`;
  const L = [];
  L.push(`# Blue Hub WiFi setup for ${String(name).replace(/[\r\n]/g, ' ')}`);
  L.push('# Paste everything into WinBox > New Terminal and press Enter. You can run it again safely.');
  if (kind === 'new') {
    L.push('# 1. The customer WiFi network');
    L.push(guard(`/ip address find where address=${q(n.gw + '/' + n.prefix)}`, `/ip address add address=${q(n.gw + '/' + n.prefix)} interface=${q(lan)} comment="bluehub"`));
    L.push(guard('/ip pool find where name="bluehub-pool"', `/ip pool add name="bluehub-pool" ranges=${q(n.from + '-' + n.to)}`));
    L.push(guard('/ip dhcp-server find where name="bluehub-dhcp"', `/ip dhcp-server add name="bluehub-dhcp" interface=${q(lan)} address-pool="bluehub-pool" lease-time=1h disabled=no`));
    L.push(guard(`/ip dhcp-server network find where address=${q(n.net)}`, `/ip dhcp-server network add address=${q(n.net)} gateway=${q(n.gw)} dns-server=${q(n.gw)}`));
    L.push('/ip dns set allow-remote-requests=yes');
    L.push(guard('/ip firewall nat find where comment="bluehub"', `/ip firewall nat add chain=srcnat out-interface=${q(wan)} action=masquerade comment="bluehub"`));
    L.push('# 2. The hotspot (the sign-in page customers see)');
    L.push(guard('/ip hotspot profile find where name="bluehub"', `/ip hotspot profile add name="bluehub" hotspot-address=${q(n.gw)}`));
    L.push('/ip hotspot profile set [find where name="bluehub"] login-by=http-chap,http-pap');
    L.push(guard('/ip hotspot find where name="bluehub"', `/ip hotspot add name="bluehub" interface=${q(lan)} address-pool="bluehub-pool" profile="bluehub" disabled=no`));
    L.push(':delay 3s');
  } else {
    L.push('# Uses the hotspot already on this router');
    L.push('/ip hotspot profile set [find] login-by=http-chap,http-pap');
  }
  L.push('/ip hotspot user profile set [find where name="default"] shared-users=1');
  L.push('# 3. Let customers reach the Blue Hub sign-in page before they are online');
  L.push(guard(`/ip hotspot walled-garden find where dst-host=${q(host)}`, `/ip hotspot walled-garden add dst-host=${q(host)} comment="bluehub"`));
  L.push(guard(`/ip hotspot walled-garden ip find where dst-host=${q(host)}`, `/ip hotspot walled-garden ip add action=accept dst-host=${q(host)} comment="bluehub"`));
  L.push('# 4. Our sign-in page');
  const profileFind = kind === 'new' ? '[/ip hotspot profile find where name="bluehub"]' : '[/ip hotspot profile find where name=[/ip hotspot get ([/ip hotspot find]->0) profile]]';
  L.push(`:do {:local d [/ip hotspot profile get ${profileFind} html-directory]; /tool fetch url=${q(loginUrl)} dst-path=($d . "/login.html") output=file} on-error={:log warning "Blue Hub: could not download login.html"}`);
  L.push('# 5. Collect codes from Blue Hub every minute');
  const sync = [
    ':local data ""',
    ':foreach a in=[/ip hotspot active find] do={:local u [/ip hotspot active get $a user]; :local m [/ip hotspot active get $a mac-address]; :local b ([/ip hotspot active get $a bytes-in] + [/ip hotspot active get $a bytes-out]); :set data ($data . $a . "," . $u . "," . $m . "," . $b . ";")}',
    `/tool fetch url="${syncUrl}" http-method=post http-header-field="Content-Type: application/x-www-form-urlencoded" http-data=("s=" . $data) dst-path="bluehub-sync.rsc" output=file`,
    ':delay 1s',
    '/import file-name="bluehub-sync.rsc"',
  ].join('; ');
  L.push(':do {/system scheduler remove [find where name="bluehub-sync"]} on-error={}');
  L.push(':do {/system script remove [find where name="bluehub-sync"]} on-error={}');
  L.push(`/system script add name="bluehub-sync" policy=ftp,read,write,policy,test source="${inner(sync)}"`);
  L.push('/system scheduler add name="bluehub-sync" interval=1m start-time=startup on-event="/system script run bluehub-sync" policy=ftp,read,write,policy,test');
  L.push('/system script run bluehub-sync');
  L.push(':put "Blue Hub is set up. Codes arrive within a minute."');
  return L.join('\r\n') + '\r\n';
}

// What the router sent: "*1A,CODE,AA:BB:CC:DD:EE:FF,12345;*1B,..."
function parseReport(s) {
  return String(s || '').split(';').map(x => x.split(',')).filter(p => p.length >= 4).slice(0, 2000).map(([id, user, mac, bytes]) => ({
    id: String(id).replace(/[^*0-9A-Fa-f]/g, '').slice(0, 12), code: String(user || '').trim().toUpperCase(), mac: String(mac || '').trim(), bytes: Math.max(0, Number(bytes) || 0) }))
    .filter(r => r.code);
}

// One sync reply: speed profiles, new codes, codes to drop, sessions to end
function syncReply({ plans, add, remove, kick, note }) {
  const L = [`# Blue Hub sync ${new Date().toISOString()}`];
  for (const p of plans) {
    const name = `bluehub-p${Number(p.id)}`;
    const rate = p.down_kbps || p.up_kbps ? `${p.up_kbps ? p.up_kbps + 'k' : '0'}/${p.down_kbps ? p.down_kbps + 'k' : '0'}` : '';
    L.push(`:if ([:len [/ip hotspot user profile find where name="${name}"]] = 0) do={/ip hotspot user profile add name="${name}"}`);
    L.push(`/ip hotspot user profile set [find where name="${name}"] shared-users=1 rate-limit="${rate}"`);
  }
  for (const v of add) {
    if (!SAFE_CODE.test(v.code)) continue;
    const secs = Math.max(60, Math.floor(v.seconds)), bytes = v.data_limit_mb ? ` limit-bytes-total=${v.data_limit_mb * 1048576}` : '';
    L.push(`:if ([:len [/ip hotspot user find where name="${v.code}"]] = 0) do={/ip hotspot user add name="${v.code}" password="${v.code}" profile="bluehub-p${Number(v.plan_id)}" limit-uptime=${secs}s${bytes} comment="bluehub"}`);
  }
  for (const k of kick) if (SAFE_CODE.test(k.code)) L.push(`:do {/ip hotspot active remove [find where user="${k.code}"${k.mac && /^[0-9A-F:]{17}$/i.test(k.mac) ? ` and mac-address=${k.mac}` : ''}]} on-error={}`);
  for (const code of remove) if (SAFE_CODE.test(code)) {
    L.push(`:do {/ip hotspot active remove [find where user="${code}"]} on-error={}`);
    L.push(`:do {/ip hotspot user remove [find where name="${code}"]} on-error={}`);
  }
  if (note) L.push(`:log info "${String(note).replace(/["\\$\r\n]/g, '')}"`);
  return L.join('\r\n') + '\r\n';
}

module.exports = { setupScript, syncReply, parseReport, parseNet, SAFE_CODE };
