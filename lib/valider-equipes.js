'use strict';

const { normaliserNomEquipe } = require('./recherche-equipe');

function validerEquipes(equipe1Brute, equipe2Brute) {
  if (typeof equipe1Brute !== 'string' || typeof equipe2Brute !== 'string') {
    return { valide: false, statut: 400, erreur: 'Indique equipe1 et equipe2.' };
  }

  const equipe1 = equipe1Brute.trim();
  const equipe2 = equipe2Brute.trim();

  if (!equipe1 || !equipe2) {
    return { valide: false, statut: 400, erreur: 'Indique equipe1 et equipe2.' };
  }

  if (equipe1.length > 80 || equipe2.length > 80) {
    return {
      valide: false,
      statut: 400,
      erreur: 'Le nom de chaque équipe ne doit pas dépasser 80 caractères.'
    };
  }

  if (/[\u0000-\u001f\u007f]/.test(equipe1) || /[\u0000-\u001f\u007f]/.test(equipe2)) {
    return {
      valide: false,
      statut: 400,
      erreur: 'Les noms des équipes contiennent des caractères non autorisés.'
    };
  }

  if (normaliserNomEquipe(equipe1) === normaliserNomEquipe(equipe2)) {
    return {
      valide: false,
      statut: 400,
      erreur: 'Choisis deux équipes différentes pour comparer leurs statistiques.'
    };
  }

  return { valide: true, equipe1, equipe2 };
}

module.exports = validerEquipes;
