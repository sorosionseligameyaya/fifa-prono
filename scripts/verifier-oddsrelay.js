'use strict';

const assert = require('node:assert/strict');
const {
  extraireTableau,
  estSportEsport,
  evenementVersFifa,
  diagnostiquerOddsRelay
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
    if (String(url).includes('/v2/sports?')) {
      return {
        ok: true,
        json: async () => ({
          data: [
            { key: 'esports', title: 'Esports' },
            { key: 'esports_fc_25', title: 'FC 25' },
            { key: 'soccer_virtual', title: 'Virtual Football' }
          ],
          meta: { next_cursor: null }
        })
      };
    }
    if (String(url).includes('/v2/events?')) {
      assert.match(String(url), /sport=esports/);
      return {
        ok: true,
        json: async () => ({
          data: [{
            id: 'or_evt_123',
            sport_title: 'Esports',
            competition_key: 'esports_fc_25_3x3',
            home_team: 'Player A',
            away_team: 'Player B'
          }],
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
  assert.equal(diagnostic.sportsEsport, 2);
  assert.equal(diagnostic.sportsTousInspectes, true);
  assert.equal(appels.length, 2);
  assert.equal(appels.every(a => a.options.headers.Authorization === 'Bearer test-key'), true);
  assert.equal(appels.some(a => a.url.includes('/v2/odds/')), false);

  process.stdout.write('Vérifications OddsRelay : toutes les assertions sont réussies.\\n');
}

main().catch(erreur => {
  console.error(erreur);
  process.exitCode = 1;
});
