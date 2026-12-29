import qrcode from '../tiers/qrcode.mjs';
/** QR en SVG net, correction d'erreur moyenne. */
export function codeQR(texte, { marge = 2, couleur = '#000' } = {}) {
  const q = qrcode(0, 'M'); q.addData(texte); q.make();
  const n = q.getModuleCount(); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) { let l = 1; while (x + l < n && q.isDark(y, x + l)) l++; d += `M${x + marge} ${y + marge}h${l}v1h-${l}z`; x += l; }
  const t = n + 2 * marge;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t} ${t}" shape-rendering="crispEdges" role="img" aria-label="Code QR"><path fill="#fff" d="M0 0h${t}v${t}H0z"/><path fill="${couleur}" d="${d}"/></svg>`;
}
