'use strict';

function normaliserNomEquipe(nom) {
  return String(nom || '')
    .normalize('NFKD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .trim()
    .replace(/\\s+/g, ' ')
    .toLocaleLowerCase('fr');
}

function chercherEquipe(statistiques, nom) {
  if (!Array.isArray(statistiques)) return [];
  const cible = normaliserNomEquipe(nom);
  if (!cible) return [];
  return statistiques.filter(e =>
    e &&
    typeof e.equipe === 'string' &&
    normaliserNomEquipe(e.equipe) === cible
  );
}

module.exports = { normaliserNomEquipe, chercherEquipe };
