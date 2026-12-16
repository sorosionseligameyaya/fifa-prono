'use strict';

const assert = require('node:assert/strict');
const normaliserCandidats = require('../lib/normaliser-matchs-oddsrelay');

const resultats = normaliserCandidats([
  { id: 'volta-1', league: 'soccer_champions_volta_league_4x4_2x3_mins',
    home: 'Liverpool (Sheva)', away: 'Paris (Dreamer)',
    startTime: '2026-12-17T12:00:00Z', regions: ['global'] },
  { id: 'volta-1', league: 'soccer_champions_volta_league_4x4_2x3_mins',
    home: 'Liverpool (Sheva)', away: 'Paris (Dreamer)' },
  { id: 'not-fifa', league: 'virtual basketball league', home: 'Team A', away: 'Team B' },
  { id: 'missing-team', league: 'FIFA 25', home: 'Player A', away: '' }
]);

assert.equal(resultats.length, 1);
assert.equal(resultats[0].id, 'volta-1');
assert.equal(resultats[0].categorie, 'Autres FIFA / EA FC');
assert.equal(resultats[0].format, '4x4');
assert.equal(resultats[0].couverture_1xbet_verifiee, false);
assert.equal(resultats[0].bookmaker_verifie, false);
assert.equal(resultats[0].source, 'OddsRelay / découverte gratuite');
assert.deepEqual(resultats[0].regions, ['global']);
process.stdout.write('Vérifications des matchs FIFA découverts : 8 assertions réussies.\n');
