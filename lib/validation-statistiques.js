'use strict';

const { normaliserNomEquipe } = require('./recherche-equipe');

module.exports = function cacheStatistiquesValide(donnees) {
  if (
    !donnees ||
    donnees.succes !== true ||
    !Array.isArray(donnees.statistiques) ||
    donnees.statistiques.length < 2
  ) return false;

  const champsNumeriques = [
    'moyenne_buts_marques',
    'moyenne_buts_encaisses',
    'taux_victoires',
    'taux_plus_de_1_5',
    'taux_plus_de_2_5',
    'taux_btts'
  ];
  const nomsEquipes = new Set();

  return donnees.statistiques.every(equipe => {
    if (
      !equipe ||
      typeof equipe.equipe !== 'string' ||
      !equipe.equipe.trim() ||
      !Number.isSafeInteger(equipe.matchs) ||
      equipe.matchs < 1
    ) return false;

    const nomNormalise = normaliserNomEquipe(equipe.equipe);
    if (!nomNormalise || nomsEquipes.has(nomNormalise)) return false;
    nomsEquipes.add(nomNormalise);

    return champsNumeriques.every(champ =>
      Number.isFinite(equipe[champ]) &&
      equipe[champ] >= 0 &&
      (!champ.startsWith('taux_') || equipe[champ] <= 100)
    );
  });
};
