// La démonstration : le film sort vers les haut-parleurs ET vers « l'oreille » du
// téléphone. Aucune horloge n'est partagée : seul le son relie les deux.
import { Lecteur } from './moteur/lecteur.js';
import { Haut_parleur } from './moteur/sources.js';
import { decoderPics, TRAME_S } from './moteur/empreinte.js';
import { codeQR } from './moteur/qr.js';

const $ = (i) => document.getElementById(i);
const film = $('film'), mesure = $('mesure');
let paquet, ctx, oreille, gainBruit, lecteur, courant = 'maree', enSalle = false;

const adresse = new URL('lire.html?lieu=demo', location.href).href;
$('qr').innerHTML = codeQR(adresse);
if (/^(localhost|127\.|\[::1)/.test(location.hostname) || location.protocol !== 'https:') $('qr-texte').textContent = 'En ligne, ce code ouvre la démonstration sur votre téléphone.';

function brouhaha(ctx) {
  // Bruit de foule synthétique : souffle filtré autour de la voix, modulé par syllabes.
  const n = ctx.sampleRate * 7, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  const voix = Array.from({ length: 9 }, () => ({ f: 110 + Math.random() * 130, p: Math.random() * 6, v: 2.4 + Math.random() * 2.2, ph: 0 }));
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / ctx.sampleRate; let s = 0;
    for (const v of voix) { v.ph += (v.f * (1 + 0.12 * Math.sin(t * v.v + v.p))) / ctx.sampleRate; const e = Math.max(0, Math.sin(Math.PI * 2 * v.v * t + v.p)); s += ((v.ph % 1) * 2 - 1) * e; }
    lp += 0.22 * (s * 0.05 + (Math.random() - 0.5) * 0.16 - lp); d[i] = lp;
  }
  const src = ctx.createBufferSource(); src.buffer = b; src.loop = true; src.start(); return src;
}

function installer() {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  const son = ctx.createMediaElementSource(film);
  oreille = ctx.createGain(); gainBruit = ctx.createGain(); gainBruit.gain.value = 0;
  const audible = ctx.createGain(); audible.gain.value = 0.5;
  son.connect(ctx.destination); son.connect(oreille);
  const foule = brouhaha(ctx); foule.connect(gainBruit); gainBruit.connect(oreille); gainBruit.connect(audible).connect(ctx.destination);
}

const attente = { vivant: false, freq: 48000, async ouvrir() { await lancer(); Object.setPrototypeOf(this, Haut_parleur.prototype); this.ctx = ctx; this.noeud = oreille; this.freq = ctx.sampleRate; Object.defineProperty(this, 'vivant', { value: true }); }, pause() {}, fermer() {} };

async function lancer() {
  if (!ctx) installer();
  await ctx.resume(); await film.play().catch((e) => { if (e.name !== 'AbortError') throw e; }); $('lancer').hidden = true; film.controls = true;
}
$('lancer').onclick = async () => { await lancer(); if (!lecteur.langue) lecteur.choisir('en'); };

function ecart() {
  const p = lecteur?.position; if (p == null || lecteur.cal.video.id !== courant) return null;
  const d = film.duration || 1; let e = p - film.currentTime; if (e > d / 2) e -= d; if (e < -d / 2) e += d; return e * 1000;
}
let dernier = null;
setInterval(() => {
  const e = ecart(); if (e === null || film.paused || film.seeking) return;
  if (Math.abs(e) > 700 && !lecteur.enEcoute) { mesure.textContent = 'Le film a bougé, le téléphone réécoute…'; lecteur.recontroler(); }
  else if (Math.abs(e) <= 700) mesure.innerHTML = `${dernier ? `Calé en <b>${dernier.toFixed(1).replace('.', ',')} s</b>, ` : ''}écart avec le film <b>${Math.round(Math.abs(e))} ms</b>`;
}, 400);

async function changer(id, t = 0) {
  courant = id; const jouait = !film.paused; film.src = `demo/${id}.mp4`; film.poster = `demo/${id}.jpg`; film.currentTime = t;
  if (jouait || ctx) await lancer();
  if (lecteur.langue) { mesure.textContent = 'Nouveau film à l’écran, le téléphone réécoute…'; lecteur.ecouter(); }
}
film.onended = () => { film.currentTime = 0; film.play(); };
$('saut').onclick = async () => {
  await lancer(); film.currentTime = 2 + Math.random() * (film.duration - 14);
  mesure.textContent = 'Le film a bougé, le téléphone réécoute…'; if (lecteur.langue) lecteur.ecouter(); else lecteur.choisir('en');
};
$('autre').onclick = () => changer(courant === 'maree' ? 'phare' : 'maree', 3);
$('bruit').oninput = async (e) => { if (!ctx) await lancer(); gainBruit.gain.setTargetAtTime((e.target.value / 100) ** 1.5 * 2.2, ctx.currentTime, 0.05); };

/* ----- La constellation : les vraies empreintes du film ----- */
function constellation() {
  const c = $('ciel'), g = c.getContext('2d'), pics = decoderPics(paquet.videos.find((v) => v.id === courant).pics);
  const calme = matchMedia('(prefers-reduced-motion: reduce)').matches; let visible = false;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) dessiner(); }).observe(c);
  let vu = courant, P = pics;
  function dessiner() {
    const w = c.clientWidth, h = c.clientHeight, r = devicePixelRatio || 1;
    if (c.width !== Math.round(w * r)) { c.width = w * r; c.height = h * r; }
    if (vu !== courant) { vu = courant; P = decoderPics(paquet.videos.find((v) => v.id === courant).pics); }
    g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
    const fen = Math.max(5, w / 110), t0 = film.currentTime || 21, deb = t0 - fen * 0.72;
    const dedans = []; for (const [t, f] of P) { const s = t * TRAME_S; if (s < deb || s > deb + fen) continue; dedans.push([((s - deb) / fen) * w, h - 8 - ((f - 26) / 438) * (h - 16), s <= t0]); }
    g.lineWidth = 1; g.strokeStyle = 'rgba(255,216,77,.28)'; g.beginPath();
    dedans.forEach((p, i) => { if (!p[2]) return; for (let k = 1; k < 5; k++) { const q = dedans[i + k]; if (q?.[2] && q[0] - p[0] < 80 && Math.abs(q[1] - p[1]) < h * 0.3) { g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); } } }); g.stroke();
    for (const [x, y, passe] of dedans) { g.fillStyle = passe ? '#ffd84d' : 'rgba(203,191,224,.4)'; g.beginPath(); g.arc(x, y, passe ? 3 : 2, 0, 7); g.fill(); }
    if (visible && !calme) requestAnimationFrame(dessiner);
  }
  dessiner(); addEventListener('resize', dessiner);
}

paquet = await (await fetch('demo/lieu.json')).json();
lecteur = new Lecteur($('tel'), paquet, attente, { embarque: true, evenement: (n, d) => { dernier = d.secondes; } });
window.demo = { lecteur, film, ecart };
constellation();
