'use strict';
const diagnostic = require('./diagnostic-fixtureodds');
async function lireRencontres() {
  const couverture = await diagnostic();
  const rencontres = [], erreurs = [];
  const ligues = couverture.ligues.filter(l => l.id && Number(l.upcomingFixtures) > 0);
  for (const ligue of ligues.slice(0, 8)) {
    try {
      const r = await fetch('https://fixtureodds.com/api/coverage/1xbet/leagues/' + encodeURIComponent(ligue.id),
        { signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      for (const f of Array.isArray(data.fixtures) ? data.fixtures : []) {
        if (!f.id || !f.home || !f.away || !Number.isFinite(Date.parse(f.startsAt))) continue;
        rencontres.push({ id: f.id, domicile: f.home, exterieur: f.away,
          championnat: ligue.name, date: f.startsAt, source: 'FixtureOdds / 1xBet',
          statut: 'AVANT_MATCH' });
      }
    } catch (e) { erreurs.push({ ligue: ligue.name, erreur: e.message }); }
  }
  return { rencontres, erreurs, liguesNonParcourues: Math.max(0, ligues.length - 8),
    dateSource: couverture.dateSource, remarque: 'Avant-match uniquement ; aucun score final fourni.' };
}
module.exports = lireRencontres;
