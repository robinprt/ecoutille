// Extrait la seule piste son d'un MP4 ou d'un MOV, sans charger l'image : un master de
// plusieurs gigaoctets ne coûte alors que le poids de son audio.
// Rend { octets, retrait, avance, duree } (octets à passer à decodeAudioData, temps en secondes),
// ou null si le fichier sort de ce cadre.
const FREQS = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const nom = (d, p) => String.fromCharCode(d.getUint8(p), d.getUint8(p + 1), d.getUint8(p + 2), d.getUint8(p + 3));
const lire = async (f, a, n) => new DataView(await f.slice(a, a + n).arrayBuffer());

/** Boîtes directement contenues entre a et b : [type, début du contenu, fin]. */
function* boites(d, a, b) {
  while (a + 8 <= b) {
    let t = d.getUint32(a), e = 8; const n = nom(d, a + 4);
    if (t === 1) { t = Number(d.getBigUint64(a + 8)); e = 16; } else if (t === 0) t = b - a;
    if (t < e || a + t > b) return;
    yield [n, a + e, a + t]; a += t;
  }
}
const une = (d, z, ...chemin) => { for (const n of chemin) { let r = null; for (const x of boites(d, z[1], z[2])) if (x[0] === n) { r = x; break; } if (!r) return null; z = r; } return z; };

async function index(f) {
  for (let a = 0; a + 8 <= f.size;) {
    const d = await lire(f, a, 16); if (d.byteLength < 8) return null;
    let t = d.getUint32(0), e = 8; const n = nom(d, 4);
    if (!/^[a-zA-Z0-9 ©]{4}$/.test(n)) return null;
    if (t === 1) { t = Number(d.getBigUint64(8)); e = 16; } else if (t === 0) t = f.size - a;
    if (t < e) return null;
    if (n === 'moov') { if (t > 200e6) return null; const m = await lire(f, a + e, t - e); return une(m, ['', 0, m.byteLength], 'mvex') ? null : m; } // fragmenté : non pris en charge
    a += t;
  }
  return null;
}

export async function pisteSon(f) {
  const d = await index(f); if (!d) return null;
  const tout = ['', 0, d.byteLength], mvhd = une(d, tout, 'mvhd'), v1 = d.getUint8(mvhd[1]), echelleFilm = d.getUint32(mvhd[1] + (v1 ? 20 : 12)), duree = (v1 ? Number(d.getBigUint64(mvhd[1] + 24)) : d.getUint32(mvhd[1] + 16)) / echelleFilm;
  for (const p of boites(d, 0, d.byteLength)) {
    if (p[0] !== 'trak') continue;
    const md = une(d, p, 'mdia'), hdlr = une(d, md, 'hdlr'); if (nom(d, hdlr[1] + 8) !== 'soun') continue;
    const mdhd = une(d, md, 'mdhd'), echelle = d.getUint32(mdhd[1] + (d.getUint8(mdhd[1]) ? 20 : 12)), st = une(d, md, 'minf', 'stbl');
    const format = son(d, une(d, st, 'stsd')); if (!format) return null;
    // Montage de la piste : silence éventuel au début, puis point d'entrée (amorce du codeur AAC).
    let retrait = 0, avance = 0; const elst = une(d, p, 'edts', 'elst');
    if (elst) {
      const v = d.getUint8(elst[1]), n = d.getUint32(elst[1] + 4); let q = elst[1] + 8, vus = 0;
      for (let i = 0; i < n; i++) {
        const dur = v ? Number(d.getBigUint64(q)) : d.getUint32(q), m = v ? Number(d.getBigInt64(q + 8)) : d.getInt32(q + 4); q += v ? 20 : 12;
        if (m < 0) avance += dur / echelleFilm; else { if (vus++) return null; retrait = m / echelle; } // plusieurs coupes : laissé au navigateur
      }
    }
    const octets = await assembler(f, d, st, format); return octets && { octets, retrait, avance, duree };
  }
  return null;
}

/** Description du son : AAC, ou PCM des masters QuickTime. */
function son(d, stsd) {
  const a = stsd[1] + 8, code = nom(d, a + 4), fin = a + d.getUint32(a), q = a + 16, version = d.getUint16(q);
  let canaux = d.getUint16(q + 8), bits = d.getUint16(q + 10), freq = d.getUint32(q + 16) >>> 16, drapeaux = 0;
  if (version === 2) { freq = d.getFloat64(q + 24); canaux = d.getUint32(q + 32); bits = d.getUint32(q + 40); drapeaux = d.getUint32(q + 44); }
  if (code === 'mp4a') {
    let p = -1; for (let i = q + 20; i < fin - 8; i++) if (nom(d, i) === 'esds') { p = i + 8; break; }
    if (p < 0) return null;
    const taille = () => { let n = 0, o; do { o = d.getUint8(p++); n = (n << 7) | (o & 127); } while (o & 128); return n; };
    if (d.getUint8(p++) !== 3) return null; taille(); p += 2; const fl = d.getUint8(p++); if (fl & 128) p += 2; if (fl & 64) p += 1 + d.getUint8(p); if (fl & 32) p += 2;
    if (d.getUint8(p++) !== 4) return null; taille(); if (d.getUint8(p) !== 0x40) return null; p += 13;
    if (d.getUint8(p++) !== 5) return null; taille();
    const c = d.getUint16(p); let objet = c >> 11, fi = (c >> 7) & 15; const can = (c >> 3) & 15;
    if (objet === 5 || objet === 29) objet = 2; // HE-AAC : le décodeur retrouve l'extension dans le flux
    return objet > 4 || fi > 12 || !can || can > 7 ? null : { aac: true, objet, fi, canaux: can };
  }
  if (version === 0 && !freq) return null;
  const enda = () => { for (let i = q + 20; i < fin - 5; i++) if (nom(d, i) === 'enda') return d.getUint16(i + 4) === 1; return false; };
  const pcm = { sowt: () => [16, true], twos: () => [bits || 16, false], in24: () => [24, enda()], in32: () => [32, enda()], lpcm: () => (drapeaux & 1 ? null : [bits, !(drapeaux & 2)]) }[code]?.();
  return !pcm || ![16, 24, 32].includes(pcm[0]) || !canaux || canaux > 32 || !freq ? null : { bits: pcm[0], petit: pcm[1], canaux, freq };
}

async function assembler(f, d, st, format) {
  const stsz = une(d, st, 'stsz')[1], stsc = une(d, st, 'stsc')[1], gros = une(d, st, 'co64'), co = (gros || une(d, st, 'stco'))[1];
  const fixe = d.getUint32(stsz + 4), total = d.getUint32(stsz + 8), nb = d.getUint32(co + 4), regles = d.getUint32(stsc + 4), trame = format.aac ? 0 : (format.canaux * format.bits) / 8;
  const taille = (i) => (format.aac ? fixe || d.getUint32(stsz + 12 + 4 * i) : trame);
  const morceaux = []; let i = 0, r = 0;
  for (let k = 0; k < nb && i < total; k++) {
    while (r + 1 < regles && d.getUint32(stsc + 8 + 12 * (r + 1)) <= k + 1) r++;
    const a = gros ? Number(d.getBigUint64(co + 8 + 8 * k)) : d.getUint32(co + 8 + 4 * k), n = Math.min(d.getUint32(stsc + 12 + 12 * r), total - i);
    let t = 0; if (trame) { t = n * trame; i += n; } else for (let j = 0; j < n; j++) t += taille(i++);
    const der = morceaux.at(-1); if (der && der[1] === a) der[1] = a + t; else morceaux.push([a, a + t]);
  }
  if (morceaux.reduce((x, [a, b]) => x + b - a, 0) > 1.6e9) return null;
  const brut = await new Blob(morceaux.map(([a, b]) => f.slice(a, b))).arrayBuffer();
  if (!format.aac) return wav(brut, format);
  const src = new Uint8Array(brut), sortie = new Uint8Array(src.length + 7 * total); let p = 0, s = 0;
  for (let j = 0; j < total; j++) {
    const n = taille(j), l = n + 7;
    sortie.set([0xff, 0xf1, ((format.objet - 1) << 6) | (format.fi << 2) | (format.canaux >> 2), ((format.canaux & 3) << 6) | (l >> 11), (l >> 3) & 255, ((l & 7) << 5) | 31, 0xfc], s);
    sortie.set(src.subarray(p, p + n), s + 7); p += n; s += l;
  }
  return sortie.buffer;
}

/** WAV mono 16 bits : la moyenne des voies suffit à l'empreinte et divise le poids. */
function wav(brut, { bits, petit, canaux, freq }) {
  const o = bits / 8, n = Math.floor(brut.byteLength / (o * canaux)), src = new DataView(brut), t = new ArrayBuffer(44 + n * 2), h = new DataView(t), s = new Int16Array(t, 44);
  const ecrire = (p, x) => [...x].forEach((c, i) => h.setUint8(p + i, c.charCodeAt(0)));
  ecrire(0, 'RIFF'); h.setUint32(4, 36 + n * 2, true); ecrire(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true); h.setUint32(24, freq, true); h.setUint32(28, freq * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); ecrire(36, 'data'); h.setUint32(40, n * 2, true);
  const fort = petit ? o - 2 : 0; // les deux octets de poids fort suffisent
  for (let i = 0, p = 0; i < n; i++) { let x = 0; for (let c = 0; c < canaux; c++, p += o) x += src.getInt16(p + fort, petit); s[i] = x / canaux; }
  return t;
}
