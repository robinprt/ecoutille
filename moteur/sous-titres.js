// Lecture et écriture SRT / WebVTT, découpe et outils de temps.
const enSec = (h) => {
  const m = h.trim().replace(',', '.').match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] : NaN;
};
const deux = (n, l = 2) => String(n).padStart(l, '0');
export const horodatage = (s, sep = ',') => {
  const ms = Math.max(0, Math.round(s * 1000));
  return `${deux(Math.floor(ms / 3600000))}:${deux(Math.floor(ms / 60000) % 60)}:${deux(Math.floor(ms / 1000) % 60)}${sep}${deux(ms % 1000, 3)}`;
};
export const minutes = (s) => `${Math.floor(s / 60)}:${deux(Math.floor(s % 60))}`;

/** Renvoie [[debut, fin, texte]] triés. Lève une erreur lisible si rien n'est exploitable. */
export function lireSousTitres(brut) {
  const lignes = brut.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const rep = [];
  for (let i = 0; i < lignes.length; i++) {
    const m = lignes[i].match(/^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    if (!m) continue;
    const debut = enSec(m[1]), fin = enSec(m[2]);
    const texte = [];
    while (++i < lignes.length && lignes[i].trim() !== '' && !lignes[i].includes('-->')) texte.push(lignes[i]);
    if (lignes[i]?.includes('-->')) { texte.pop(); i--; }
    const propre = texte.join('\n').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\u00a0').trim();
    if (Number.isFinite(debut) && fin > debut && propre) rep.push([debut, fin, propre]);
  }
  if (!rep.length) throw new Error("Aucun sous-titre trouvé. Le fichier doit être au format SRT ou WebVTT.");
  return rep.sort((a, b) => a[0] - b[0]);
}
export const ecrireSrt = (rep) => rep.map(([a, b, t], i) => `${i + 1}\n${horodatage(a)} --> ${horodatage(b)}\n${t}\n`).join('\n');

/** Les fichiers de diffusion partent souvent de 01:00:00 ou 10:00:00 : on retire ces heures rondes si le film est plus court. */
export function ramenerAuDebut(rep, duree) {
  const h = Math.floor((rep[0][0] + 2) / 3600) * 3600;
  return h && rep[0][0] > duree && rep.at(-1)[1] - h <= duree + 2 ? { h, rep: rep.map(([a, b, t]) => [Math.max(0, +(a - h).toFixed(3)), +(b - h).toFixed(3), t]) } : { h: 0, rep };
}

/** Décode un fichier texte : UTF-16 s'il s'annonce ainsi, sinon UTF-8, sinon Windows-1252. */
export function decoderTexte(octets) {
  const [a, b] = new Uint8Array(octets, 0, Math.min(2, octets.byteLength));
  if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff)) return new TextDecoder(a === 0xff ? 'utf-16le' : 'utf-16be').decode(octets);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(octets); }
  catch { return new TextDecoder('windows-1252').decode(octets); }
}
