// Réglages de l'exploitant. Tout ce qui est vide est simplement masqué sur le site.
export const CONFIG = {
  contact: '',                 // adresse qui reçoit les commandes, ex. bonjour@ecoutille.fr
  paiement: {                  // liens de paiement (Stripe Payment Links, par exemple)
    exposition: '',
    lieu: '',
  },
  editeur: { nom: '', statut: '', adresse: '', siret: '', directeur: '', hebergeur: '' },
};
export const OFFRES = {
  exposition: { nom: 'Exposition', prix: 240, periode: 'pour 4 mois', videos: 5, mois: 4 },
  lieu: { nom: 'Lieu', prix: 590, periode: 'par an', videos: 15, mois: 12 },
};
export const MISE_EN_SERVICE = 120;   // € HT par vidéo de 10 minutes au plus
