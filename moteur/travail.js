// Calculs lourds hors de la page : empreinte et diagnostic d'écoute.
import { empreinte, encoderPics, decoderPics, FREQ, TRAME_S } from './empreinte.js';
import { Index, Ecoute } from './reconnaissance.js';
import { hasard, reverbere, melange } from './salle.js';

function brouhaha(n, alea) {
  const y = new Float32Array(n), voix = Array.from({ length: 10 }, () => ({ f: 105 + alea() * 130, p: alea() * 6, v: 2.2 + alea() * 2.6, ph: 0, a: 500 + alea() * 1800, b1: 0, b2: 0 }));
  for (const v of voix) {
    const r = 0.94, c = 2 * r * Math.cos((2 * Math.PI * v.a) / FREQ);
    for (let i = 0; i < n; i++) {
      const t = i / FREQ;
      v.ph += (v.f * (1 + 0.15 * Math.sin(t * v.v * 1.7 + v.p))) / FREQ;
      const e = Math.max(0, Math.sin(2 * Math.PI * v.v * t + v.p) + 0.2) * (((v.ph % 1) * 2 - 1) + (alea() - 0.5) * 0.6);
      const s = e + c * v.b1 - r * r * v.b2; v.b2 = v.b1; v.b1 = s; y[i] += s;
    }
  }
  return y;
}

/** Fait « écouter » la vidéo depuis de nombreux instants, dans une salle simulée. */
function diagnostic(son, pics, duree, autres) {
  const alea = hasard(11), n = Math.max(8, Math.min(30, Math.round(duree / 4)));
  const index = new Index([{ id: 'x', duree, pics }, ...autres.map((a, i) => ({ id: 'autre' + i, duree: a.duree, pics: decoderPics(a.pics) }))]);
  const bruit = brouhaha(FREQ * 9, alea), points = [];
  const rms = (x) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
  const moyen = rms(son);
  for (let k = 0; k < n; k++) {
    const t = ((k + 0.5) / n) * duree, deb = Math.floor(t * FREQ);
    const brut = Float32Array.from({ length: FREQ * 12 }, (_, i) => son[(deb + i) % son.length] || 0);
    let x = reverbere(brut, FREQ, 0.8, 0.5, alea);
    // Le bruit reste au même niveau pendant les passages calmes, comme en vrai.
    const g = moyen / rms(bruit) / Math.pow(10, 4 / 20);
    x = x.map((v, i) => v + g * bruit[(i + deb) % bruit.length]);
    const e = new Ecoute(index, FREQ); let r = null;
    for (let i = 0; i < x.length && !r; i += 800) r = e.pousser(x.subarray(i, i + 800));
    let juste = false;
    if (r) { let d = Math.abs(r.position - ((t + e.secondes) % duree)); d = Math.min(d, duree - d); juste = r.video.id === 'x' && d < 0.4; }
    points.push({ t, s: juste ? e.secondes : null, faux: !!r && !juste });
    postMessage({ progres: (k + 1) / n });
  }
  const ok = points.filter((p) => p.s !== null).map((p) => p.s).sort((a, b) => a - b);
  return { points, reussis: ok.length, total: n, mediane: ok[ok.length >> 1] ?? null, jumeau: ok.length < n / 2 ? jumeau(son, autres) : null };
}
/** Un autre film du lieu a-t-il la même bande-son ? Le téléphone refuserait alors de choisir. */
function jumeau(son, autres) {
  for (const a of autres) {
    const index = new Index([{ id: a.id, duree: a.duree, pics: decoderPics(a.pics) }]); let vus = 0;
    for (const q of [0.2, 0.45, 0.7]) { const deb = Math.floor(son.length * q), e = new Ecoute(index, FREQ); let r = null; for (let i = 0; i < FREQ * 9 && !r; i += 800) r = e.pousser(son.subarray(deb + i, deb + i + 800)); if (r) vus++; }
    if (vus >= 2) return a.id;
  }
  return null;
}

onmessage = ({ data }) => {
  try {
    if (data.type === 'empreinte') {
      const pics = empreinte(data.son, (p) => postMessage({ progres: p }));
      postMessage({ fini: { pics: encoderPics(pics), nombre: pics.length } });
    } else postMessage({ fini: diagnostic(data.son, decoderPics(data.pics), data.duree, data.autres) });
  } catch (e) { postMessage({ erreur: e.message }); }
};
