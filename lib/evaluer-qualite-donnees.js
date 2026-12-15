'use strict';

module.exports = function evaluerQualiteDonnees(options = {}) {
  const matchs1 = Number(options.matchsEquipe1);
  const matchs2 = Number(options.matchsEquipe2);
  const echantillonMinimum = Math.min(matchs1, matchs2);
  let niveauEchantillon = 'correct';
  if (!Number.isSafeInteger(matchs1) || !Number.isSafeInteger(matchs2) || matchs1 < 1 || matchs2 < 1) {
    niveauEchantillon = 'invalide';
  } else if (echantillonMinimum < 10) {
    niveauEchantillon = 'faible';
  } else if (echantillonMinimum < 15) {
    niveauEchantillon = 'limite';
  }

  const avertissements = [];
  if (niveauEchantillon === 'faible') {
    avertissements.push('Échantillon faible : au moins une équipe a moins de 10 matchs archivés.');
  } else if (niveauEchantillon === 'limite') {
    avertissements.push('Échantillon limité : au moins une équipe a moins de 15 matchs archivés.');
  } else if (niveauEchantillon === 'invalide') {
    avertissements.push('Nombre de matchs invalide : interprétation statistique impossible.');
  }

  if (options.archiveComplete === false) {
    avertissements.push('Archive partielle : les statistiques peuvent ne pas couvrir tous les événements disponibles.');
  }
  if (options.cachePerime === true) {
    avertissements.push('Cache ancien : les statistiques affichées ne proviennent pas de la dernière actualisation.');
  }

  return {
    niveau_echantillon: niveauEchantillon,
    matchs_echantillon_minimum: Number.isFinite(echantillonMinimum) ? echantillonMinimum : null,
    archive_partielle: options.archiveComplete === false,
    cache_perime: options.cachePerime === true,
    avertissements,
    interpretation: 'Évaluation descriptive de la qualité des données, pas une probabilité de résultat.'
  };
};
