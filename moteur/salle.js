// Simule une vraie salle : réverbération, brouhaha, enceinte et micro limités.
export function hasard(graine) {
  let s = graine >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
}
const rms = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length) || 1e-9;

export function reverbere(x, sr, rt60, humide, alea) {
  // Réseau de peignes + passe-tout (Schroeder) : proche d'une salle dure.
  const y = new Float32Array(x.length);
  for (const ms of [29.7, 37.1, 41.1, 43.7, 53.3, 61.7]) {
    const d = Math.round((ms * (0.95 + 0.1 * alea()) * sr) / 1000);
    const g = Math.pow(10, (-3 * d) / sr / rt60);
    const b = new Float32Array(d);
    let i = 0, lp = 0;
    for (let n = 0; n < x.length; n++) {
      const o = b[i]; lp = 0.7 * o + 0.3 * lp;
      b[i] = x[n] + g * lp; y[n] += o / 6; if (++i === d) i = 0;
    }
  }
  for (const ms of [5, 1.7]) {
    const d = Math.round((ms * sr) / 1000), b = new Float32Array(d); let i = 0;
    for (let n = 0; n < y.length; n++) { const o = b[i], v = y[n]; y[n] = -0.7 * v + o; b[i] = v + 0.7 * y[n]; if (++i === d) i = 0; }
  }
  const a = rms(x), c = rms(y);
  return x.map((v, n) => v * (1 - humide) + (y[n] * a / c) * humide);
}
export function bande(x, sr, bas, haut) {
  const y = new Float32Array(x.length);
  const ah = Math.exp((-2 * Math.PI * haut) / sr), ab = Math.exp((-2 * Math.PI * bas) / sr);
  let l1 = 0, l2 = 0, p = 0;
  for (let n = 0; n < x.length; n++) {
    l1 = (1 - ah) * x[n] + ah * l1; l2 = (1 - ah) * l1 + ah * l2;
    p = (1 - ab) * l2 + ab * p; y[n] = l2 - p;
  }
  return y;
}
/** Mélange le film et le bruit à un rapport signal/bruit donné (dB). */
export function melange(x, bruit, snr, decal = 0) {
  const g = rms(x) / rms(bruit) / Math.pow(10, snr / 20);
  return x.map((v, n) => v + g * bruit[(n + decal) % bruit.length]);
}
