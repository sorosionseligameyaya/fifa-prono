'use strict';

const assert = require('node:assert/strict');
const {
  identifierFifaEsport,
  estMatchFifaEsport,
  normaliserMatchFifa
} = require('../lib/classifier-fifa-esport');

const fc24 = {
  I: 123,
  L: 'FC 24. 4x4. England Championship',
  O1: { N: 'Arsenal' },
  O2: { N: 'Chelsea' },
  SC: { FS: { S1: 2, S2: 1 }, I: 'Match finished' },
  S: 1790000000
};
assert.equal(estMatchFifaEsport(fc24), true);
assert.equal(identifierFifaEsport(fc24).edition, 'FC 24');
assert.equal(identifierFifaEsport(fc24).format, '4x4');

const rush = {
  league: 'FC 25. 5x5 Rush. Superleague',
  home: 'Player A',
  away: 'Player B'
};
assert.equal(identifierFifaEsport(rush).format, '5x5 Rush');
assert.equal(identifierFifaEsport(rush).edition, 'FC 25');

const volta = {
  league: 'FIFA 23. Volta daily league',
  home: 'PSG (Revs)',
  away: 'Italy (Leon)'
};
assert.equal(identifierFifaEsport(volta).format, 'Volta');
assert.equal(identifierFifaEsport(volta).edition, 'FIFA 23');

const voltaOddsRelay = {
  league: 'soccer_champions_volta_league_4x4_2x3_mins',
  home: 'Liverpool (Sheva)',
  away: 'Paris (Dreamer)',
  format: { kind: 'esports', name: 'soccer champions volta league 4x4 2x3 mins' }
};
assert.equal(estMatchFifaEsport(voltaOddsRelay), true);
assert.equal(identifierFifaEsport(voltaOddsRelay).format, '4x4');
assert.equal(identifierFifaEsport(voltaOddsRelay).categorie, 'VOLTA');
assert.equal(identifierFifaEsport({ league: 'soccer_esportsbattle_volta_2x3_mins', home: 'A', away: 'B' }).format, '2x3');
assert.equal(identifierFifaEsport({ league: 'soccer_esportsbattle_volta_2x3_mins', home: 'A', away: 'B' }).categorie, 'VOLTA');

const penalty = {
  league: 'FC 25 Penalty',
  home: 'Player 1',
  away: 'Player 2'
};
assert.equal(identifierFifaEsport(penalty).format, 'Penalty');

const genericVirtual = {
  league: 'Golden Race Virtual Football',
  home: 'Team 1',
  away: 'Team 2',
  isVirtual: true
};
assert.equal(estMatchFifaEsport(genericVirtual), false);
assert.equal(normaliserMatchFifa(genericVirtual), null);

const normalise = normaliserMatchFifa(fc24, '1xBet');
assert.equal(normalise.id, '123');
assert.equal(normalise.domicile, 'Arsenal');
assert.equal(normalise.exterieur, 'Chelsea');
assert.deepEqual(normalise.score, { domicile: 2, exterieur: 1 });
assert.equal(normalise.source, '1xBet');

assert.equal(normaliserMatchFifa({
  league: 'FC 26. 3x3',
  home: 'Player A'
}), null, 'un match sans deux équipes doit être rejeté');

process.stdout.write('Vérifications FIFA eSport : 12 assertions réussies.\n');
