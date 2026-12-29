import { CONFIG } from './config.js';
import { Lecteur } from './moteur/lecteur.js';
import { Haut_parleur } from './moteur/sources.js';
import { Reechantillonneur, FREQ } from './moteur/empreinte.js';
import { lireSousTitres, ecrireSrt, decoderTexte, ramenerAuDebut, minutes } from './moteur/sous-titres.js';
import { pisteSon } from './moteur/piste-son.js';
import { lireLicence } from './moteur/licence.js';
import { CLE_PUBLIQUE } from './cle-publique.js';
import { ouvrirCartel } from './cartel.js';
import { zip } from './moteur/zip.js';

const $ = (i) => document.getElementById(i);
const LANGUES = { fr: 'Français', en: 'English', de: 'Deutsch', es: 'Español', it: 'Italiano', nl: 'Nederlands', pt: 'Português', zh: '中文', ja: '日本語', ko: '한국어', ar: 'العربية', ru: 'Русский', uk: 'Українська', pl: 'Polski', cs: 'Čeština', ro: 'Română', el: 'Ελληνικά', tr: 'Türkçe', sv: 'Svenska', da: 'Dansk', no: 'Norsk', fi: 'Suomi', hu: 'Magyar', he: 'עברית', hi: 'हिन्दी', vi: 'Tiếng Việt', th: 'ไทย', ca: 'Català', eu: 'Euskara', br: 'Brezhoneg', co: 'Corsu', oc: 'Occitan', 'fr-SME': 'Français, sourds et malentendants', 'fr-FALC': 'Français facile à lire' };
const e = (nom, a = {}, ...f) => { const x = document.createElement(nom); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) x.addEventListener(k.slice(2), v); else if (k.startsWith('aria-')) x.setAttribute(k, v); else if (v === true) x.setAttribute(k, ''); else if (v !== false && v != null) x.setAttribute(k, v); } x.append(...f.flat().filter((y) => y != null && y !== false)); return x; };
const ident = () => crypto.getRandomValues(new Uint32Array(2)).reduce((a, n) => a + n.toString(36), '');
const telecharger = (blob, nom) => { const a = e('a', { href: URL.createObjectURL(blob), download: nom }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const accroche = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/* ---------- Projet et sauvegarde locale ---------- */
const neuf = () => ({ format: 'ecoutille/1', id: ident(), secret: ident() + ident(), nom: '', langues: {}, videos: [], licence: '', adresse: '' });
let projet = neuf(), actif = null, langue = null, lecteur = null, ctx = null, serveur = null;
const films = new Map();   // id → { url, son } : uniquement en mémoire
const base = new Promise((ok, non) => { const r = indexedDB.open('ecoutille', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => ok(r.result); r.onerror = () => non(r.error); });
let attente;
function sauver() {
  $('garde').textContent = 'Modifications en cours…'; clearTimeout(attente);
  attente = setTimeout(async () => {
    try { const t = (await base).transaction('p', 'readwrite'); t.objectStore('p').put(projet, 'courant'); t.oncomplete = () => ($('garde').textContent = 'Enregistré sur cet ordinateur'); }
    catch { $('garde').textContent = 'Sauvegarde locale impossible : enregistrez dans un fichier'; }
  }, 350);
}
const video = () => projet.videos.find((v) => v.id === actif);

/* ---------- Dialogue ---------- */
function dialogue(titre, contenu, actions = []) {
  const d = $('dialogue'); d.replaceChildren(e('h2', {}, titre), ...[contenu].flat(), e('div', { class: 'ligne' }, ...actions.map(([nom, f, clair]) => e('button', { type: 'button', class: 'bouton' + (clair ? ' clair' : ''), onclick: async () => { if ((await f?.()) !== false) d.close(); } }, nom)))); if (!d.open) d.showModal(); return d;
}
const erreur = (titre, texte) => dialogue(titre, e('p', {}, texte), [['Compris']]);

/* ---------- Import d'une vidéo ---------- */
async function decoder(fichier, freq = FREQ) {
  let piste = null, tampon; const lire = (o, f) => new OfflineAudioContext(1, 1, f).decodeAudioData(o);
  try { piste = await pisteSon(fichier); if (piste) tampon = await lire(piste.octets, freq); } catch { piste = null; }
  if (!tampon) {
    if (fichier.size > 1.5e9) throw new Error('Au-delà de 1,5 Go, seuls les fichiers MP4 et MOV courants sont lus. Exportez une version légère du film, ou sa seule bande-son en MP3 : la reconnaissance n’utilise que le son.');
    const octets = await fichier.arrayBuffer();
    try { tampon = await lire(octets.slice(0), freq); } catch (x) { if (freq !== FREQ) throw x; tampon = await lire(octets, 44100); }
  }
  const n = tampon.length, mono = new Float32Array(n), c = tampon.numberOfChannels;
  for (let k = 0; k < c; k++) { const d = tampon.getChannelData(k); for (let i = 0; i < n; i++) mono[i] += d[i] / c; }
  let son = tampon.sampleRate === freq ? mono : new Reechantillonneur(tampon.sampleRate).pousser(mono);
  if (piste) { // remet le son à sa place dans le film : amorce du codeur retirée, retard de piste rétabli
    const debut = Math.round((piste.retrait - piste.avance) * freq);
    if (debut > 0) son = son.slice(debut); else if (debut < 0) { const x = new Float32Array(son.length - debut); x.set(son, -debut); son = x; }
  }
  // La boucle dure ce que dure le film, même si le son s'arrête avant la dernière image.
  const film = piste?.duree || (await dureeImage(fichier)) || 0, duree = son.length / freq;
  return { son, duree: film > duree - 1 && film < duree + 3600 ? Math.max(film, 0.01) : duree };
}
const travail = (message, progres) => new Promise((ok, non) => {
  const w = new Worker(new URL('./moteur/travail.js', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => { if (data.progres != null) progres?.(data.progres); else { w.terminate(); data.erreur ? non(new Error(data.erreur)) : ok(data.fini); } };
  w.onerror = (x) => { w.terminate(); non(new Error(x.message || 'Calcul interrompu')); }; w.postMessage(message);
});
/** Durée d'un film que le navigateur sait afficher mais qui n'a pas de son. */
const dureeImage = (fichier) => new Promise((ok) => {
  const v = document.createElement('video'), url = URL.createObjectURL(fichier), fin = (d) => { URL.revokeObjectURL(url); ok(d); };
  v.muted = true; v.preload = 'auto'; v.onloadeddata = () => fin(v.videoWidth && Number.isFinite(v.duration) ? v.duration : 0); v.onerror = () => fin(0); setTimeout(() => fin(0), 8000); v.src = url;
});
async function vignette(url, t) {
  const v = e('video', { muted: true, playsinline: true, preload: 'auto', src: url }); v.muted = true;
  await new Promise((ok, non) => { v.onloadeddata = ok; v.onerror = non; setTimeout(non, 8000); });
  if (!v.videoWidth) throw new Error('sans image');
  v.currentTime = Math.min(t, v.duration - 0.1); await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 4000); });
  const c = e('canvas', { width: 320, height: Math.round((320 * v.videoHeight) / v.videoWidth) }); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}
async function importer(fichier, remplace) {
  const barre = e('i'), etat = e('p', { role: 'status' }, 'Lecture du son…');
  $('atelier').replaceChildren(e('div', { class: 'depot' }, e('h1', {}, fichier.name), etat, e('div', { class: 'barre', style: 'width:min(420px,80%)' }, barre)));
  const avance = (p) => (barre.style.transform = `scaleX(${p})`);
  try {
    const { son, duree } = await decoder(fichier).catch(async (x) => { if (/1,5 Go/.test(x.message)) throw x; const d = await dureeImage(fichier); if (d) return { son: null, duree: d }; throw new Error('Ce navigateur ne sait pas lire le son de ce fichier. Essayez un MP4, ou exportez la bande-son en MP3 ou WAV.'); });
    if (duree < 8) throw new Error('Cette vidéo dure moins de 8 secondes : c’est trop court pour que le téléphone s’y repère.');
    etat.textContent = 'Relevé de l’empreinte sonore…';
    const { pics, nombre } = son ? await travail({ type: 'empreinte', son }, avance) : { pics: '', nombre: 0 }; // film sans piste son : calage par l'image
    const url = URL.createObjectURL(fichier);
    if (remplace) {
      const v = projet.videos.find((x) => x.id === remplace);
      if (Math.abs(v.duree - duree) > 0.5) { films.set(v.id, { url, son, nom: fichier.name }); Object.assign(v, { duree, pics, diag: null }); setTimeout(() => erreur('La durée a changé', `Ce film dure ${minutes(duree)}. L’empreinte a été refaite ; vérifiez le calage de vos sous-titres.`), 50); }
      else films.set(v.id, { url, son, nom: fichier.name });
      actif = v.id; sauver(); return dessiner();
    }
    const v = { id: ident(), titre: fichier.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), duree: +duree.toFixed(3), pics, langues: {}, repere: null, diag: null, muette: nombre < duree * 1.5 };
    films.set(v.id, { url, son, nom: fichier.name }); projet.videos.push(v); actif = v.id;
    try { const t = +(duree * 0.4).toFixed(2); v.repere = { t, image: await vignette(url, t) }; } catch { /* fichier audio seul */ }
    sauver(); dessiner(); if (!v.muette) diagnostiquer(v); suivreSrt(v);
  } catch (x) { dessiner(); erreur('Import impossible', x.message); }
}
let srtEnAttente = [];
function suivreSrt(v) { const f = srtEnAttente; srtEnAttente = []; for (const x of f) importerSrt(x, null, v); }
const fichiers = (liste) => {
  const tous = [...liste], srt = tous.filter((f) => /\.(srt|vtt)$/i.test(f.name)), proj = tous.find((f) => /\.ecoutille$/i.test(f.name)), vids = tous.filter((f) => !srt.includes(f) && f !== proj);
  if (proj) return ouvrirProjet(proj);
  if (vids.length) { srtEnAttente = srt; (async () => { for (const f of vids) await importer(f); })(); } else if (srt.length && video()) srt.forEach((f) => importerSrt(f)); else if (srt.length) erreur('Il manque le film', 'Déposez d’abord la vidéo, puis ses sous-titres.');
};

/* ---------- Diagnostic d'écoute ---------- */
async function diagnostiquer(v) {
  const son = films.get(v.id)?.son; if (!son) return;
  const zone = () => document.querySelector(`[data-diag="${v.id}"]`);
  zone()?.replaceChildren(e('p', { role: 'status' }, 'Nous faisons écouter votre film dans une salle bruyante simulée…'), e('div', { class: 'barre' }, e('i')));
  try { v.diag = await travail({ type: 'diagnostic', son, pics: v.pics, duree: v.duree, autres: projet.videos.filter((x) => x !== v).map(({ id, pics, duree }) => ({ id, pics, duree })) }, (p) => { const b = zone()?.querySelector('.barre i'); if (b) b.style.transform = `scaleX(${p})`; }); sauver(); }
  catch { v.diag = null; }
  zone()?.replaceWith(vueDiagnostic(v));
}
/** Après un retrait : les films que le doublon empêchait d'évaluer sont réécoutés. */
const reevaluer = (id) => { for (const x of projet.videos) if (x.diag?.jumeau === id) { x.diag = null; diagnostiquer(x); } };
function vueDiagnostic(v) {
  const d = v.diag, boite = (...x) => e('div', { class: 'diag', 'data-diag': v.id }, ...x);
  if (v.muette) return boite(e('strong', {}, 'Cette vidéo est presque muette.'), e('p', {}, 'Le téléphone ne pourra pas la reconnaître au son. Vos visiteurs se caleront en touchant l’image repère ci-dessous : choisissez un moment bien visible.'));
  const double = projet.videos.find((x) => x !== v && (d?.jumeau === x.id || x.diag?.jumeau === v.id));
  if (double) return boite(e('strong', {}, 'Même bande-son qu’un autre film.'), e('p', {}, `« ${v.titre} » et « ${double.titre} » s’entendent pareil : les téléphones ne sauront pas lequel choisir et ne se caleront pas. Gardez une seule des deux vidéos et mettez-y toutes les langues, y compris « ${LANGUES['fr-SME']} ».`));
  if (!d) return boite(e('p', {}, films.has(v.id) ? 'Diagnostic non réalisé.' : 'Rouvrez le film pour lancer le diagnostic d’écoute.'), films.has(v.id) ? e('button', { type: 'button', class: 'lien', onclick: () => diagnostiquer(v) }, 'Lancer le diagnostic') : null);
  const part = d.reussis / d.total, faibles = d.points.filter((p) => p.s === null);
  const verdict = part >= 0.9 ? 'Très bonne écoute.' : part >= 0.65 ? 'Bonne écoute, avec des passages lents.' : part >= 0.3 ? 'Écoute difficile.' : 'Le son de cette vidéo ne suffit pas.';
  return boite(e('strong', {}, verdict),
    e('p', {}, `Dans une salle bruyante simulée, le téléphone s’est calé depuis ${d.reussis} moments sur ${d.total}` + (d.mediane ? `, en ${d.mediane.toFixed(1).replace('.', ',')} s en général.` : '.')),
    e('div', { class: 'bandeau', role: 'img', 'aria-label': `Résultat le long du film : ${faibles.length} passages non reconnus sur ${d.total}` }, d.points.map((p) => e('i', { class: p.s === null ? 'non' : p.s > 6 ? 'lent' : '', title: `${minutes(p.t)} : ${p.s === null ? 'pas reconnu en 12 s' : p.s.toFixed(1).replace('.', ',') + ' s'}` }))),
    e('div', { class: 'legende' }, e('span', {}, e('i'), 'moins de 6 s'), e('span', {}, e('i', { class: 'lent' }), '6 à 12 s'), e('span', {}, e('i', { class: 'non' }), 'pas reconnu en 12 s')),
    part < 0.9 && faibles.length ? e('p', { style: 'margin-top:10px' }, `Un visiteur qui arrive vers ${faibles.slice(0, 4).map((p) => minutes(p.t)).join(', ')}${faibles.length > 4 ? `, ou à ${faibles.length - 4} autre${faibles.length > 5 ? 's' : ''} moment${faibles.length > 5 ? 's' : ''},` : ''} attendra le passage suivant ou utilisera l’image repère.` ) : null);
}

/* ---------- Sous-titres ---------- */
function deviner(texte) {
  if (/[\u0600-\u06ff]/.test(texte)) return 'ar'; if (/[\u3040-\u30ff]/.test(texte)) return 'ja'; if (/[\uac00-\ud7af]/.test(texte)) return 'ko'; if (/[\u4e00-\u9fff]/.test(texte)) return 'zh'; if (/[іїєґ]/i.test(texte)) return 'uk'; if (/[\u0400-\u04ff]/.test(texte)) return 'ru';
  const m = { fr: 'le la les des une est dans que pour avec', en: 'the and of is to in that with for was', de: 'der die das und ist nicht mit ein den von', es: 'el los las una es en que con por del', it: 'il che di è una per con del sono della', nl: 'het een van en is dat niet met op voor', pt: 'os uma é não que com para do da em' };
  const mots = texte.toLowerCase().match(/\p{L}+/gu) || []; let best = 'fr', n = 0;
  for (const [l, s] of Object.entries(m)) { const t = new Set(s.split(' ')), k = mots.filter((x) => t.has(x)).length; if (k > n) { n = k; best = l; } } return best;
}
async function importerSrt(f, l, v = video()) {
  try {
    const { h, rep: reps } = ramenerAuDebut(lireSousTitres(decoderTexte(await f.arrayBuffer())), v.duree);
    const nom = f.name.match(/[._-]([a-z]{2})(?:[._-]sme)?\.(srt|vtt)$/i)?.[1]?.toLowerCase();
    l ||= LANGUES[nom] ? nom : deviner(reps.map((r) => r[2]).join(' '));
    projet.langues[l] ||= LANGUES[l]; v.langues[l] = reps; langue = l; sauver(); dessiner();
    const der = reps.at(-1)[1]; if (der > v.duree + 2) erreur('Sous-titres plus longs que le film', `Le dernier sous-titre se termine à ${minutes(der)}, le film dure ${minutes(v.duree)}. Vérifiez que le fichier correspond bien à cette version.`);
    else if (h) erreur('Horaires ramenés au début du film', `Le fichier commençait à ${h / 3600} h, comme une copie de diffusion. Les lignes ont été recalées sur le début du film : vérifiez la première.`);
  } catch (x) { erreur('Sous-titres illisibles', x.message); }
}
function choisirLangue(suite, exclues = []) {
  dialogue('Quelle langue ajouter ?', e('div', { class: 'grille-langues' }, Object.entries(LANGUES).filter(([l]) => !exclues.includes(l)).map(([l, n]) => e('button', { type: 'button', lang: l.slice(0, 2), onclick: () => { $('dialogue').close(); suite(l); } }, n))), [['Annuler', null, true]]);
}
function ajouterLangue() {
  const v = video(), ref = Object.keys(v.langues)[0];
  choisirLangue((l) => { projet.langues[l] ||= LANGUES[l]; v.langues[l] = ref ? v.langues[ref].map(([a, b]) => [a, b, '']) : []; langue = l; sauver(); dessiner(); if (ref) proposerTraduction(v, ref, l); }, Object.keys(v.langues));
}
/** Traduction sur l'ordinateur, quand le navigateur en est capable (Chrome). */
async function proposerTraduction(v, de, vers) {
  if (!('Translator' in self)) return;
  const paire = { sourceLanguage: de.slice(0, 2), targetLanguage: vers.slice(0, 2) }; if (paire.sourceLanguage === paire.targetLanguage) return;
  const dispo = await Translator.availability(paire).catch(() => 'unavailable'); if (dispo === 'unavailable') return;
  dialogue('Préparer une première traduction ?', e('p', {}, `Votre navigateur peut traduire de ${LANGUES[de]} vers ${LANGUES[vers]} sans rien envoyer en ligne. C’est un brouillon : faites-le relire par une personne qui parle la langue.`), [['Traduire', async () => {
    const etat = e('p', { role: 'status' }, 'Préparation…'); dialogue('Traduction en cours', etat);
    try { const t = await Translator.create(paire), src = v.langues[de]; for (let i = 0; i < src.length; i++) { etat.textContent = `${i + 1} sur ${src.length}`; v.langues[vers][i][2] = await t.translate(src[i][2]); } (v.titres ||= {})[vers] ||= await t.translate(v.titre).catch(() => ''); t.destroy?.(); sauver(); dessiner(); }
    catch { erreur('Traduction interrompue', 'Le navigateur n’a pas pu terminer. Vous pouvez saisir le texte ou importer un fichier SRT.'); return false; }
  }], ['Saisir moi-même', null, true]]);
}
/** Un brouillon dans plusieurs langues d'un coup, titre compris. Chrome n'autorise qu'un téléchargement par clic : cocher une langue la prépare. */
async function traduirePlusieurs(v) {
  const de = Object.keys(v.langues)[0], src = v.langues[de], nom = (l) => LANGUES[l] || l, paire = (l) => ({ sourceLanguage: de.slice(0, 2), targetLanguage: l.slice(0, 2) });
  const possibles = (await Promise.all(Object.keys(LANGUES).filter((l) => !v.langues[l] && l.length === 2 && l !== de.slice(0, 2)).map(async (l) => [l, await Translator.availability(paire(l)).catch(() => 'unavailable')]))).filter(([, d]) => d !== 'unavailable');
  if (!possibles.length) return erreur('Rien à traduire', 'Toutes les langues que ce navigateur sait traduire sont déjà dans ce film.');
  const prets = new Map(), etat = e('p', { role: 'status' }), barre = e('i'); let stop = false, reste = [];
  const preparer = (l, suivi) => { if (!prets.has(l)) prets.set(l, Translator.create({ ...paire(l), monitor: (m) => m.addEventListener('downloadprogress', (x) => { if (x.loaded < 1) suivi.textContent = `${Math.round(x.loaded * 100)} %`; }) }).then((t) => { suivi.textContent = 'prête'; return t; }, (x) => { suivi.textContent = 'indisponible'; suivi.title = x.message; prets.delete(l); return null; })); };
  const cases = possibles.map(([l, dispo]) => { const suivi = e('small'), c = e('input', { type: 'checkbox', value: l, onchange: () => c.checked && preparer(l, suivi) }); if (dispo === 'available') { suivi.textContent = 'prête'; if (projet.langues[l]) { c.checked = true; preparer(l, suivi); } } return { l, c, vue: e('label', { lang: l }, c, nom(l), suivi) }; });
  dialogue('Traduire en plusieurs langues', [e('p', {}, `À partir du texte en ${nom(de).toLowerCase()}, sur votre ordinateur, sans rien envoyer en ligne. Cocher une langue la télécharge la première fois. Ce sont des brouillons : faites-les relire avant d’ouvrir au public.`), e('div', { class: 'grille-langues cases' }, cases.map((x) => x.vue))], [['Traduire', () => {
    const ls = cases.filter((x) => x.c.checked).map((x) => x.l); if (!ls.length) return false;
    setTimeout(async () => {
      dialogue('Traduction en cours', [etat, e('div', { class: 'barre' }, barre)], [['Arrêter', () => { stop = true; }, true]]);
      for (const [k, l] of ls.entries()) {
        etat.textContent = `${nom(l)} : fin du téléchargement…`; barre.style.transform = `scaleX(${k / ls.length})`;
        const attendue = (p) => Promise.race([p ?? null, new Promise((ok) => { const i = setInterval(() => { if (stop) { clearInterval(i); ok(null); } }, 200); })]);
        // Chrome relance parfois son traducteur quand une autre langue finit de s'installer : on reprend, la langue est alors déjà là.
        for (let essai = 0; essai < 4 && !stop && !v.langues[l]; essai++) {
          if (essai) await new Promise((ok) => setTimeout(ok, 700));
          try {
            const t = await attendue(essai ? Translator.create(paire(l)) : prets.get(l)); if (!t) continue;
            const lignes = []; for (let i = 0; i < src.length && !stop; i++) { etat.textContent = `${nom(l)}, ligne ${i + 1} sur ${src.length}`; barre.style.transform = `scaleX(${(k + i / src.length) / ls.length})`; lignes.push([src[i][0], src[i][1], src[i][2].trim() ? await t.translate(src[i][2]) : '']); }
            if (stop) break; const titre = await t.translate(v.titre).catch(() => ''); v.langues[l] = lignes; projet.langues[l] ||= nom(l); (v.titres ||= {})[l] = titre; sauver();
          } catch { /* nouvel essai */ }
        }
        if (stop) break; if (!v.langues[l]) reste.push(nom(l));
      }
      for (const p of prets.values()) p.then((t) => t?.destroy?.()); $('dialogue').close(); dessiner(); if (!stop && reste.length) erreur('Certaines langues manquent', `Le navigateur n’a pas pu préparer : ${reste.join(', ')}. Vérifiez votre connexion, puis réessayez.`);
    });
  }], ['Annuler', () => { for (const p of prets.values()) p.then((t) => t?.destroy?.()); }, true]]);
}
const lireTemps = (s) => { const m = s.trim().replace(',', '.').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? +(m[1] || 0) * 60 + +m[2] : NaN; };
const ecrireTemps = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
function vueSousTitres(v) {
  const ls = Object.keys(v.langues); if (!ls.includes(langue)) langue = ls[0] || null;
  const actions = e('div', { class: 'ligne', style: 'margin:12px 0' });
  const s = e('section', {}, e('h2', {}, 'Les sous-titres'));
  if (!ls.length) { s.append(e('div', { class: 'vide-reps' }, e('p', {}, 'Commencez par la langue du film. Vous ajouterez les traductions ensuite.'), e('div', { class: 'ligne' }, e('button', { type: 'button', class: 'bouton', onclick: () => $('f-srt').click() }, 'Importer un fichier SRT ou VTT'), v.muette ? null : e('button', { type: 'button', class: 'bouton clair', id: 'transcrire', onclick: () => transcrire(v) }, 'Transcrire automatiquement'), e('button', { type: 'button', class: 'lien', onclick: ajouterLangue }, 'Saisir à la main')))); return s; }
  const ref = ls[0], reps = v.langues[langue], refs = v.langues[ref];
  s.append(e('div', { class: 'onglets' }, e('div', { class: 'liste', role: 'tablist', 'aria-label': 'Langues' }, ls.map((l) => e('button', { type: 'button', role: 'tab', 'aria-selected': l === langue, onclick: () => { langue = l; dessiner(); } }, projet.langues[l] || LANGUES[l]))), e('button', { type: 'button', class: 'plus-langue', onclick: ajouterLangue }, '+ Ajouter une langue')));
  const restant = e('span', { class: 'faute' }), compter = () => { const n = reps.filter((r) => !r[2].trim()).length; restant.textContent = n ? `${n} ligne${n > 1 ? 's' : ''} à remplir` : ''; }; compter();
  if (!reps.length) s.append(e('p', { class: 'invite' }, 'Lancez le film, mettez-le en pause au début d’une phrase, puis ajoutez une ligne.'));
  actions.append(e('button', { type: 'button', class: 'bouton clair', onclick: () => { const t = +(document.querySelector('.film video')?.currentTime || reps.at(-1)?.[1] || 0).toFixed(2); const avant = reps.filter((r) => r[0] < t - 0.3).at(-1), apres = reps.find((r) => r[0] > t + 0.3); if (avant && avant[1] > t) avant[1] = t; reps.push([t, +Math.min(t + 3, apres ? apres[0] : Infinity, v.duree).toFixed(2), '']); reps.sort((a, b) => a[0] - b[0]); sauver(); dessiner(); } }, 'Ajouter une ligne ici'),
    e('button', { type: 'button', class: 'lien', onclick: () => { srtPour = langue; $('f-srt').click(); } }, 'Remplacer par un fichier'), e('button', { type: 'button', class: 'lien', onclick: () => telecharger(new Blob([ecrireSrt(reps)], { type: 'text/plain' }), `${accroche(v.titre)}.${langue}.srt`) }, 'Exporter en SRT'),
    e('button', { type: 'button', class: 'lien', onclick: () => dialogue('Retirer cette langue ?', e('p', {}, `Les ${reps.length} lignes en ${LANGUES[langue]} seront effacées de cette vidéo.`), [['Retirer la langue', () => { delete v.langues[langue]; delete v.titres?.[langue]; if (!projet.videos.some((x) => x.langues[langue])) delete projet.langues[langue]; langue = null; sauver(); dessiner(); }], ['Garder', null, true]]) }, 'Retirer la langue'),
    langue === ref && reps.some((r) => r[2].trim()) && 'Translator' in self ? e('button', { type: 'button', class: 'lien', id: 'plusieurs', onclick: () => traduirePlusieurs(v) }, 'Traduire en plusieurs langues') : '',
    restant);
  s.append(actions);
  if (langue !== ref) s.append(e('label', { class: 'champ', style: 'margin:0 0 12px' }, e('span', {}, `Titre du film (${LANGUES[langue] || langue})`), e('input', { id: 'titre-langue', lang: langue.slice(0, 2), maxlength: 90, value: v.titres?.[langue] || '', placeholder: v.titre, oninput: (x) => { (v.titres ||= {})[langue] = x.target.value; sauver(); } })));
  if (retiree?.reps === reps) s.append(e('p', { class: 'invite', role: 'status' }, 'Ligne retirée. ', e('button', { type: 'button', class: 'lien', id: 'retablir', onclick: () => { reps.push(retiree.r); reps.sort((a, b) => a[0] - b[0]); retiree = null; sauver(); dessiner(); } }, 'Rétablir')));
  // La phrase d'origine qui partage le plus de temps avec la ligne, même si l'une des deux listes a été remaniée.
  const enFace = (r) => { let mieux = 0, t = ''; for (const [a, b, x] of refs) { const c = Math.min(b, r[1]) - Math.max(a, r[0]); if (c > mieux) { mieux = c; t = x; } } return t; };
  const liste = e('div', { class: 'reps' });
  reps.forEach((r, i) => {
    const alerte = e('p', { class: 'alerte' }), verifier = () => { const d = r[1] - r[0], n = [...r[2]].length, cjk = /[\u3040-\u9fff\uac00-\ud7af]/.test(r[2]); alerte.textContent = d <= 0 ? 'La fin doit venir après le début.' : reps[i + 1] && r[1] > reps[i + 1][0] + 0.05 ? 'Chevauche la ligne suivante.' : n / d > (cjk ? 9 : 21) ? 'Difficile à lire en si peu de temps : raccourcissez le texte.' : ''; alerte.hidden = !alerte.textContent; };
    const temps = (k, nom) => e('input', { value: ecrireTemps(r[k]), 'aria-label': `${nom}, ligne ${i + 1}`, inputmode: 'decimal', onchange: (x) => { const t = lireTemps(x.target.value); if (Number.isFinite(t)) { r[k] = t; x.target.removeAttribute('aria-invalid'); sauver(); verifier(); majLecteur(); } else x.target.setAttribute('aria-invalid', 'true'); } });
    const l = e('div', { class: 'rep', 'data-i': i }, temps(0, 'Début'), temps(1, 'Fin'), e('textarea', { rows: 1, lang: langue.slice(0, 2), dir: 'auto', 'aria-label': `Texte, ligne ${i + 1}`, onfocus: () => { const f = document.querySelector('.film video'); if (f?.paused) f.currentTime = r[0] + 0.05; }, oninput: (x) => { r[2] = x.target.value; sauver(); verifier(); compter(); clearTimeout(repos); repos = setTimeout(majLecteur, 600); } }, r[2]), e('button', { type: 'button', class: 'suppr', 'aria-label': `Supprimer la ligne ${i + 1}`, onclick: () => { reps.splice(i, 1); retiree = { reps, r }; sauver(); dessiner(); } }, '×'), langue !== ref && enFace(r) ? e('p', { class: 'ref', lang: ref.slice(0, 2) }, enFace(r)) : null, alerte);
    verifier(); liste.append(l);
  });
  s.append(liste); return s;
}
let srtPour = null, repos, retiree = null;
async function transcrire(v) {
  const film = films.get(v.id); if (!film) return erreur('Film absent', 'Rouvrez le film pour le transcrire.');
  const { lancerTranscription, modelesPossibles } = await import('./moteur/transcription.js'), choix = await modelesPossibles();
  choisirLangue((l) => dialogue('Quelle transcription ?', e('p', {}, 'Elle se fait sur cet ordinateur, le son du film n’en sort pas. Seul le modèle est téléchargé, une fois. Plus il est lourd, moins vous aurez à corriger.'), choix.map(([m, x], i) => [`${x.nom}, ${x.poids} Mo`, () => { setTimeout(() => go(l, m)); }, i > 0])));
  const go = async (l, m) => {
    const etat = e('p', { role: 'status' }, 'Préparation…'), b = e('i'); let stop = false, job;
    dialogue('Transcription sur votre ordinateur', [etat, e('div', { class: 'barre', style: 'margin-top:14px' }, b)], [['Arrêter', () => { stop = true; job?.arreter(); }, true]]);
    const { son } = await decoder(await (await fetch(film.url)).blob(), 16000); if (stop) return;
    job = lancerTranscription(son, l.slice(0, 2), m, (t, p) => { etat.textContent = t; b.style.transform = `scaleX(${p})`; });
    job.resultat.then((reps) => { if (stop) return; projet.langues[l] ||= LANGUES[l]; v.langues[l] = reps; langue = l; sauver(); dessiner(); dialogue('Transcription prête', e('p', {}, `${reps.length} lignes. Relisez-les : les noms propres, les dates et les chiffres sont souvent à corriger.`), [['Relire']]); }).catch((x) => { if (!stop) erreur('Transcription impossible', x.message); });
  };
}

/* ---------- Téléphone simulé ---------- */
function paquetCourant(final) {
  const vids = projet.videos.filter((v) => Object.values(v.langues).some((r) => r.some((x) => x[2].trim())));
  const propre = vids.map(({ id, titre, titres, duree, pics, repere, apres, langues }) => ({ id, titre, titres: Object.fromEntries(Object.entries(titres || {}).filter(([l, t]) => langues[l] && t.trim())), duree, pics, repere, apres: apres && (!apres.film || vids.some((x) => x.id === apres.film)) ? apres : null, langues: Object.fromEntries(Object.entries(langues).map(([l, r]) => [l, r.filter((x) => x[2].trim())]).filter(([, r]) => r.length)) }));
  const ls = Object.fromEntries(Object.entries(projet.langues).filter(([l]) => propre.some((v) => v.langues[l])));
  return { format: 'ecoutille/1', lieu: { nom: projet.nom || 'Votre lieu' }, langues: ls, videos: propre, ...(final || {}) };
}
/** Master ProRes, DNxHD… : le navigateur lit le son mais pas l'image. */
function sansImage({ target: v }) {
  if (v.videoWidth || !v.isConnected || /\.(mp3|wav|m4a|aac|flac|ogg|aiff?)$/i.test(films.get(video()?.id)?.nom || '')) return;
  v.after(e('p', { class: 'note' }, 'Le son est lu, l’image ne peut pas s’afficher dans ce navigateur (ProRes, par exemple). Les téléphones se caleront normalement. Pour choisir l’image repère, ajoutez plutôt une copie en MP4 H.264.'));
}
/** Ce qui suit le film à l'écran : le téléphone enchaîne alors sans se recaler. */
function vueApres(v) {
  const pause = e('input', { type: 'number', min: 0, max: 3600, step: 0.1, value: v.apres?.pause ?? 0, id: 'pause', style: 'width:96px', oninput: () => { if (v.apres) { v.apres.pause = Math.min(3600, Math.max(0, +pause.value || 0)); sauver(); majLecteur(); } } });
  const bloc = e('label', { class: 'ligne', hidden: !v.apres }, 'Noir entre les deux, en secondes', pause);
  const choix = e('select', { id: 'apres', 'aria-label': 'Ce qui suit le film', style: 'max-width:430px', onchange: () => { v.apres = choix.value === '?' ? null : { pause: +pause.value || 0, film: choix.value === v.id ? null : choix.value }; bloc.hidden = !v.apres; sauver(); majLecteur(); } },
    e('option', { value: '?' }, 'Je ne sais pas, ou cela change'), e('option', { value: v.id }, 'Il recommence'), projet.videos.filter((x) => x !== v).map((x) => e('option', { value: x.id }, `« ${x.titre} » passe ensuite`)));
  choix.value = !v.apres ? '?' : projet.videos.some((x) => x.id === v.apres.film) ? v.apres.film : v.id;
  return e('div', { class: 'diag' }, e('strong', {}, 'Après ce film'), e('p', {}, 'Dites ce qui passe ensuite sur le même écran : les sous-titres continuent sans que le visiteur se recale.'), e('div', { class: 'ligne', style: 'margin-top:10px' }, choix, bloc));
}
function majLecteur() {
  const hote = $('tel'); if (!hote) return; const p = paquetCourant(), f = document.querySelector('.film video');
  if (lecteur && f && hote.isConnected && lecteur.racine === hote && lecteur.majTextes(p)) return;
  lecteur?.detruire(); lecteur = null;
  if (!p.videos.length || !f) { hote.className = ''; hote.replaceChildren(e('div', { class: 'salle-vide' }, e('p', {}, !f ? 'Rouvrez le film pour essayer le téléphone.' : 'Le téléphone s’animera dès la première ligne de sous-titre.'))); return; }
  hote.replaceChildren();
  const source = { vivant: false, freq: 48000, async ouvrir() { ctx ||= new AudioContext(); if (!f._n) { f._n = ctx.createMediaElementSource(f); f._n.connect(ctx.destination); } await ctx.resume(); await f.play(); Object.setPrototypeOf(this, Haut_parleur.prototype); this.ctx = ctx; this.noeud = f._n; this.freq = ctx.sampleRate; Object.defineProperty(this, 'vivant', { value: true }); }, pause() {}, fermer() {} };
  lecteur = new Lecteur(hote, p, source, { embarque: true }); window.atelier.lecteur = lecteur;
}

/* ---------- Mise en salle ---------- */
// Quitter un champ ne redessine jamais la page : le clic suivant (« Exporter ») serait perdu.
const adresseProposee = () => (serveur ? accroche(projet.nom) : CONFIG.contact && projet.nom ? new URL(`l/${accroche(projet.nom)}/`, location.href).href : '');
function vueMise() {
  const p = paquetCourant(), n = p.videos.length, zone = e('div');
  const s = e('section', { class: 'mise' }, e('h2', {}, 'La mise en salle'));
  if (!n) { s.append(e('p', {}, 'Il manque des sous-titres : ajoutez-en à au moins une vidéo pour préparer le code à imprimer.')); return s; }
  const lic = e('input', { id: 'licence', value: projet.licence, oninput: (x) => { projet.licence = x.target.value.trim(); sauver(); }, placeholder: 'ECO-…', autocomplete: 'off', spellcheck: 'false' }), faute = e('p', { class: 'faute', role: 'alert' });
  const adr = e('input', { id: 'adresse', value: projet.adresse || adresseProposee(), oninput: (x) => { projet.adresse = x.target.value.trim(); sauver(); }, placeholder: serveur ? 'musee-de-la-mer' : 'https://www.votre-site.fr/sous-titres/' });
  const nbl = Object.keys(p.langues).length;
  s.append(e('p', {}, `${n} vidéo${n > 1 ? 's' : ''}, ${nbl} langue${nbl > 1 ? 's' : ''}. Un seul code servira pour tous vos écrans.`),
    e('label', { class: 'champ' }, e('span', {}, 'Code de licence'), lic, e('small', {}, 'Sans licence, vous publiez un essai : une vidéo, 14 jours, pour vérifier dans votre salle. ', e('a', { href: 'commander.html' }, 'Commander une licence'))),
    e('label', { class: 'champ' }, e('span', {}, serveur ? 'Adresse courte' : 'Adresse où vous déposerez le dossier'), adr, e('small', {}, serveur ? `Vos visiteurs ouvriront ${new URL('l/', location.href).href}…` : CONFIG.contact ? `Gardez cette adresse et envoyez le dossier à ${CONFIG.contact} : nous le mettons en ligne. Ou indiquez une adresse de votre propre site, où votre webmestre le déposera.` : 'Le dossier exporté contient tout : votre webmestre le dépose tel quel sur votre site, en https.')),
    faute, e('div', { class: 'ligne', style: 'margin-top:18px' }, e('button', { type: 'button', class: 'bouton', id: 'publier', onclick: async (x) => { faute.textContent = ''; x.target.disabled = true; try { await publier(lic.value, adr.value.trim(), zone); } catch (y) { faute.textContent = y.message; } x.target.disabled = false; } }, serveur ? 'Publier' : 'Exporter le dossier'), e('button', { type: 'button', class: 'bouton clair', id: 'essai-tel', onclick: essaiTelephone }, 'Essayer avec mon téléphone')), zone);
  if (projet.publie) resultat(zone, projet.publie);
  return s;
}
/** L'essai gratuit : un film, celui affiché, pendant quatorze jours. */
function paquetEssai() {
  const p = paquetCourant({ fin: new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10), essai: true }), v = p.videos.find((x) => x.id === actif) || p.videos[0];
  p.videos = [v]; if (v.apres?.film) v.apres = null; p.langues = Object.fromEntries(Object.entries(p.langues).filter(([l]) => v.langues[l])); return p;
}
async function essaiTelephone() {
  const p = paquetEssai(), { codeQR } = await import('./moteur/qr.js'), qr = e('div', { class: 'code-essai' }), nom = `ecoutille-essai-${accroche(projet.nom) || 'film'}.json`;
  qr.innerHTML = codeQR(new URL('lire.html?essai', location.href).href, { couleur: '#2b1846' });
  dialogue('Essayer avec votre téléphone', [e('p', {}, `Un film, « ${p.videos[0].titre} », pendant 14 jours. Aucun site à préparer, rien n’est mis en ligne.`),
    e('ol', {}, e('li', {}, 'Enregistrez le fichier, puis envoyez-le à votre téléphone : AirDrop, câble, ou courriel à vous-même.'), e('li', {}, 'Scannez ce code avec le téléphone.'), e('li', {}, 'Choisissez le fichier, puis votre langue. Lancez le film dans la salle.')), qr],
    [['Enregistrer le fichier', () => { telecharger(new Blob([JSON.stringify(p)], { type: 'application/json' }), nom); return false; }], ['Fermer', null, true]]);
}
async function publier(code, adresse, zone) {
  projet.licence = code.trim(); projet.adresse = adresse; let p, lic = null;
  if (projet.licence) { lic = await lireLicence(projet.licence, CLE_PUBLIQUE); p = paquetCourant({ fin: lic.fin }); if (p.videos.length > lic.videos) throw new Error(`Votre licence couvre ${lic.videos} vidéos, ce lieu en compte ${p.videos.length}. Retirez-en, ou passez à l’offre Lieu.`); }
  else p = paquetEssai();
  if (!projet.nom) throw new Error('Donnez un nom à votre lieu, en haut de la page : vos visiteurs le verront.');
  if (serveur) {
    if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(adresse)) throw new Error('L’adresse courte accepte 3 à 40 lettres sans accent, chiffres et tirets.');
    const r = await fetch('api/publier', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ adresse, secret: projet.secret, licence: projet.licence, paquet: p }) }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erreur || 'La publication a échoué. Réessayez dans un instant.');
    projet.publie = { url: new URL('l/' + adresse, location.href).href, fin: p.fin, essai: !!p.essai, serveur: true };
  } else {
    let u; try { u = new URL(adresse); } catch { /* traité ci-dessous */ }
    if (u?.protocol !== 'https:') throw new Error('Indiquez l’adresse complète en https : sans elle, le code à imprimer ne mènerait nulle part et le micro serait bloqué.');
    if (!u.pathname.endsWith('/')) u.pathname += '/';
    telecharger(await dossier(p), `ecoutille-${accroche(projet.nom)}.zip`);
    projet.publie = { url: u.href, fin: p.fin, essai: !!p.essai };
  }
  sauver(); resultat(zone, projet.publie);
}
const FICHIERS = ['lire.js', 'sw.js', 'lecteur.css', 'lire.css', 'icone.svg', 'polices/polices.css', 'polices/LICENCE-OFL.txt', 'polices/atkinson-hyperlegible-next-latin-wght-normal.woff2', 'polices/atkinson-hyperlegible-next-latin-ext-wght-normal.woff2', ...['empreinte', 'reconnaissance', 'lecteur', 'sources', 'capteur', 'langues-ui'].map((n) => `moteur/${n}.js`)];
const NOTICE = (p) => `${p.lieu.nom} : sous-titres Écoutille
${p.essai ? 'Essai' : 'Licence'} jusqu’au ${new Date(p.fin).toLocaleDateString('fr-FR', { dateStyle: 'long' })}

À déposer
Tout le contenu de ce dossier, à l’adresse prévue, en https. Ce sont des fichiers simples : ni base de données, ni PHP.
Ouvrez ensuite l’adresse sur un téléphone et choisissez une langue : le téléphone doit demander le micro.

Si le téléphone ne demande pas le micro
Votre site envoie peut-être un en-tête qui l’interdit. Pour cette adresse seulement :
  Permissions-Policy: microphone=(self)

Si les images de calage n’apparaissent pas, ou si la page reste vide
Votre politique de sécurité (Content-Security-Policy) doit accepter, pour cette adresse :
  default-src 'self'; img-src 'self' data:; script-src 'self' blob:
Aucune ressource extérieure n’est appelée.

N’ouvrez pas cette page dans un cadre (iframe) : le micro y est souvent bloqué.

Pour modifier un texte
Exportez à nouveau depuis l’atelier et remplacez lieu.json.
`.replace(/\n/g, '\r\n');
async function dossier(p) {
  const f = {}; for (const n of ['lire.html', ...FICHIERS]) { const r = await fetch(n); if (!r.ok) throw new Error(`Fichier introuvable : ${n}`); f[n === 'lire.html' ? 'index.html' : n] = await r.arrayBuffer(); }
  f['lieu.json'] = JSON.stringify(p); f['LISEZ-MOI.txt'] = NOTICE(p); return zip(f);
}
function resultat(zone, r) {
  zone.replaceChildren(e('div', { class: 'resultat' }, e('strong', {}, r.serveur ? 'C’est en ligne.' : 'Le dossier est exporté.'), e('p', {}, 'Adresse pour vos visiteurs : ', e('a', { href: r.url, target: '_blank', rel: 'noopener' }, r.url)), e('p', {}, `${r.essai ? 'Essai valable' : 'Valable'} jusqu’au ${new Date(r.fin).toLocaleDateString('fr-FR', { dateStyle: 'long' })}.`), e('div', { class: 'ligne' }, e('button', { type: 'button', class: 'bouton', onclick: () => ouvrirCartel({ url: r.url, nom: projet.nom, langues: paquetCourant().langues }) }, 'Imprimer le cartel'), r.serveur && !r.essai ? e('button', { type: 'button', class: 'lien', onclick: statistiques }, 'Voir l’usage en salle') : null)));
}
async function statistiques() {
  const r = await fetch(`api/lieux/${projet.adresse}/stats`, { headers: { 'x-secret': projet.secret } }), j = await r.json().catch(() => ({})); if (!r.ok) return erreur('Statistiques indisponibles', j.erreur || 'Réessayez dans un instant.');
  const l = Object.entries(j.langues).sort((a, b) => b[1] - a[1]), max = l[0]?.[1] || 1;
  const c = j.parcours || {}, n = (k) => c[k] || 0, dit = (k, un, des = un) => (n(k) ? e('li', {}, `${n(k)} ${n(k) > 1 ? des : un}`) : null);
  const suite = c.ouvert ? [e('h3', {}, 'Du cartel aux sous-titres'), e('ul', { id: 'parcours' }, dit('ouvert', 'ouverture de la page', 'ouvertures de la page'), dit('choix', 'avec une langue choisie'), dit('son', ...['calage', 'calages'].map((m) => `${m} au son, en ${String((n('secondes') / (n('son') || 1)).toFixed(1)).replace('.', ',')} s en moyenne`)), dit('image', 'calage en touchant l’image', 'calages en touchant l’image'), dit('refus', 'refus du micro')), e('p', {}, e('small', {}, 'Une page rouverte compte de nouveau : ce sont des ouvertures, pas des visiteurs.'))] : [];
  dialogue('Usage dans vos salles', l.length || suite.length ? [...suite, e('h3', { style: 'margin-top:20px' }, 'Langues'), e('p', {}, `${j.total} calages réussis depuis la mise en ligne. Aucune donnée sur les personnes n’est conservée.`), ...l.map(([k, n]) => e('div', { style: 'margin-top:10px' }, e('span', {}, `${LANGUES[k] || k} : ${n}`), e('div', { class: 'barre' }, e('i', { style: `transform:scaleX(${n / max})` }))))] : e('p', {}, 'Personne n’a encore ouvert les sous-titres. Vérifiez que le cartel est visible près de l’écran.'), [['Fermer']]);
}

/* ---------- Rendu ---------- */
function depot(petit) {
  const d = e('div', { class: 'depot' + (petit ? ' petit' : ''), ondragover: (x) => { x.preventDefault(); d.classList.add('survol'); }, ondragleave: () => d.classList.remove('survol'), ondrop: (x) => { x.preventDefault(); x.stopPropagation(); fichiers(x.dataTransfer.files); } },
    e('h1', {}, 'Déposez une vidéo de votre lieu'), e('p', {}, 'Prenez le fichier réellement diffusé dans la salle. Il reste sur votre ordinateur : seule son empreinte sonore, quelques kilo-octets, sera publiée.'),
    e('div', { class: 'ligne', style: 'justify-content:center' }, e('button', { type: 'button', class: 'bouton', onclick: () => $('f-video').click() }, 'Choisir une vidéo'), e('button', { type: 'button', class: 'bouton clair', onclick: exemple }, 'Charger l’exemple')));
  return d;
}
/** Redessine sans perdre le focus : on retrouve le même contrôle, reconnu à son nom et à son rang. */
function dessiner() {
  const m = $('atelier'), a = m.contains(document.activeElement) && document.activeElement, nom = (x) => [x.tagName, x.id, x.type, x.getAttribute('aria-label') || (x.tagName === 'INPUT' ? '' : x.textContent)].join('|');
  const pareils = (n) => [...m.querySelectorAll(a.tagName)].filter((x) => nom(x) === n), n = a && nom(a), rang = a && pareils(n).indexOf(a);
  redessiner(); if (a) { const l = pareils(n), c = l[rang] || l[0] || m.querySelector('h1'); if (c?.tagName === 'H1') c.tabIndex = -1; c?.focus({ preventScroll: true }); }
}
/** Le même lecteur vidéo survit aux redessins : l'instant choisi n'est pas perdu quand on ajoute une ligne. */
let ecran = null;
function ecranFilm(url) { if (ecran?.getAttribute('src') !== url) ecran = e('video', { src: url, controls: true, playsinline: true, ontimeupdate: suivre, onloadedmetadata: sansImage, onerror: sansImage }); else if (ecran.readyState) setTimeout(() => sansImage({ target: ecran })); return ecran; }
function redessiner() {
  lecteur?.detruire(); lecteur = null; $('nom').value = projet.nom; const m = $('atelier');
  if (!projet.videos.length) { m.replaceChildren(depot()); return; }
  if (!video()) actif = projet.videos[0].id; const v = video(), f = films.get(v.id);
  const film = e('div', { class: 'film' }, f ? ecranFilm(f.url) : e('div', { class: 'absent' }, e('p', {}, 'Le film n’est pas conservé par l’atelier. Rouvrez-le pour l’aperçu et l’essai du téléphone.'), e('button', { type: 'button', class: 'bouton', onclick: () => { filmPour = v.id; $('f-video').click(); } }, 'Rouvrir le film')));
  const temps = e('input', { type: 'range', min: 1, max: Math.max(2, v.duree - 1), step: 0.1, value: v.repere?.t ?? 1, id: 'repere', 'aria-label': 'Instant de l’image repère', disabled: !f });
  const img = e('img', { src: v.repere?.image || '', alt: 'Image repère', style: 'width:150px;border-radius:5px', hidden: !v.repere }), quand = e('span', {}, v.repere ? `à ${minutes(v.repere.t)}` : '');
  temps.oninput = () => (quand.textContent = `à ${minutes(+temps.value)}`); temps.onchange = async () => { try { v.repere = { t: +temps.value, image: await vignette(films.get(v.id).url, +temps.value) }; img.src = v.repere.image; img.hidden = false; sauver(); majLecteur(); } catch { quand.textContent = 'image indisponible'; } };
  m.replaceChildren(
    e('nav', { class: 'ecrans', 'aria-label': 'Vidéos du lieu' }, projet.videos.map((x) => e('button', { type: 'button', 'aria-current': x === v, onclick: () => { actif = x.id; dessiner(); } }, x.repere ? e('img', { src: x.repere.image, alt: '' }) : e('span', { class: 'vide' }), e('span', {}, x.titre, e('small', {}, `${minutes(x.duree)}, ${Object.keys(x.langues).length} langue${Object.keys(x.langues).length > 1 ? 's' : ''}`)))), e('button', { type: 'button', class: 'plus', onclick: () => { filmPour = null; $('f-video').click(); } }, '+ Ajouter une vidéo')),
    e('div', { class: 'poste' }, e('div', {},
      e('h1', { class: 'evite' }, 'Atelier, ' + (projet.nom || 'nouveau lieu')), e('section', {}, e('h2', {}, 'Le film'), e('div', { class: 'ligne', style: 'margin-bottom:12px' }, e('label', { class: 'etire' }, e('span', { class: 'evite' }, 'Titre de la vidéo'), e('input', { value: v.titre, maxlength: 90, oninput: (x) => { v.titre = x.target.value; sauver(); }, onchange: () => { document.querySelector('.ecrans [aria-current=true] span:last-child').firstChild.nodeValue = v.titre; majLecteur(); } })), e('button', { type: 'button', class: 'lien', onclick: () => dialogue('Retirer cette vidéo ?', e('p', {}, `« ${v.titre} » et ses sous-titres seront effacés du projet. Votre fichier vidéo n’est pas touché.`), [['Retirer la vidéo', () => { projet.videos = projet.videos.filter((x) => x !== v); for (const l of Object.keys(projet.langues)) if (!projet.videos.some((x) => x.langues[l])) delete projet.langues[l]; actif = null; sauver(); dessiner(); reevaluer(v.id); }], ['Garder', null, true]]) }, 'Retirer')), film, vueDiagnostic(v),
        e('div', { class: 'diag' }, e('strong', {}, 'Image repère'), e('p', {}, 'Si le micro est refusé ou la vidéo muette, le visiteur touche cette image quand elle apparaît. Choisissez un changement de plan net.'), e('div', { class: 'ligne', style: 'margin-top:10px' }, img, temps, quand)), vueApres(v)),
      vueSousTitres(v), vueMise()),
      e('aside', { class: 'cote' }, e('p', {}, 'Le téléphone d’un visiteur. Choisissez une langue : il écoute vraiment votre film.'), e('div', { class: 'telephone' }, e('div', { id: 'tel' })))));
  majLecteur();
}
let vuI = -1;
function suivre(x) { const t = x.target.currentTime, r = video()?.langues[langue] || [], i = r.findIndex((y) => t >= y[0] && t < y[1]); if (i === vuI) return; vuI = i; document.querySelectorAll('.rep.ici').forEach((l) => l.classList.remove('ici')); const l = document.querySelector(`.rep[data-i="${i}"]`); if (l) { l.classList.add('ici'); if (!x.target.paused && !l.parentElement.contains(document.activeElement)) l.parentElement.scrollTo({ top: l.offsetTop - l.parentElement.offsetTop - 90, behavior: 'smooth' }); } }

/* ---------- Projets : un ouvert, les autres rangés. Changer de projet n'efface jamais rien. ---------- */
async function magasin(mode, f) { const t = (await base).transaction('p', mode), r = f(t.objectStore('p')); return new Promise((ok, non) => { t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => non(t.error); }); }
async function changerDeProjet(suivant, tiroir) {
  clearTimeout(attente);
  try {
    const copie = structuredClone(projet), garde = copie.videos.length > 0;
    await magasin('readwrite', (b) => { if (garde) b.put({ quand: Date.now(), projet: copie }, 'a:' + ident()); b.put(suivant, 'courant'); if (tiroir) b.delete(tiroir); });
  } catch { if (projet.videos.length) { erreur('Projet non ouvert', 'Ce navigateur ne peut pas ranger le projet en cours. Enregistrez-le dans un fichier, effacez-le, puis recommencez.'); return false; } }
  if (suivant.id !== projet.id) films.clear();
  const avant = projet; projet = suivant; actif = langue = null;
  try { dessiner(); } catch (x) { projet = avant; dessiner(); sauver(); throw x; }
  sauver(); return true;
}
async function ouvrirProjet(f) {
  try { const p = JSON.parse(await f.text()); if (p.format !== 'ecoutille/1' || !Array.isArray(p.videos) || !p.videos.every((v) => v?.id && v.duree > 0 && typeof v.pics === 'string' && v.langues && Object.values(v.langues).every(Array.isArray))) throw 0; if (p.lieu?.nom && !p.nom) p.nom = p.lieu.nom; await changerDeProjet({ ...neuf(), ...p }); }
  catch { erreur('Fichier non reconnu', 'Choisissez un fichier .ecoutille enregistré depuis cet atelier.'); }
}
async function mesProjets() {
  let l = []; try { const [cles, valeurs] = [await magasin('readonly', (b) => b.getAllKeys()), await magasin('readonly', (b) => b.getAll())]; l = cles.map((c, n) => ({ c, ...valeurs[n] })).filter((x) => x.c.startsWith('a:')).sort((a, b) => b.quand - a.quand); } catch { return erreur('Projets indisponibles', 'Ce navigateur ne donne pas accès à son stockage.'); }
  const n = (p) => `${p.videos.length} vidéo${p.videos.length > 1 ? 's' : ''}, ${Object.keys(p.langues).length} langue${Object.keys(p.langues).length > 1 ? 's' : ''}`;
  dialogue('Mes projets', [e('p', {}, projet.videos.length ? `Ouvert : ${projet.nom || 'sans nom'}, ${n(projet)}.` : 'Aucun projet ouvert.'),
    l.length ? e('ul', { class: 'projets' }, l.map((x) => e('li', {}, e('span', {}, e('b', {}, x.projet.nom || 'Sans nom'), e('small', {}, `${n(x.projet)}, rangé le ${new Date(x.quand).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`)),
      e('button', { type: 'button', class: 'lien', 'aria-label': `Ouvrir ${x.projet.nom || 'Sans nom'}`, onclick: async () => { if (await changerDeProjet({ ...neuf(), ...x.projet }, x.c)) $('dialogue').close(); } }, 'Ouvrir'),
      e('button', { type: 'button', class: 'lien', 'aria-label': `Supprimer ${x.projet.nom || 'Sans nom'}`, onclick: () => dialogue('Supprimer ce projet ?', e('p', {}, `« ${x.projet.nom || 'Sans nom'} » disparaîtra de cet ordinateur. Cette action est définitive.`), [['Supprimer', async () => { await magasin('readwrite', (b) => b.delete(x.c)); mesProjets(); return false; }], ['Garder', () => { mesProjets(); return false; }, true]]) }, 'Supprimer')))) : e('p', {}, 'Quand vous changerez de projet, celui en cours sera rangé ici.'),
    e('p', {}, e('small', {}, 'Les projets restent dans ce navigateur, sur cet ordinateur. Pour une copie sûre, enregistrez-les dans un fichier.'))], [['Fermer', null, true]]);
}
async function exemple() {
  const p = await (await fetch('demo/lieu.json')).json();
  if (!(await changerDeProjet({ ...neuf(), nom: 'Musée de démonstration', langues: p.langues, videos: p.videos.map((v) => ({ ...v, diag: null })) }))) return;
  const moi = projet; films.clear(); actif = 'maree'; langue = 'fr'; dessiner();
  for (const v of moi.videos) { const b = await (await fetch(`demo/${v.id}.mp4`)).blob(), { son } = await decoder(b); if (projet !== moi) return; films.set(v.id, { url: URL.createObjectURL(b), son }); }
  dessiner(); for (const v of moi.videos) if (projet === moi) await diagnostiquer(v);
}
let filmPour = null;
$('f-video').onchange = (x) => { const l = [...x.target.files], p = filmPour; x.target.value = ''; filmPour = null; if (!l.length) return; if (p) importer(l[0], p); else fichiers(l); };
$('f-srt').onchange = (x) => { const f = x.target.files[0]; x.target.value = ''; if (f) importerSrt(f, srtPour); srtPour = null; };
$('f-projet').onchange = (x) => { const f = x.target.files[0]; x.target.value = ''; if (f) ouvrirProjet(f); };
$('nom').oninput = (x) => { projet.nom = x.target.value; sauver(); }; $('nom').onchange = () => { if (!projet.videos.length) return; majLecteur(); const a = $('adresse'); if (a && !projet.adresse) a.value = adresseProposee(); };
$('enregistrer').onclick = () => { telecharger(new Blob([JSON.stringify(projet)], { type: 'application/json' }), `${accroche(projet.nom) || 'projet'}.ecoutille`); $('menu').open = false; };
$('ouvrir').onclick = () => { $('f-projet').click(); $('menu').open = false; }; $('exemple').onclick = () => { $('menu').open = false; exemple(); };
$('projets').onclick = () => { $('menu').open = false; mesProjets(); }; $('nouveau').onclick = () => { $('menu').open = false; changerDeProjet(neuf()); };
$('vider').onclick = () => { $('menu').open = false; dialogue('Supprimer ce projet ?', e('p', {}, 'Le projet ouvert disparaîtra de cet ordinateur. Cette action est définitive, sauf si vous l’avez enregistré dans un fichier.'), [['Supprimer', () => { projet = neuf(); actif = langue = null; films.clear(); sauver(); dessiner(); }], ['Garder mon projet', null, true]]); };
document.addEventListener('click', (x) => { if (!$('menu').contains(x.target)) $('menu').open = false; });
addEventListener('dragover', (x) => x.preventDefault()); addEventListener('drop', (x) => { x.preventDefault(); if (x.dataTransfer.files.length) fichiers(x.dataTransfer.files); });

window.atelier = { get projet() { return projet; }, films };
serveur = await fetch('api/etat').then((r) => (r.ok ? r.json() : null)).then((j) => (j?.ok ? j : null)).catch(() => null);
try { const p = await new Promise(async (ok, non) => { const r = (await base).transaction('p').objectStore('p').get('courant'); r.onsuccess = () => ok(r.result); r.onerror = non; }); if (p?.format) { projet = { ...neuf(), ...p }; $('garde').textContent = 'Projet retrouvé sur cet ordinateur'; } } catch { /* stockage indisponible */ }
dessiner();
