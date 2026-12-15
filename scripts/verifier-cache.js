'use strict';

const assert = require('node:assert/strict');
const cacheStatistiquesValide = require('../lib/validation-statistiques');

const equipe = {
  equipe: 'PSG (Revs)',
  matchs: 15,
  moyenne_buts_marques: 3.2,
  moyenne_buts_encaisses: 2.1,
  taux_victoires: 60,
  taux_plus_de_1_5: 93.3,
  taux_plus_de_2_5: 80,
  taux_btts: 73.3
};

const cacheValide = {
  succes: true,
  statistiques: [
    equipe,
    { ...equipe, equipe: 'Italy (Leon)' }
  ]
};

assert.equal(cacheStatistiquesValide(cacheValide), true, 'un cache cohérent doit être accepté');
assert.equal(cacheStatistiquesValide(null), false, 'une valeur nulle doit être rejetée');
assert.equal(cacheStatistiquesValide({ succes: true, statistiques: [] }), false, 'une archive vide doit être rejetée');
assert.equal(
  cacheStatistiquesValide({
    ...cacheValide,
    statistiques: [{ ...equipe, taux_btts: 101 }, { ...equipe, equipe: 'Autre' }]
  }),
  false,
  'un taux supérieur à 100 doit être rejeté'
);
assert.equal(
  cacheStatistiquesValide({
    ...cacheValide,
    statistiques: [{ ...equipe, matchs: 0 }, { ...equipe, equipe: 'Autre' }]
  }),
  false,
  'un échantillon nul doit être rejeté'
);
assert.equal(
  cacheStatistiquesValide({
    ...cacheValide,
    statistiques: [{ ...equipe, equipe: '   ' }, { ...equipe, equipe: 'Autre' }]
  }),
  false,
  'un nom d’équipe vide doit être rejeté'
);


assert.equal(
  cacheStatistiquesValide({
    ...cacheValide,
    statistiques: [{ ...equipe, moyenne_buts_marques: -0.1 }, { ...equipe, equipe: 'Autre' }]
  }),
  false,
  'une moyenne négative doit être rejetée'
);
assert.equal(
  cacheStatistiquesValide({
    ...cacheValide,
    statistiques: [{ ...equipe, taux_victoires: -1 }, { ...equipe, equipe: 'Autre' }]
  }),
  false,
  'un taux négatif doit être rejeté'
);
assert.equal(
  cacheStatistiquesValide({
    ...cacheValide,
    statistiques: [{ ...equipe, moyenne_buts_encaisses: Infinity }, { ...equipe, equipe: 'Autre' }]
  }),
  false,
  'une valeur infinie doit être rejetée'
);
assert.equal(
  cacheStatistiquesValide({
    ...cacheValide,
    statistiques: [{ ...equipe, taux_btts: undefined }, { ...equipe, equipe: 'Autre' }]
  }),
  false,
  'un champ numérique absent doit être rejeté'
);
assert.equal(
  cacheStatistiquesValide({ succes: true, statistiques: 'aucune' }),
  false,
  'une archive qui n’est pas un tableau doit être rejetée'
);

process.stdout.write('Vérification des caches historiques : 11 tests réussis.\\n');
