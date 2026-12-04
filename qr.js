// QR code → SVG, using the MIT-licensed QRCode port vendored in ./vendor/qrcode
const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('./vendor/qrcode');
const ECL = require('./vendor/qrcode/QRErrorCorrectLevel');

// Logo embedded as a data URI so the downloaded SVG works on its own
const LOGO = (() => {
  try { return 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'public', 'qr-logo.png')).toString('base64'); }
  catch { return null; }
})();

// logoData: PNG bytes for the centre logo (defaults to the built-in one)
function qrSvg(text, { dark = '#020560', light = '#ffffff', margin = 4, logo = true, logoData } = {}) {
  const LOGO_URI = logoData ? 'data:image/png;base64,' + Buffer.from(logoData).toString('base64') : LOGO;
  // Level H tolerates ~30% damage, so the centre logo doesn't stop it scanning
  const qr = new QRCode(-1, logo && LOGO_URI ? ECL.H : ECL.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), size = n + margin * 2;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
    if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  let center = '';
  if (logo && LOGO_URI) {
    const box = n * 0.22, x = (size - box) / 2;          // logo covers ~22% of the width (~5% of the area)
    const pad = 0.8;                                       // white ring around the logo
    center = `<circle cx="${size / 2}" cy="${size / 2}" r="${box / 2 + pad}" fill="${light}"/>` +
      `<image href="${LOGO_URI}" x="${x}" y="${x}" width="${box}" height="${box}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">` +
    `<rect width="${size}" height="${size}" fill="${light}"/><path fill="${dark}" d="${d}"/>${center}</svg>`;
}

module.exports = { qrSvg };
