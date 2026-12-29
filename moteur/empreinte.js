// Empreinte sonore : transforme un son en « constellation » de pics spectraux.
// Fonctionne à l'identique dans le navigateur et dans Node, sans dépendance.

export const FREQ = 8000;        // fréquence d'analyse (Hz)
export const FENETRE = 1024;     // 128 ms
export const PAS = 256;          // 32 ms entre deux trames
export const TRAME_S = PAS / FREQ;
const BIN_MIN = 26;              // ~200 Hz : au-dessous, grondement de salle
const BIN_MAX = 464;             // ~3600 Hz : au-dessus, filtres des micros
const VOIS_F = 9;               // voisinage en fréquence d'un pic
const VOIS_T = 4;                // voisinage en temps d'un pic
const PICS_PAR_TRAME = 5;

/* ---------- FFT réelle (radix 2, tables précalculées) ---------- */
const cosT = new Float32Array(FENETRE / 2);
const sinT = new Float32Array(FENETRE / 2);
const renv = new Uint16Array(FENETRE);
const hann = new Float32Array(FENETRE);
{
  const bits = Math.log2(FENETRE);
  for (let i = 0; i < FENETRE; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    renv[i] = r;
    hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FENETRE - 1));
  }
  for (let i = 0; i < FENETRE / 2; i++) {
    cosT[i] = Math.cos((2 * Math.PI * i) / FENETRE);
    sinT[i] = Math.sin((2 * Math.PI * i) / FENETRE);
  }
}

function fft(re, im) {
  for (let taille = 2; taille <= FENETRE; taille <<= 1) {
    const demi = taille >> 1, saut = FENETRE / taille;
    for (let i = 0; i < FENETRE; i += taille) {
      for (let j = i, k = 0; j < i + demi; j++, k += saut) {
        const l = j + demi;
        const tr = re[l] * cosT[k] + im[l] * sinT[k];
        const ti = im[l] * cosT[k] - re[l] * sinT[k];
        re[l] = re[j] - tr; im[l] = im[j] - ti;
        re[j] += tr; im[j] += ti;
      }
    }
  }
}

/* ---------- Rééchantillonnage continu vers 8 kHz ---------- */
export class Reechantillonneur {
  constructor(freqEntree) {
    this.ratio = freqEntree / FREQ;
    const coupure = Math.min(1, 1 / this.ratio) * 0.92;
    this.demi = Math.ceil(12 / coupure);
    this.phases = 32;
    const n = 2 * this.demi;
    this.table = [];
    for (let p = 0; p < this.phases; p++) {
      const t = new Float32Array(n);
      let somme = 0;
      for (let i = 0; i < n; i++) {
        const x = i - this.demi + 1 - p / this.phases;
        const s = x === 0 ? 1 : Math.sin(Math.PI * x * coupure) / (Math.PI * x * coupure);
        const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (this.demi + 1));
        t[i] = s * w; somme += t[i];
      }
      for (let i = 0; i < n; i++) t[i] /= somme;
      this.table.push(t);
    }
    this.tampon = new Float32Array(0);
    this.pos = this.demi;
  }
  pousser(entree) {
    const buf = new Float32Array(this.tampon.length + entree.length);
    buf.set(this.tampon); buf.set(entree, this.tampon.length);
    const n = 2 * this.demi;
    const sortie = [];
    while (Math.floor(this.pos) + this.demi + 1 < buf.length) {
      let base = Math.floor(this.pos);
      let ph = Math.round((this.pos - base) * this.phases);
      if (ph === this.phases) { ph = 0; base++; }
      const t = this.table[ph], d = base - this.demi + 1;
      let s = 0;
      for (let i = 0; i < n; i++) s += buf[d + i] * t[i];
      sortie.push(s);
      this.pos += this.ratio;
    }
    const jeter = Math.max(0, Math.floor(this.pos) - this.demi - 1);
    this.tampon = buf.slice(jeter);
    this.pos -= jeter;
    return Float32Array.from(sortie);
  }
}

/* ---------- Extraction continue des pics ---------- */
export class Extracteur {
  constructor() {
    this.tampon = new Float32Array(0);
    this.trames = [];         // spectres logarithmiques récents, blanchis
    this.numero = 0;          // numéro de la prochaine trame calculée
    this.moyenne = null;      // coloration moyenne (enceinte + salle + micro)
    this.niveau = 0;          // énergie lissée, pour l'indicateur et le silence
    this.re = new Float32Array(FENETRE);
    this.im = new Float32Array(FENETRE);
  }

  /** Reçoit du son à 8 kHz, renvoie les pics confirmés [trame, bin]. */
  pousser(son) {
    const buf = new Float32Array(this.tampon.length + son.length);
    buf.set(this.tampon); buf.set(son, this.tampon.length);
    const pics = [];
    let d = 0;
    for (; d + FENETRE <= buf.length; d += PAS) {
      this.#trame(buf, d);
      if (this.trames.length > 2 * VOIS_T) {
        this.#pics(pics);
        this.trames.shift();
      }
    }
    this.tampon = buf.slice(d);
    return pics;
  }

  #trame(buf, d) {
    const { re, im } = this;
    let energie = 0;
    for (let i = 0; i < FENETRE; i++) {
      const v = buf[d + renv[i]];
      re[i] = v * hann[renv[i]]; im[i] = 0;
      energie += v * v;
    }
    this.niveau = 0.7 * this.niveau + 0.3 * Math.sqrt(energie / FENETRE);
    fft(re, im);
    const s = new Float32Array(BIN_MAX + 1);
    for (let k = BIN_MIN; k <= BIN_MAX; k++) s[k] = Math.log(re[k] * re[k] + im[k] * im[k] + 1e-7);
    if (!this.moyenne) this.moyenne = s.slice();
    const m = this.moyenne, a = this.numero < 60 ? 0.05 : 0.015;
    const blanc = new Float32Array(BIN_MAX + 1);
    let moy = 0;
    for (let k = BIN_MIN; k <= BIN_MAX; k++) {
      m[k] += a * (s[k] - m[k]);
      blanc[k] = s[k] - 0.6 * m[k];
      moy += blanc[k];
    }
    blanc.moy = moy / (BIN_MAX - BIN_MIN + 1);
    blanc.fort = energie / FENETRE > 1e-9;
    this.trames.push(blanc);
    this.numero++;
  }

  #pics(sortie) {
    const c = this.trames[VOIS_T];
    if (!c.fort) return;
    const t = this.numero - 1 - VOIS_T;
    const candidats = [];
    boucle: for (let k = BIN_MIN + 1; k < BIN_MAX; k++) {
      const v = c[k];
      if (v < c.moy + 2.2) continue;
      if (v <= c[k - 1] || v < c[k + 1]) continue;
      const a = Math.max(BIN_MIN, k - VOIS_F), b = Math.min(BIN_MAX, k + VOIS_F);
      for (let i = a; i <= b; i++) if (c[i] > v) { continue boucle; }
      for (let j = 0; j < this.trames.length; j++) {
        if (j === VOIS_T) continue;
        const tr = this.trames[j];
        for (let i = a; i <= b; i++) if (tr[i] > v) continue boucle;
      }
      candidats.push([v - c.moy, k]);
    }
    candidats.sort((x, y) => y[0] - x[0]);
    for (const [, k] of candidats.slice(0, PICS_PAR_TRAME)) sortie.push([t, k]);
  }
}

/** Empreinte complète d'un son à 8 kHz (Float32Array). */
export function empreinte(son, progres) {
  const ex = new Extracteur();
  const pics = [], bloc = FREQ * 10;
  for (let i = 0; i < son.length; i += bloc) {
    for (const p of ex.pousser(son.subarray(i, i + bloc))) pics.push(p);
    progres?.(Math.min(1, (i + bloc) / son.length));
  }
  for (const p of ex.pousser(new Float32Array(FENETRE + PAS * (VOIS_T + 1)))) pics.push(p);
  return pics;
}

/* ---------- Sérialisation compacte : 3 octets par pic ---------- */
export function encoderPics(pics) {
  const o = [];
  let avant = 0;
  for (const [t, k] of pics) {
    let d = t - avant;
    while (d > 126) { o.push(127, 0, 0); d -= 127; }
    o.push(d, k >> 8, k & 255);
    avant = t;
  }
  let s = '';
  for (let i = 0; i < o.length; i += 8192) s += String.fromCharCode(...o.slice(i, i + 8192));
  return btoa(s);
}
export function decoderPics(b64) {
  const s = atob(b64), pics = [];
  let t = 0;
  for (let i = 0; i + 2 < s.length; i += 3) {
    const d = s.charCodeAt(i);
    t += d;
    if (d === 127) continue;
    pics.push([t, (s.charCodeAt(i + 1) << 8) | s.charCodeAt(i + 2)]);
  }
  return pics;
}
