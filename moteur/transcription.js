// Transcription sur l'ordinateur de l'utilisateur (Whisper).
// Le modèle est téléchargé une fois puis gardé par le navigateur ; le son ne sort pas.
const LONG = 84;   // deux lignes de sous-titre environ

/** Coupe les longues phrases aux ponctuations, durée répartie selon le nombre de lettres. */
export function decouper(segments, duree) {
  const rep = [];
  for (const { text, timestamp: [a, b0] } of segments) {
    const texte = text.trim(); if (!texte || a == null) continue;
    const b = Math.min(duree, b0 ?? a + Math.max(1.5, texte.length / 15));
    if (b - a < 0.2) continue;
    const bouts = []; let reste = texte;
    while (reste.length > LONG) {
      const zone = reste.slice(0, LONG + 1);
      let c = Math.max(...['. ', '? ', '! ', '… ', '; ', ': ', ', '].map((p) => zone.lastIndexOf(p)));
      c = c > LONG * 0.35 ? c + 1 : zone.lastIndexOf(' ') > 0 ? zone.lastIndexOf(' ') : LONG;
      bouts.push(reste.slice(0, c).trim()); reste = reste.slice(c).trim();
    }
    if (reste) bouts.push(reste);
    const total = bouts.reduce((n, x) => n + x.length, 0); let t = a;
    for (const x of bouts) { const f = t + ((b - a) * x.length) / total; rep.push([+t.toFixed(2), +f.toFixed(2), x]); t = f; }
  }
  // Pas de chevauchement, et une lecture d'au moins une seconde quand la place existe.
  rep.sort((x, y) => x[0] - y[0]);
  rep.forEach((r, i) => { const s = rep[i + 1]?.[0] ?? duree; if (r[1] > s) r[1] = s; if (r[1] - r[0] < 1) r[1] = Math.min(s, r[0] + 1); });
  return rep.filter((r) => r[1] > r[0]);
}

/** Resserre chaque ligne sur la voix : Whisper arrondit souvent ses repères à la seconde. */
export function resserrer(reps, son, sr = 16000) {
  const pas = sr / 50, n = Math.floor(son.length / pas), e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0, d = son[i * pas]; for (let k = i * pas; k < (i + 1) * pas; k++) { const h = son[k] - d; d = son[k]; s += h * h; } e[i] = Math.log(s / pas + 1e-9); }
  const tri = Float32Array.from(e).sort(), bas = tri[Math.floor(n * 0.08)], haut = tri[Math.floor(n * 0.9)]; if (haut - bas < 2) return reps;
  const seuil = bas + (haut - bas) * 0.45, voix = (i) => i >= 0 && i + 2 < n && (e[i] > seuil) + (e[i + 1] > seuil) + (e[i + 2] > seuil) >= 2;
  return reps.map(([a, b, t]) => {
    let i = Math.floor(a * 50), j = Math.min(n - 1, Math.floor(b * 50)); const lim = i + Math.min(150, (j - i) * 0.6);
    if (voix(i)) { for (let k = 0; k < 40 && voix(i - 1); k++) i--; } else while (i < lim && !voix(i)) i++;
    while (j > i + 40 && !voix(j - 2)) j--;
    return [Math.max(0, +(i / 50 - 0.06).toFixed(2)), +(Math.max(j, i + 40) / 50 + 0.15).toFixed(2), t];
  }).map((r, k, l) => (l[k + 1] && r[1] > l[k + 1][0] ? [r[0], Math.max(r[0] + 0.3, l[k + 1][0]), r[2]] : r));
}

export const MODELES = {
  turbo: { nom: 'Fine', poids: 565, depot: 'whisper-large-v3-turbo', dtype: 'q4f16', device: 'webgpu' },
  small: { nom: 'Moyenne', poids: 250, depot: 'whisper-small', dtype: 'q8', device: 'wasm' },
  base: { nom: 'Rapide', poids: 80, depot: 'whisper-base', dtype: 'q8', device: 'wasm' },
};
/** Le modèle fin demande la carte graphique : absent des ordinateurs anciens et de certains navigateurs. */
export async function modelesPossibles() {
  let gpu = false; try { gpu = !!(await navigator.gpu?.requestAdapter())?.features.has('shader-f16'); } catch { /* pas de carte graphique */ }
  return Object.entries(MODELES).filter(([, m]) => gpu || m.device !== 'webgpu');
}

/** son : mono 16 kHz. Renvoie { resultat, arreter }. */
export function lancerTranscription(son, langue, modele, informer) {
  const w = new Worker(new URL('./transcription-travail.js', import.meta.url), { type: 'module' });
  const duree = son.length / 16000;
  const resultat = new Promise((ok, non) => {
    w.onmessage = ({ data }) => {
      if (data.modele != null) informer(data.modele < 1 ? `Chargement du modèle de transcription, une seule fois : ${Math.round(data.modele * 100)} %` : 'Écoute du film…', data.modele * 0.5);
      else if (data.avance != null) informer(`Transcription : ${Math.round(data.avance * 100)} %`, 0.5 + data.avance * 0.5);
      else if (data.erreur) { w.terminate(); non(new Error(/fetch|network|import|Load/i.test(data.erreur) ? 'Le modèle n’a pas pu être téléchargé. Vérifiez votre connexion, ou importez un fichier SRT.' : 'La transcription s’est arrêtée. Fermez les autres onglets et réessayez, ou importez un fichier SRT.')); console.warn('Transcription :', data.erreur); }
      else if (data.fini) { w.terminate(); const r = resserrer(decouper(data.fini, duree), son); r.length ? ok(r) : non(new Error('Aucune parole reconnue dans ce film.')); }
    };
    w.onerror = () => { w.terminate(); non(new Error('Le module de transcription n’a pas pu démarrer. Vérifiez votre connexion, ou importez un fichier SRT.')); };
    w.postMessage({ son, langue, modele: MODELES[modele] });
  });
  return { resultat, arreter: () => w.terminate() };
}
