// QR code → SVG, using the MIT-licensed QRCode port vendored in ./vendor/qrcode
const QRCode = require('./vendor/qrcode');
const ECL = require('./vendor/qrcode/QRErrorCorrectLevel');

function qrSvg(text, { dark = '#020560', light = '#ffffff', margin = 4 } = {}) {
  const qr = new QRCode(-1, ECL.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), size = n + margin * 2;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
    if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">` +
    `<rect width="${size}" height="${size}" fill="${light}"/><path fill="${dark}" d="${d}"/></svg>`;
}

module.exports = { qrSvg };
