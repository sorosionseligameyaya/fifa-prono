'use strict';

const assert = require('node:assert/strict');
const {
  extraireTableau,
  estSportEsport,
  evenementVersFifa,
  diagnostiquerOddsRelay,
  recupererMatchsFifa1xBet
} = require('../lib/oddsrelay-fifa');

async function main() {
  assert.equal(extraireTableau({ data: [{ id: 1 }] }).length, 1);
  assert.equal(extraireTableau([{ id: 2 }]).length, 1);
  assert.equal(extraireTableau({ results: [{ id: 3 }] }).length, 0);
  assert.equal(estSportEsport({ key: 'esports_fifa', title: 'Esports' }), true);
  assert.equal(estSportEsport({ key: 'soccer_virtual', title: 'Virtual Football' }), false);

  const fc25 = evenementVersFifa({
    id: 'or_evt_123',
    sport_title: 'Esports',
    competition_key: 'esports_fc_25_3x3_conference_league',
    sport_key: 'esports',
    home_team: 'Player A',
    away_team: 'Player B',
    commence_time: '2026-12-16T12:00:00Z',
    status: 'upcoming',
    has_coverage: []
  });
  assert.equal(fc25.id, 'or_evt_123');
  assert.match(fc25.league, /fc_25/i);
  assert.equal(fc25.source, 'OddsRelay');
  assert.equal(fc25.bookmaker_verifie, false);

  const fc26 = evenementVersFifa({
    id: 'or_evt_126',
    sport_title: 'EA Sports FC 26 Esports',
    competition_key: 'fc26_5x5_rush',
    home_team: 'Player X',
    away_team: 'Player Y'
  });
  assert.equal(fc26.id, 'or_evt_126');

  const voltaOddsRelay = evenementVersFifa({
    id: 'or_evt_volta',
    sport_key: 'soccer_champions_volta_league_4x4_2x3_mins',
    competition_key: 'soccer_volta_international_iii_4x4_2x3_mins',
    home_team: 'Liverpool (Sheva)',
    away_team: 'Paris (Dreamer)'
  });
  assert.equal(voltaOddsRelay.id, 'or_evt_volta');

  const eventNomSeul = evenementVersFifa({
    id: 'or_evt_name',
    sport_title: 'Esports',
    event_name: 'FC 25 3x3 - Player One vs Player Two'
  });
  assert.equal(eventNomSeul.id, 'or_evt_name');
  assert.equal(eventNomSeul.eventName, 'FC 25 3x3 - Player One vs Player Two');

  assert.equal(evenementVersFifa({
    id: 'generic',
    sport_title: 'Esports',
    competition_key: 'esports_counter_strike',
    home_team: 'Team A',
    away_team: 'Team B'
  }), null);

  let appelsSansCle = 0;
  const sansCle = await diagnostiquerOddsRelay('', async () => {
    appelsSansCle += 1;
    throw new Error('ne doit pas appeler le réseau');
  });
  assert.equal(sansCle.etat, 'CLE_ABSENTE');
  assert.equal(appelsSansCle, 0);

  const appels = [];
  const fetchFaux = async (url, options) => {
    appels.push({ url: String(url), options });
    const adresse = new URL(String(url));
    if (adresse.pathname === '/v2/sports') {
      const donnees = adresse.searchParams.get('region') === 'ci'
        ? [
            { key: 'esports', title: 'Esports' },
            { key: 'soccer_esportsbattle_volta_2x3_mins', title: 'EsportsBattle Volta' },
            { key: 'soccer_virtual', title: 'Virtual Football' }
          ]
        : [
            { key: 'esports', title: 'Esports' },
            { key: 'esports_fc_25', title: 'FC 25' },
            { key: 'esports_counter_strike', title: 'Counter-Strike' }
          ];
      return { ok: true, json: async () => ({ data: donnees, meta: { next_cursor: null } }) };
    }
    if (adresse.pathname === '/v2/events') {
      const sportKey = adresse.searchParams.get('sport');
      assert.ok(['soccer', 'soccer_esportsbattle_volta_2x3_mins', 'soccer_virtual', 'esports_fc_25'].includes(sportKey));
      assert.ok(['ci', 'global'].includes(adresse.searchParams.get('region')));
      const matchFifa = adresse.searchParams.get('region') === 'ci' && sportKey === 'soccer_esportsbattle_volta_2x3_mins';
      return {
        ok: true,
        json: async () => ({
          data: matchFifa ? [{
            id: 'or_evt_123',
            sport_title: 'EsportsBattle Volta',
            competition_key: 'fifa_25_volta_3x3',
            sport_key: sportKey,
            home_team: 'Player A',
            away_team: 'Player B',
            commence_time: '2026-12-16T12:00:00Z'
          }] : [],
          meta: { next_cursor: null }
        })
      };
    }
    throw new Error('Endpoint inattendu');
  };
  const diagnostic = await diagnostiquerOddsRelay('test-key', fetchFaux);
  assert.equal(diagnostic.configure, true);
  assert.equal(diagnostic.candidatsFifa.length, 1);
  assert.equal(diagnostic.candidatsFifa[0].bookmaker_verifie, false);
  assert.equal(diagnostic.sportsEsport, 4);
  assert.equal(diagnostic.catalogueSportsComplet, true);
  assert.equal(diagnostic.regionsInspectees.includes('ci'), true);
  assert.equal(diagnostic.regionsInspectees.includes('global'), true);
  assert.equal(diagnostic.sportsSoccerEsportParRegion.ci.length, 3);
  assert.equal(diagnostic.sportsSoccerEsportParRegion.global.length, 2);
  assert.equal(diagnostic.catalogueFootballVirtuelTrouveParRegion.ci.length, 2);
  assert.equal(diagnostic.catalogueFootballVirtuelTrouveParRegion.global.length, 1);
  assert.equal(diagnostic.sportsSoccerEsportParRegion.ci.find(s => s.key === 'soccer_esportsbattle_volta_2x3_mins').evenements, 1);
  assert.equal(diagnostic.evenementsSoccerEsport, 1);
  assert.equal(appels.length, 7);
  assert.equal(appels.every(a => a.options.headers.Authorization === 'Bearer test-key'), true);
  assert.equal(appels.some(a => a.url.includes('/v2/odds/')), false);
  const appelsRaw = [];
  const fetchRaw = async (url) => {
    const adresse = new URL(String(url));
    appelsRaw.push(adresse);
    if (adresse.searchParams.get('quote') === 'true') {
      return { ok: true, json: async () => ({ cost: 10, remaining: 100 }) };
    }
    return {
      ok: true,
      json: async () => ({
        meta: { next_cursor: 'page-suivante-non-devisée' },
        data: [{
          id: 'or_evt_fifa_25',
          sport_key: 'esports_fc_25',
          sport_title: 'Esports',
          competition_key: 'esports_fc_25_3x3_conference_league',
          commence_time: '2026-12-17T12:00:00Z',
          home_team: 'Player A',
          away_team: 'Player B',
          bookmakers: [{
            key: '1xbet',
            title: '1xBet',
            last_update: '2026-12-16T06:00:00Z',
            markets: [{
              key: 'h2h',
              outcomes: [
                { name: 'Player A', price: 1.8 },
                { name: 'Player B', price: 2.0 }
              ]
            }]
          }]
        }]
      })
    };
  };
  const live = await recupererMatchsFifa1xBet('test-key', fetchRaw, {
    now: '2026-12-16T06:00:00Z', autoriserAppelsPayants: true, regions: ['global'], maxPages: 3
  });
  assert.equal(live.etat, 'MATCHS_FIFA_1XBET_TROUVES');
  assert.equal(live.matchs.length, 1);
  assert.equal(live.matchs[0].id, 'or_evt_fifa_25');
  assert.equal(live.matchs[0].couverture_1xbet_verifiee, true);
  assert.equal(live.matchs[0].categorie, 'FC 25');
  assert.equal(live.matchs[0].format, '3x3');
  assert.equal(live.matchs[0].cotes_1xbet[0].issues.length, 2);
  assert.equal(live.appelsPayants, 1);
  assert.equal(appelsRaw.length, 2);
  assert.equal(appelsRaw.every(u => u.searchParams.get('region') === 'global'), true);
  assert.equal(appelsRaw.every(u => u.searchParams.get('bookmakers') === '1xbet'), true);
  assert.equal(appelsRaw.every(u => u.searchParams.get('sports') === 'esports'), true);

  let appelsPayantsBudgetInsuffisant = 0;
  const budgetInsuffisant = await recupererMatchsFifa1xBet('test-key', async (url) => {
    const adresse = new URL(String(url));
    if (adresse.searchParams.get('quote') === 'true') {
      return { ok: true, json: async () => ({ cost: adresse.searchParams.get('region') === 'ci' ? 4 : 5, remaining: 6 }) };
    }
    appelsPayantsBudgetInsuffisant += 1;
    throw new Error('Un appel payant ne devait pas être effectué');
  }, { now: '2026-12-16T06:00:00Z', autoriserAppelsPayants: true });
  assert.equal(budgetInsuffisant.etat, 'JETONS_INSUFFISANTS');
  assert.equal(budgetInsuffisant.coutEstimeTotal, 9);
  assert.equal(budgetInsuffisant.appelsPayants, 0);
  assert.equal(appelsPayantsBudgetInsuffisant, 0);

  let appelsDevisSeulement = 0;
  const devisSeul = await recupererMatchsFifa1xBet('test-key', async (url) => {
    appelsDevisSeulement += 1;
    const adresse = new URL(String(url));
    assert.equal(adresse.searchParams.get('quote'), 'true');
    return { ok: true, json: async () => ({ cost: 3, remaining: 100 }) };
  }, { now: '2026-12-16T06:00:00Z' });
  assert.equal(devisSeul.etat, 'DEVIS_EN_ATTENTE_VALIDATION');
  assert.equal(devisSeul.appelsPayants, 0);
  assert.equal(devisSeul.devisRegions.length, 2);
  assert.equal(devisSeul.coutEstimeTotal, 6);
  assert.equal(appelsDevisSeulement, 2);

  // Une région sans 1xBet ne doit pas bloquer le devis des autres régions.
  const regionsTestees = [];
  const devisPartiel = await recupererMatchsFifa1xBet('test-key', async (url) => {
    const adresse = new URL(String(url));
    const region = adresse.searchParams.get('region');
    regionsTestees.push(region);
    if (region === 'ci') {
      return {
        ok: false,
        status: 403,
        json: async () => ({ error: { code: 'bookmaker_not_in_region' } })
      };
    }
    assert.equal(region, 'global');
    assert.equal(adresse.searchParams.get('quote'), 'true');
    return { ok: true, json: async () => ({ cost: 7, remaining: 30 }) };
  }, { now: '2026-12-16T06:00:00Z', regions: ['ci', 'global'] });
  assert.equal(devisPartiel.etat, 'DEVIS_EN_ATTENTE_VALIDATION');
  assert.equal(devisPartiel.coutEstimeTotal, 7);
  assert.deepEqual(devisPartiel.regionsVerifiees, ['global']);
  assert.deepEqual(devisPartiel.regionsIndisponibles, ['ci']);
  assert.equal(devisPartiel.appelsPayants, 0);
  assert.deepEqual(regionsTestees, ['ci', 'global']);

  // Si 1xBet est indisponible partout, aucun appel payant n'est tenté.
  let appelsAucunBookmaker = 0;
  const aucunBookmaker = await recupererMatchsFifa1xBet('test-key', async () => {
    appelsAucunBookmaker += 1;
    return {
      ok: false,
      status: 403,
      json: async () => ({ error: { code: 'bookmaker_not_in_region' } })
    };
  }, { regions: ['ci', 'global'] });
  assert.equal(aucunBookmaker.etat, 'BOOKMAKER_INDISPONIBLE_DANS_LES_REGIONS');
  assert.equal(aucunBookmaker.appelsPayants, 0);
  assert.equal(aucunBookmaker.devisRegions.length, 2);
  assert.equal(appelsAucunBookmaker, 2);

  let appelsSansSolde = 0;
  const sansSolde = await recupererMatchsFifa1xBet('test-key', async () => {
    appelsSansSolde += 1;
    return { ok: true, json: async () => ({ cost: 50, remaining: 5 }) };
  });
  assert.equal(sansSolde.etat, 'JETONS_INSUFFISANTS');
  assert.equal(sansSolde.appelsPayants, 0);
  assert.equal(appelsSansSolde, 2);

  process.stdout.write('Vérifications OddsRelay : toutes les assertions sont réussies.\\n');
}

main().catch(erreur => {
  console.error(erreur);
  process.exitCode = 1;
});
