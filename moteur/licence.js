// Licence signée (ECDSA P-256) : vérifiable hors ligne, dans le navigateur et le serveur.
const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export async function lireLicence(code, clePublique) {
  const net = (code || '').replace(/\s+/g, '').replace(/^ECO-/, '');
  const [charge, signature] = net.split('.');
  if (!charge || !signature) throw new Error('Ce code de licence est incomplet. Copiez-le en entier, il commence par ECO-.');
  let ok = false, donnees;
  try {
    const cle = await crypto.subtle.importKey('jwk', clePublique, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, cle, b64(signature), new TextEncoder().encode(charge));
    donnees = JSON.parse(new TextDecoder().decode(b64(charge)));
  } catch { ok = false; }
  if (!ok) throw new Error('Ce code de licence n’est pas reconnu. Vérifiez la copie, ou demandez-le à nouveau.');
  if (new Date(donnees.fin + 'T23:59:59') < new Date()) throw new Error(`Cette licence a pris fin le ${new Date(donnees.fin).toLocaleDateString('fr-FR')}.`);
  return donnees; // { id, client, offre, videos, fin }
}
