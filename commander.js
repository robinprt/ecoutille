import { CONFIG, OFFRES, MISE_EN_SERVICE } from './config.js';
const f = document.getElementById('f'), $ = (i) => document.getElementById(i), eur = (n) => n.toLocaleString('fr-FR', { minimumFractionDigits: n % 1 ? 2 : 0 }) + ' €';
const net = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const q = new URLSearchParams(location.search).get('offre'); if (OFFRES[q]) f.elements.offre.value = q;
const donnees = () => { const d = Object.fromEntries(new FormData(f)); d.miseEnService = Math.max(0, Math.min(60, Math.floor(+d.miseEnService) || 0)); return d; };
const lignes = (d) => { const o = OFFRES[d.offre], l = [[`Offre ${o.nom}, ${o.periode}`, o.prix]]; if (d.miseEnService) l.push([`Mise en service, ${d.miseEnService} vidéo${d.miseEnService > 1 ? 's' : ''}`, d.miseEnService * MISE_EN_SERVICE]); return l; };
const total = (d) => lignes(d).reduce((a, [, n]) => a + n, 0);
function recap() { const d = donnees(); $('recap').innerHTML = lignes(d).map(([n, p]) => `<div><span>${n}</span><span>${eur(p)}</span></div>`).join('') + `<div class="t"><span>Total HT</span><span>${eur(total(d))}</span></div>`; }
f.addEventListener('input', (e) => { recap(); if (e.target.getAttribute('aria-invalid') === 'true' && e.target.value.trim() && e.target.checkValidity()) { e.target.removeAttribute('aria-invalid'); if (!f.querySelector('[aria-invalid="true"]')) $('faute').textContent = ''; } }); recap();
const serveur = await fetch('api/etat').then((r) => r.ok).catch(() => false);
if (!serveur) { $('ok').textContent = CONFIG.contact ? 'Préparer le courriel de commande' : 'Créer le bon de commande'; $('mode').textContent = CONFIG.contact ? 'Votre messagerie s’ouvrira avec la commande remplie. Rien ne part sans vous.' : 'Les ventes ne sont pas encore ouvertes. Vous pouvez préparer un bon de commande et l’enregistrer en PDF : rien n’est envoyé depuis cette page, rien ne vous engage.'; }
function bon(d, ref) {
  $('bon').innerHTML = `<h1>Bon de commande</h1><p>${ref ? 'Référence ' + net(ref) + ', ' : ''}${new Date().toLocaleDateString('fr-FR', { dateStyle: 'long' })}</p><h3>Client</h3><p>${net(d.organisme)}<br>${net(d.nom)}, ${net(d.courriel)}<br>${net(d.adresse).replace(/\n/g, '<br>')}${d.siret ? '<br>SIRET ' + net(d.siret) : ''}${d.bon ? '<br>Votre référence : ' + net(d.bon) : ''}</p><h3>Fournisseur</h3><p>${net(CONFIG.editeur.nom || 'Écoutille')}${CONFIG.editeur.adresse ? '<br>' + net(CONFIG.editeur.adresse) : ''}${CONFIG.editeur.siret ? '<br>SIRET ' + net(CONFIG.editeur.siret) : ''}</p><table><thead><tr><th>Désignation</th><th>Montant HT</th></tr></thead><tbody>${lignes(d).map(([n, p]) => `<tr><td>${n}</td><td>${eur(p)}</td></tr>`).join('')}<tr><th>Total HT</th><th>${eur(total(d))}</th></tr></tbody></table><p>TVA selon le régime applicable au fournisseur, précisée sur la facture.</p>${d.message ? `<p>Précision : ${net(d.message)}</p>` : ''}<p style="margin-top:50px">Date, signature et cachet :</p>`;
}
f.addEventListener('submit', async (e) => {
  e.preventDefault(); const d = donnees(); let premier = null;
  for (const n of ['organisme', 'nom', 'courriel', 'adresse']) { const c = f.elements[n], mal = !c.value.trim() || !c.checkValidity(); c.setAttribute('aria-invalid', mal); if (mal) premier ||= c; }
  if (premier) { $('faute').textContent = premier.name === 'courriel' && premier.value ? 'Ce courriel semble incomplet.' : 'Complétez les champs signalés pour établir la facture.'; premier.focus(); return; }
  $('faute').textContent = ''; $('ok').disabled = true; let ref = '';
  try {
    if (serveur) { const r = await fetch('api/commandes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }), j = await r.json(); if (!r.ok) throw new Error(j.erreur); ref = j.reference; }
    else if (CONFIG.contact) location.href = `mailto:${CONFIG.contact}?subject=${encodeURIComponent('Commande Écoutille, ' + d.organisme)}&body=${encodeURIComponent(`${lignes(d).map(([n, p]) => `${n} : ${eur(p)} HT`).join('\n')}\nTotal : ${eur(total(d))} HT\n\n${d.organisme}\n${d.nom}\n${d.courriel}\n${d.adresse}\n${d.siret ? 'SIRET ' + d.siret : ''}\n${d.bon ? 'Bon de commande ' + d.bon : ''}\n\n${d.message}`)}`;
  } catch (x) { $('faute').textContent = x.message || 'L’envoi a échoué. Vérifiez votre connexion et réessayez.'; $('ok').disabled = false; return; }
  bon(d, ref); f.hidden = true; const lien = CONFIG.paiement[d.offre];
  $('merci').innerHTML = `<h2>${ref ? 'Commande reçue' : 'Bon de commande prêt'}</h2><p>${ref ? `Référence <b>${net(ref)}</b>. Vous recevrez la facture et votre code de licence à ${net(d.courriel)}.` : (CONFIG.contact ? 'Votre messagerie s’est ouverte avec la commande remplie. Envoyez-la pour la valider.' : 'Enregistrez-le en PDF. Rien n’a été envoyé : les ventes ne sont pas encore ouvertes.')}</p><div class="actions"><button class="bouton" id="imp">Enregistrer le bon de commande</button>${lien && !d.miseEnService ? `<a class="bouton clair" href="${net(lien)}">Payer par carte maintenant</a>` : ''}<a class="bouton clair" href="studio.html">Préparer mes vidéos</a></div>`;
  $('imp').onclick = () => print(); $('merci').scrollIntoView();
});
