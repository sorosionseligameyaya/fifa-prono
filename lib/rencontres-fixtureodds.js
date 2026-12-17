'use strict';
const diagnostic = require('./diagnostic-fixtureodds');
async function lireRencontres() {
  const couverture = await diagnostic();
  const rencontres = [], erreurs = [];
  const ligues = couverture.ligues.filter(l => l.id && Number(l.upcomingFixtures) > 0);
  const uniques = new Map();
  // Parcourir toutes les ligues annoncées, avec au plus trois requêtes simultanées.
  let index = 0;
  async function travailleur() {
    while (index < ligues.length) {
      const ligue = ligues[index++];
      try {
        const r = await fetch('https://fixtureodds.com/api/coverage/1xbet/leagues/' + encodeURIComponent(ligue.id),
          { signal: AbortSignal.timeout(12000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const data = await r.json();
        if (!Array.isArray(data.fixtures)) throw new Error('Format de rencontres non reconnu');
        for (const f of data.fixtures) {
          if (!f.id || !f.home || !f.away || !Number.isFinite(Date.parse(f.startsAt))) continue;
          if (Date.parse(f.startsAt) <= Date.now()) continue;
          uniques.set(String(f.id), { id: f.id, domicile: f.home, exterieur: f.away,
            championnat: ligue.name, date: f.startsAt, source: 'FixtureOdds / 1xBet',
            statut: 'AVANT_MATCH' });
        }
      } catch (e) { erreurs.push({ ligue: ligue.name, erreur: e.message }); }
    }
  }
  await Promise.all(Array.from({length: Math.min(3, ligues.length)}, travailleur));
  rencontres.push(...uniques.values());
  rencontres.sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
  return { rencontres, erreurs, liguesNonParcourues: 0, liguesInspectees: ligues.length,
    dateSource: couverture.dateSource, remarque: 'Avant-match uniquement ; aucun score final fourni.' };
}
module.exports = lireRencontres;
