'use strict';

const { normaliserMatchFifa } = require('./classifier-fifa-esport');

function normaliserCandidatOddsRelay(candidat = {}) {
  const domicile = typeof candidat.home === 'string' ? candidat.home.trim() : '';
  const exterieur = typeof candidat.away === 'string' ? candidat.away.trim() : '';
  const championnat = typeof candidat.league === 'string' ? candidat.league.trim() : '';
  const id = candidat.id === undefined || candidat.id === null ? '' : String(candidat.id).trim();
  if (!id || !domicile || !exterieur || !championnat) return null;
  const match = normaliserMatchFifa({
    id, league: championnat, name: candidat.eventName || championnat,
    eventName: candidat.eventName || null, home: domicile, away: exterieur,
    startTime: candidat.startTime || null, status: candidat.status || null,
    format: { kind: 'esports', name: championnat }
  }, 'OddsRelay / découverte gratuite');
  if (!match) return null;
  return {
    ...match, bookmaker: null, bookmaker_verifie: false,
    couverture_1xbet_verifiee: false,
    regions: Array.isArray(candidat.regions) ? candidat.regions : [],
    hasCoverage: Array.isArray(candidat.hasCoverage) ? candidat.hasCoverage : [],
    statut: 'A_VERIFIER', resultat_verifie: false
  };
}

function normaliserCandidatsOddsRelay(candidats = []) {
  if (!Array.isArray(candidats)) return [];
  const uniques = new Map();
  for (const candidat of candidats) {
    const match = normaliserCandidatOddsRelay(candidat);
    if (match && !uniques.has(match.id)) uniques.set(match.id, match);
  }
  return [...uniques.values()];
}

module.exports = normaliserCandidatsOddsRelay;
module.exports.normaliserCandidatOddsRelay = normaliserCandidatOddsRelay;
