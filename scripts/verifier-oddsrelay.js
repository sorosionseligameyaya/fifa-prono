'use strict';

const assert = require('node:assert/strict');
const {
  extraireTableau,
  estSportEsport,
  evenementVersFifa
} = require('../lib/oddsrelay-fifa');

assert.equal(extraireTableau({ data: [{ id: 1 }] }).length, 1);
assert.equal(extraireTableau([{ id: 2 }]).length, 1);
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

assert.equal(evenementVersFifa({
  id: 'generic',
  sport_title: 'Esports',
  competition_key: 'esports_counter_strike',
  home_team: 'Team A',
  away_team: 'Team B'
}), null);

assert.equal(evenementVersFifa({
  id: 'missing-team',
  competition_key: 'esports_fifa_23',
  home_team: 'Player A'
}), null);

process.stdout.write('Vérifications OddsRelay : 9 assertions réussies.\n');
