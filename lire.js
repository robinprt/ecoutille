import { Lecteur } from './moteur/lecteur.js';
import { Micro } from './moteur/sources.js';
import { textes } from './moteur/langues-ui.js';

const racine = document.getElementById('lecteur');
const base = new URL('.', import.meta.url);
const m = location.pathname.match(/\/l\/([a-z0-9-]+)\/?$/);
const demande = m?.[1] || new URLSearchParams(location.search).get('lieu');
// Trois hébergements possibles : serveur Écoutille, démonstration, ou dossier exporté.
const url = m ? new URL(`api/lieux/${m[1]}`, base) : demande === 'demo' ? new URL('demo/lieu.json', base) : new URL('lieu.json', base);

async function demarrer() {
  try {
    const rep = await fetch(url);
    if (!rep.ok) throw new Error(rep.status);
    lancer(await rep.json());
  } catch { const t = textes(navigator.language); message(t.erreur, t.reessayer); }
}
function lancer(paquet) {
  if (!paquet.videos?.length) throw new Error('vide');
  if (paquet.fin && new Date(paquet.fin + 'T23:59:59') < new Date()) return message(textes(navigator.language).expire);
  document.title = paquet.lieu.nom;
  // Des compteurs, jamais une personne : chaque étape compte au plus une fois par ouverture de page.
  const faites = new Set(), envoi = (d) => navigator.sendBeacon?.(new URL(`api/lieux/${m[1]}/vues`, base), JSON.stringify(d));
  const suivi = m && !document.querySelector('meta[name=statique]') ? (nom, { langue, secondes, image }) => {
    const etape = nom !== 'cale' ? nom : image ? 'image' : 'son', neuve = !faites.has(etape); faites.add(etape);
    if (langue || neuve) envoi({ langue, ...(neuve && { etape, secondes }) });
  } : undefined;
  suivi?.('ouvert', {});
  window.lecteur = new Lecteur(racine, paquet, new Micro(), { evenement: suivi });
}
/** Essai sans hébergement : le client ouvre sur son téléphone le fichier créé par l'atelier. Rien n'est envoyé. */
function ouvrirFichier(faute) {
  message('Ouvrez votre fichier d’essai');
  const p = Object.assign(document.createElement('p'), { className: 'l-aide', textContent: faute || 'Il se nomme « ecoutille-essai » et vient de l’atelier. Il reste dans ce téléphone.' }); if (faute) p.setAttribute('role', 'alert');
  const f = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
    try {
      const x = JSON.parse(await f.files[0].text()); if (x.format !== 'ecoutille/1' || !x.fin || !x.lieu?.nom) throw 0;
      for (const v of x.videos) if (v.repere && !/^data:image\//.test(v.repere.image)) v.repere = null;
      lancer(x);
    } catch { ouvrirFichier('Ce fichier ne vient pas de l’atelier, ou il est incomplet. Créez-en un nouveau.'); }
  } });
  racine.append(p, Object.assign(document.createElement('button'), { type: 'button', className: 'l-second', textContent: 'Choisir le fichier', onclick: () => f.click() }), f);
}
function message(texte, bouton) {
  racine.className = 'lecteur'; racine.dataset.vue = 'ecoute';
  const h = document.createElement('h1'); h.textContent = texte; racine.replaceChildren(h);
  if (bouton) { const b = Object.assign(document.createElement('button'), { type: 'button', className: 'l-second', textContent: bouton, onclick: () => location.reload() }); racine.append(b); }
}
if (!m && new URLSearchParams(location.search).has('essai')) ouvrirFichier(); else demarrer();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register(new URL('sw.js', base)).catch(() => {});
