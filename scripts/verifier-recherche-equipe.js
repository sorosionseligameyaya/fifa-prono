'use strict';

const assert = require('node:assert/strict');
const { normaliserNomEquipe, chercherEquipe } = require('../lib/recherche-equipe');

const statistiques = [
  { equipe: 'PSG (Revs)', matchs: 15 },
  { equipe: 'Italy (Leon)', matchs: 13 },
  { equipe: 'Real Madrid', matchs: 10 }
];

assert.equal(chercherEquipe(statistiques, 'PSG (Revs)')[0].matchs, 15);
assert.equal(chercherEquipe(statistiques, 'psg (revs)')[0].matchs, 15);
assert.equal(chercherEquipe(statistiques, '  ITALY   (LEON) ')[0].matchs, 13);
assert.equal(chercherEquipe(statistiques, 'équipe absente').length, 0);
assert.equal(chercherEquipe(null, 'PSG').length, 0);
assert.equal(normaliserNomEquipe('Équipe  Test'), 'equipe test');

process.stdout.write('Recherche des équipes : 6 assertions réussies.\n');
