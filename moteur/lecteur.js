// Le lecteur : choix de la langue, écoute, sous-titres calés. Utilisé tel quel sur
// le téléphone du visiteur, dans la démonstration et dans l'atelier.
import { decoderPics } from './empreinte.js';
import { Index, EcouteSouple } from './reconnaissance.js';
import { textes, sens } from './langues-ui.js';

const CONTROLE_S = 45;       // vérification discrète du calage
const PATIENCE_S = 9;        // délai avant de proposer l'image
const CONFIRMATION_S = 3;    // le micro reste ouvert un instant pour confirmer le calage

const el = (nom, attrs = {}, ...enfants) => {
  const e = document.createElement(nom);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...enfants.filter((x) => x != null));
  return e;
};
const ICONES = {
  recaler: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
  langue: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3.5 9h17M3.5 15h17M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18',
  voix: 'M4 9v6h4l5 4V5L8 9H4ZM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12',
};
const icone = (n) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICONES[n]); s.append(p); return s;
};

export class Lecteur {
  /** source : { ouvrir, ecouter(cb), pause, fermer, freq } ; evenement(nom, details) facultatif. */
  constructor(racine, paquet, source, { evenement, embarque } = {}) {
    Object.assign(this, { racine, paquet, source, evenement, embarque });
    this.index = new Index(paquet.videos.map((v) => ({ ...v, pics: decoderPics(v.pics) })));
    this.taille = +(lire('ecoutille-taille') || 1);
    this.tour = 0;
    racine.classList.add('lecteur');
    this.vis = () => { if (document.hidden || !this.cal) return; this.#reveil(); if (!this.embarque) { this.#veille(); this.#controler(); } };
    document.addEventListener('visibilitychange', this.vis);
    this.accueil();
  }

  /** Remplace les textes sans interrompre l'écoute. Renvoie false si la structure a changé. */
  majTextes(paquet) {
    const forme = (p) => JSON.stringify([p.lieu.nom, Object.keys(p.langues), p.videos.map((v) => [v.id, v.pics.length, v.duree, v.repere?.t, Object.keys(v.langues)])]);
    if (forme(paquet) !== forme(this.paquet)) return false;
    this.paquet = paquet;
    for (const v of this.index.videos) { const n = paquet.videos.find((x) => x.id === v.id); v.langues = n.langues; v.titre = n.titre; v.titres = n.titres; v.apres = n.apres; }
    this.versionTextes = (this.versionTextes || 0) + 1;
    return true;
  }

  #vue(nom, ...enfants) {
    this.racine.dataset.vue = nom;
    const t = textes(this.langue);
    this.racine.lang = this.langue || 'en'; this.racine.dir = sens(this.langue);
    const suivi = this.racine.contains(document.activeElement);
    this.racine.replaceChildren(...enfants.filter(Boolean));
    if (suivi) { const h = this.racine.querySelector('h1') || this.racine.querySelector('button'); if (h?.tagName === 'H1') h.tabIndex = -1; h?.focus({ preventScroll: true }); } // clavier et lecteurs d'écran : on reprend en tête de la nouvelle vue
    return t;
  }

  /* ---------- 1. Choix de la langue ---------- */
  accueil() {
    this.#arret(); this.seul = null;
    const dispo = Object.keys(this.paquet.langues);
    const voulue = [this.langue, ...(navigator.languages || [])].filter(Boolean).map((l) => l.toLowerCase());
    const pref = voulue.map((l) => dispo.find((d) => d.toLowerCase() === l) || dispo.find((d) => d.slice(0, 2) === l.slice(0, 2))).find(Boolean) || dispo[0];
    const ordre = [pref, ...dispo.filter((l) => l !== pref)];
    const t = textes(pref);
    this.langue ??= null;
    this.#vue('accueil',
      el('div', { class: 'l-tete' }, el('p', { class: 'l-lieu' }, this.paquet.lieu.nom), el('h1', { lang: pref, dir: sens(pref) }, t.choix)),
      el('div', { class: 'l-langues' }, ...ordre.map((l, i) => el('button', { type: 'button', lang: l, dir: sens(l), class: i ? '' : 'pref', onclick: () => this.choisir(l) }, this.paquet.langues[l]))),
      el('p', { class: 'l-secret', lang: pref, dir: sens(pref) }, t.secret));
    this.racine.lang = pref; this.racine.dir = 'ltr';
  }

  choisir(l) {
    this.langue = l; this.evenement?.('choix', {});
    if (this.cal) { this.#afficher(); return; }
    this.ecouter();
  }

  /* ---------- 2. Écoute ---------- */
  async ecouter() {
    if (!this.index.videos.some((v) => v.pics.length)) return this.parImage(); // films muets : le micro ne servirait à rien
    this.#arret();
    const tour = this.tour;
    const jauge = el('div', { class: 'l-ondes', 'aria-hidden': 'true' }, ...Array.from({ length: 5 }, () => el('i')));
    const aide = el('p', { class: 'l-aide', role: 'status' });
    const t = textes(this.langue);
    const image = el('button', { type: 'button', class: 'l-second', hidden: true, onclick: () => this.parImage() }, t.image);
    this.#vue('ecoute', jauge, el('h1', {}, t.ecoute), aide, image, this.#retour(t));
    try {
      await this.source.ouvrir();
    } catch (e) {
      if (e?.name === 'NotAllowedError') this.evenement?.('refus', {});
      if (tour === this.tour) this.parImage(t.refus);
      return;
    }
    if (tour !== this.tour) { if (this.racine.dataset.vue !== 'ecoute') this.source.fermer(); return; }
    const debut = performance.now();
    this.minuteur = setInterval(() => {
      const s = (performance.now() - debut) / 1000;
      if (s > 8) this.seul = null; // le visiteur a pu changer de salle
      if (s > 5) aide.textContent = t.approche;
      if (s > PATIENCE_S) { aide.textContent = `${t.rien} ${t.approche}`; image.hidden = !this.#reperes().length; }
      if (s > 40) this.parImage(t.rien);
    }, 500);
    const barres = [...jauge.children];
    await this.#oreille((r) => { this.#caler(r); this.evenement?.('cale', { langue: this.langue, video: r.video.id, secondes: (performance.now() - debut) / 1000 }); this.#afficher(); },
      (n) => { const v = Math.min(1, Math.sqrt(n) * 2.6); barres.forEach((b, i) => (b.style.transform = `scaleY(${0.12 + v * [0.5, 0.8, 1, 0.75, 0.45][i] * (0.7 + 0.3 * Math.random())})`)); });
  }

  /** Écoute jusqu'à une reconnaissance certaine, la confirme quelques secondes, puis rend le micro. */
  async #oreille(trouve, niveau, max = Infinity) {
    this.#finEcoute();
    const jeton = (this.enEcoute = { couper: null, fini: false });
    let e = new EcouteSouple(this.index, this.source.freq, this.seul, this.cal?.vitesse), fin = max, premier = null, pour = this.seul;
    const couper = await this.source.ecouter((bloc) => {
      if (jeton.fini) return;
      const recu = performance.now();
      if (!premier && pour !== this.seul) { pour = this.seul; e = new EcouteSouple(this.index, this.source.freq, pour, this.cal?.vitesse); }
      const r = e.pousser(bloc);
      if (!premier) niveau?.(e.niveau);
      if (r && !premier) { premier = r; fin = e.secondes + CONFIRMATION_S; trouve({ ...r, recu }); }
      else if (r && this.cal && (r.video !== this.cal.video || Math.abs(this.#ecart(r, recu)) > 0.25)) this.#caler({ ...r, recu });
      if (e.secondes > fin) { if (!premier) this.seul = null; this.#finEcoute(jeton); } // film choisi introuvable : le prochain contrôle les écoute tous
      else if (!premier && e.secondes > 20) e = new EcouteSouple(this.index, this.source.freq, this.seul, this.cal?.vitesse); // repart à neuf si le film a changé
    });
    if (jeton.fini) couper(); else jeton.couper = couper;
  }
  #ecart({ position }, recu) {
    const v = this.cal.video, e = ((recu - this.cal.zero) / 1000) * this.cal.vitesse - position, T = tour(v);
    return v.apres?.film && v.apres.film !== v.id ? e : ((((e + T / 2) % T) + T) % T) - T / 2;
  }
  #finEcoute(jeton = this.enEcoute) {
    if (!jeton) return;
    jeton.fini = true; jeton.couper?.(); jeton.couper = null;
    if (this.enEcoute === jeton) this.enEcoute = null;
  }

  #caler({ video, position, recu = performance.now(), vitesse = 1 }) {
    this.cal = { video, vitesse, zero: recu - (position / vitesse) * 1000, controle: performance.now() };
    this.horloges = [Date.now(), performance.now()];
  }
  /** L'horloge fine du navigateur s'arrête quand le téléphone dort ; celle du système, non. On rattrape la différence. */
  #reveil() {
    const [d, p] = this.horloges, perdu = (Date.now() - d) - (performance.now() - p);
    if (perdu > 250 && perdu < 6 * 3600e3) { this.cal.zero -= perdu; this.horloges = [Date.now(), performance.now()]; }
  }
  /** Position actuelle dans la vidéo, en secondes. Au-delà de la durée : le noir entre deux passages. */
  get position() {
    if (!this.cal) return null;
    const c = this.cal; let p = ((performance.now() - c.zero) / 1000) * c.vitesse;
    while (p >= tour(c.video)) { // fin d'un passage : le lieu a pu dire quel film vient ensuite, et après quelle pause
      p -= tour(c.video); c.zero += (tour(c.video) / c.vitesse) * 1000; c.passages = (c.passages || 0) + 1; c.declare = !!c.video.apres;
      const suite = c.video.apres?.film && this.index.videos.find((v) => v.id === c.video.apres.film);
      if (suite && suite !== c.video) { c.video = suite; this.seul = null; }
    }
    return Math.max(0, p);
  }

  /* ---------- 2 bis. Calage par l'image, sans micro ---------- */
  #reperes() { return this.paquet.videos.filter((v) => v.repere && (!this.seul || v.id === this.seul)); }
  parImage(message) {
    this.#arret();
    const t = textes(this.langue), reps = this.#reperes();
    this.#vue('image',
      message ? el('p', { class: 'l-alerte', role: 'alert' }, message) : null,
      reps.length ? el('h1', {}, t.imageAide) : null,
      el('div', { class: `l-images${reps.length > 4 ? ' dense' : ''}` }, ...reps.map((v) => el('button', { type: 'button', onclick: () => {
        this.#caler({ video: this.index.videos.find((x) => x.id === v.id), position: v.repere.t });
        this.sansMicro = true; this.evenement?.('cale', { langue: this.langue, video: v.id, secondes: 0, image: true }); this.#afficher();
      } }, el('img', { src: v.repere.image, alt: '' }), el('span', {}, this.#titre(v))))),
      el('button', { type: 'button', class: 'l-second', onclick: () => { this.sansMicro = false; this.ecouter(); } }, t.encore),
      this.#retour(t));
  }
  /** Deux écrans sonores proches : le visiteur dit lequel il regarde, on n'écoute plus que celui-là. */
  choisirFilm() {
    const t = textes(this.langue);
    this.#vue('image', el('h1', {}, t.lequel),
      el('div', { class: `l-images${this.paquet.videos.length > 4 ? ' dense' : ''}` }, ...this.paquet.videos.map((v) => el('button', { type: 'button', onclick: () => {
        this.seul = v.id; if (this.sansMicro) this.parImage(); else this.ecouter();
      } }, v.repere ? el('img', { src: v.repere.image, alt: '' }) : null, el('span', {}, this.#titre(v))))),
      el('button', { type: 'button', class: 'l-retour', onclick: () => this.#afficher() }, t.retour));
  }
  #retour(t) { return el('button', { type: 'button', class: 'l-retour', onclick: () => this.accueil() }, t.langue); }
  #titre(v) { return v.titres?.[this.langue] || v.titre; }

  /* ---------- 3. Sous-titres ---------- */
  #afficher() {
    clearInterval(this.minuteur);
    const t = textes(this.langue);
    this.#veille();
    const avant = el('p', { class: 'l-avant', 'aria-hidden': 'true' });
    const texte = el('p', { class: 'l-texte', 'aria-live': 'polite' });
    const fil = el('i');
    const titre = el('h1', {}), tete = el('div', { class: 'l-titre' }, titre);
    if (this.paquet.videos.length > 1) tete.append(el('button', { type: 'button', onclick: () => this.choisirFilm() }, t.autre));
    const bouton = (nom, ico, action, contenu) => el('button', { type: 'button', 'aria-label': nom, title: nom, onclick: action }, ico ? icone(ico) : el('bdi', { dir: 'ltr' }, contenu));
    const voixDispo = 'speechSynthesis' in window && !this.embarque;
    const voix = voixDispo ? bouton(t.voix, 'voix', () => { this.lireVoix = !this.lireVoix; voix.setAttribute('aria-pressed', this.lireVoix); if (!this.lireVoix) speechSynthesis.cancel(); }) : null;
    voix?.setAttribute('aria-pressed', !!this.lireVoix);
    const recaler = bouton(t.recaler, 'recaler', () => (this.sansMicro ? this.parImage() : this.ecouter()));
    recaler.append(el('span', { 'aria-hidden': 'true' }, t.recaler));
    this.#vue('texte',
      el('div', { class: 'l-fil' }, fil), tete,
      el('div', { class: 'l-scene' }, avant, texte),
      el('div', { class: 'l-outils' },
        bouton(t.moins, null, () => this.#tailler(-0.15), 'A−'), bouton(t.plus, null, () => this.#tailler(0.15), 'A+'), voix,
        recaler, bouton(t.langue, 'langue', () => this.#changerLangue())));
    this.#tailler(0);
    let etat = null, passages = this.cal.passages;
    const tour = this.tour;
    const trame = () => {
      if (tour !== this.tour || this.racine.dataset.vue !== 'texte' || !this.cal) return;
      const p = this.position, v = this.cal.video, reps = v.langues[this.langue] || Object.values(v.langues)[0] || [];
      fil.style.transform = `scaleX(${Math.min(1, p / v.duree)})`;
      // Le film vient de finir : sans contrôle discret possible, on propose de se recaler.
      if (passages !== this.cal.passages) {
        passages = this.cal.passages; const { declare } = this.cal;
        (this.sansMicro ? Promise.resolve(false) : this.source.discret()).then((oui) => { if (oui) this.#controler(); else if (!declare) recaler.classList.add('attire'); });
      }
      let i = -1;
      for (let k = 0; k < reps.length && reps[k][0] <= p + 0.05; k++) i = k;
      const actif = i >= 0 && p < reps[i][1] + 0.35;
      const cle = `${v.id}/${i}/${actif}/${this.versionTextes}`;
      if (cle !== etat) {
        etat = cle;
        titre.textContent = this.#titre(v);
        avant.textContent = actif ? (reps[i - 1]?.[2] ?? '') : (reps[i]?.[2] ?? '');
        texte.textContent = actif ? reps[i][2] : t.attente;
        texte.classList.toggle('vide', !actif);
        if (actif && this.lireVoix) this.#dire(reps[i][2]);
      }
      if (!this.sansMicro && !this.enEcoute && performance.now() - this.cal.controle > CONTROLE_S * 1000) this.#controler();
      this.image = requestAnimationFrame(trame);
    };
    cancelAnimationFrame(this.image);
    trame();
  }

  #changerLangue() {
    const t = textes(this.langue);
    this.#vue('accueil', el('div', { class: 'l-tete' }, el('p', { class: 'l-lieu' }, this.paquet.lieu.nom), el('h1', {}, t.choix)),
      el('div', { class: 'l-langues' }, ...Object.entries(this.paquet.langues).map(([l, n]) => el('button', { type: 'button', lang: l, dir: sens(l), class: l === this.langue ? 'pref' : '', onclick: () => this.choisir(l) }, n))));
  }

  /** Contrôle discret : si l'écran a changé de film ou de moment, on suit. */
  async #controler() {
    if (this.sansMicro || this.enEcoute) return;
    this.cal.controle = performance.now();
    const tour = this.tour;
    try {
      if (!(await this.source.discret())) return;
      await this.source.ouvrir();
      if (tour !== this.tour) { if (this.racine.dataset.vue !== 'ecoute') this.source.fermer(); return; }
      await this.#oreille((r) => this.#caler(r), null, 12);
    } catch { /* le calage courant reste valable */ }
  }
  recontroler() { return this.#controler(); }

  #tailler(d) {
    this.taille = Math.max(0.7, Math.min(2.2, this.taille + d));
    this.racine.style.setProperty('--taille', this.taille);
    try { localStorage.setItem('ecoutille-taille', this.taille); } catch { /* navigation privée */ }
  }
  #dire(x) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(x); u.lang = this.langue; u.rate = 1.05;
    speechSynthesis.speak(u);
  }
  async #veille() {
    if (this.embarque || (this.verrou && !this.verrou.released)) return;
    try { this.verrou = await navigator.wakeLock?.request('screen'); } catch { /* facultatif */ }
  }
  #arret() {
    this.tour++; clearInterval(this.minuteur); cancelAnimationFrame(this.image);
    this.#finEcoute();
    if ('speechSynthesis' in window && this.lireVoix) speechSynthesis.cancel();
    this.cal = null;
  }
  detruire() { this.#arret(); this.source.fermer(); this.verrou?.release?.(); document.removeEventListener('visibilitychange', this.vis); this.racine.replaceChildren(); }
}
/** Durée d'un tour complet : le film, puis la pause déclarée par le lieu. */
function tour(v) { return v.duree + (v.apres?.pause || 0); }
function lire(k) { try { return localStorage.getItem(k); } catch { return null; } }
