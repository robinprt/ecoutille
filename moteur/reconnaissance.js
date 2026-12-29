// Reconnaissance : quelle vidéo passe, et à quel instant ?
import { Extracteur, Reechantillonneur, TRAME_S } from './empreinte.js';

const DT_MIN = 2, DT_MAX = 63, DF_MAX = 127, EVENTAIL = 10;

/** Associe chaque pic aux suivants : des paires bien plus rares qu'un pic seul. */
function paires(pics, sortie, debut = 0) {
  for (let i = debut; i < pics.length; i++) {
    const [t1, f1] = pics[i];
    let n = 0;
    for (let j = i + 1; j < pics.length && n < EVENTAIL; j++) {
      const dt = pics[j][0] - t1;
      if (dt < DT_MIN) continue;
      if (dt > DT_MAX) break;
      const df = pics[j][1] - f1;
      if (df > DF_MAX || df < -DF_MAX) continue;
      sortie(t1, f1, df, dt);
      n++;
    }
  }
}
const cle = (f1, df, dt) => ((f1 >> 1) << 14) | (((df + 128) >> 1) << 7) | dt;

export class Index {
  /** videos : [{ id, duree, pics:[[trame, bin]] }] */
  constructor(videos) {
    this.videos = videos;
    this.table = new Map();
    videos.forEach((v, n) => {
      paires(v.pics, (t, f1, df, dt) => {
        const c = cle(f1, df, dt);
        let l = this.table.get(c);
        if (!l) this.table.set(c, (l = []));
        l.push(n, t);
      });
    });
  }
}

/**
 * Écoute en continu. pousser(son) renvoie null tant que rien n'est certain,
 * puis { video, position, votes, second, confiance } ; position = instant de la
 * vidéo (en secondes) au moment du dernier échantillon reçu.
 */
export class Ecoute {
  /** seul : identifiant d'un film, quand le visiteur a dit lequel il regarde. */
  constructor(index, freqEntree, seul) {
    this.index = index;
    this.seul = seul == null ? -1 : index.videos.findIndex((v) => v.id === seul);
    this.re = new Reechantillonneur(freqEntree);
    this.ex = new Extracteur();
    this.pics = [];
    this.fait = 0;
    this.recus = 0;
    this.freq = freqEntree;
    this.votes = index.videos.map(() => new Map());
    this.confirmations = 0;
    this.dernier = null;
  }
  get secondes() { return this.recus / this.freq; }
  get niveau() { return this.ex.niveau; }

  pousser(son) {
    this.recus += son.length;
    const nouveaux = this.ex.pousser(this.re.pousser(son));
    if (nouveaux.length) this.pics.push(...nouveaux);
    // Un pic n'est exploité que lorsque toutes ses paires possibles sont connues.
    const limite = this.ex.numero - DT_MAX - 6;
    let fin = this.fait;
    while (fin < this.pics.length && this.pics[fin][0] < limite) fin++;
    // Les pics récents votent aussi, provisoirement, pour répondre vite.
    this.#voter(this.fait, fin, this.votes);
    this.fait = fin;
    return this.#decider();
  }

  #voter(debut, fin, votes) {
    if (fin <= debut) return;
    const extrait = this.pics.slice(debut);
    const max = fin - debut;
    let i = -1, courant = null;
    paires(extrait, (t1, f1, df, dt) => {
      if (courant === null || i >= 0 && (extrait[i][0] !== t1 || extrait[i][1] !== f1)) {
        do { i++; } while (extrait[i][0] !== t1 || extrait[i][1] !== f1);
        courant = i;
      }
      if (i >= max) return;
      for (let e = -1; e <= 1; e++) {
        const l = this.index.table.get(cle(f1, df, dt + e));
        if (!l) continue;
        for (let k = 0; k < l.length; k += 2) {
          if (this.seul >= 0 && l[k] !== this.seul) continue;
          const m = votes[l[k]], d = l[k + 1] - t1;
          m.set(d, (m.get(d) || 0) + (e === 0 ? 1 : 0.6));
        }
      }
    });
  }

  #decider() {
    // Copie provisoire : confirmés + pics récents.
    const votes = this.votes.map((m) => new Map(m));
    this.#voter(this.fait, this.pics.length, votes);
    let v1 = 0, vid = -1, dec = 0, v2 = 0;
    const lisse = (m, d) => (m.get(d) || 0) + 0.8 * ((m.get(d - 1) || 0) + (m.get(d + 1) || 0));
    votes.forEach((m, n) => {
      for (const d of m.keys()) {
        const s = lisse(m, d);
        if (s > v1) { v1 = s; vid = n; dec = d; }
      }
    });
    votes.forEach((m, n) => {
      for (const d of m.keys()) {
        if (n === vid && Math.abs(d - dec) <= 5) continue;
        const s = lisse(m, d);
        if (s > v2) v2 = s;
      }
    });
    this.etat = { votes: v1, second: v2 };
    if (vid < 0) return null;
    const net = v1 >= 14 && v1 >= 2 * v2 + 4;
    const memeEndroit = this.dernier && this.dernier.vid === vid && Math.abs(this.dernier.dec - dec) <= 2;
    this.confirmations = net ? (memeEndroit ? this.confirmations + 1 : 1) : 0;
    this.dernier = { vid, dec };
    const certain = v1 >= 30 && v1 >= 3 * v2;
    if (!net || (this.confirmations < 3 && !certain)) return null;
    const m = votes[vid];
    let p = 0, sp = 0;
    for (let e = -2; e <= 2; e++) { const w = m.get(dec + e) || 0; p += w; sp += w * e; }
    const video = this.index.videos[vid];
    let position = (dec + sp / p) * TRAME_S + this.secondes;
    if (video.duree) position = ((position % video.duree) + video.duree) % video.duree;
    return { video, position, votes: v1, second: v2, confiance: Math.min(1, 1 - v2 / v1) };
  }
}

/** Film tourné à 24 images par seconde et diffusé à 25, ou l'inverse : le son est 4 % plus rapide ou plus lent. */
const VITESSES = [1, 25 / 24, 24 / 25];
const PATIENCE_VITESSE_S = 6;
/**
 * Même usage qu'Ecoute, sur un film joué à une autre vitesse que son fichier. Écoute d'abord à la vitesse
 * attendue ; après quelques secondes sans succès, essaie aussi les autres. Le résultat porte `vitesse`.
 */
export class EcouteSouple {
  constructor(index, freq, seul, vitesse = 1) {
    Object.assign(this, { index, freq, seul, recus: 0, elargie: false, premier: new Ecoute(index, freq / vitesse, seul) });
    this.pistes = [{ v: vitesse, e: this.premier }]; this.depart = vitesse;
  }
  get secondes() { return this.recus / this.freq; }
  get niveau() { return this.premier.niveau; }
  pousser(son) {
    this.recus += son.length;
    for (const p of this.pistes) { const r = p.e.pousser(son); if (r) { this.pistes = [p]; this.premier = p.e; this.elargie = true; return { ...r, vitesse: p.v }; } }
    if (!this.elargie && this.secondes > PATIENCE_VITESSE_S) {
      this.elargie = true;
      for (const v of VITESSES) if (v !== this.depart) this.pistes.push({ v, e: new Ecoute(this.index, this.freq / v, this.seul) });
    }
    return null;
  }
}
