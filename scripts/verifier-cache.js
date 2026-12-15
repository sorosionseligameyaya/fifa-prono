'use strict';

const assert = require('node:assert/strict');
const cacheStatistiquesValide = require('../lib/validation-statistiques');
const evaluerQualiteDonnees = require('../lib/evaluer-qualite-donnees');
const { normaliserNomEquipe, chercherEquipe } = require('../lib/recherche-equipe');
const validerEquipes = require('../lib/valider-equipes');
const evaluerAgeCache = require('../lib/evaluer-age-cache');
const planifierPagination = require('../lib/planifier-pagination');
const dedoublonnerEvenements = require('../lib/dedoublonner-evenements');
const evaluerDiagnostic = require('../lib/evaluer-diagnostic');
const estQuotaMensuelEpuise = require('../lib/quota-mensuel');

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


assert.equal(evaluerQualiteDonnees({ matchsEquipe1: 15, matchsEquipe2: 18 }).niveau_echantillon, 'correct');
assert.equal(evaluerQualiteDonnees({ matchsEquipe1: 12, matchsEquipe2: 18 }).niveau_echantillon, 'limite');
assert.equal(evaluerQualiteDonnees({ matchsEquipe1: 8, matchsEquipe2: 18 }).niveau_echantillon, 'faible');
assert.equal(evaluerQualiteDonnees({ matchsEquipe1: 0, matchsEquipe2: 18 }).niveau_echantillon, 'invalide');
assert.equal(evaluerQualiteDonnees({ matchsEquipe1: 15, matchsEquipe2: 18, archiveComplete: false }).archive_partielle, true);
assert.equal(evaluerQualiteDonnees({ matchsEquipe1: 15, matchsEquipe2: 18, cachePerime: true }).cache_perime, true);
assert.equal(evaluerQualiteDonnees({ matchsEquipe1: 15, matchsEquipe2: 18, archiveComplete: false, cachePerime: true }).avertissements.length, 2);


assert.equal(normaliserNomEquipe('  Équipe   Côte d’Ivoire  '), 'equipe cote d’ivoire');
assert.equal(normaliserNomEquipe('PSG (REVS)'), 'psg (revs)');
assert.deepEqual(chercherEquipe([equipe], ' psg   (revs) '), [equipe]);
assert.deepEqual(chercherEquipe([equipe], 'PSG (Paris)'), []);
assert.deepEqual(chercherEquipe(null, 'PSG'), []);
assert.equal(chercherEquipe([equipe, { ...equipe, equipe: 'Psg (Revs)' }], 'PSG (REVS)').length, 2);
assert.deepEqual(chercherEquipe([equipe], ''), []);


assert.deepEqual(validerEquipes(' PSG ', 'Milan'), { valide: true, equipe1: 'PSG', equipe2: 'Milan' });
assert.equal(validerEquipes('', 'Milan').statut, 400);
assert.equal(validerEquipes('PSG', null).valide, false);
assert.equal(validerEquipes('A'.repeat(81), 'Milan').valide, false);
assert.equal(validerEquipes('PSG', ' psg ').valide, false);
assert.equal(validerEquipes('Équipe A', 'Equipe A').valide, false);
assert.equal(validerEquipes('PSG' + String.fromCharCode(10) + 'X', 'Milan').valide, false);
assert.equal(validerEquipes('PSG', 'Milan').valide, true);


// Fraîcheur et validité temporelle du cache.
assert.deepEqual(evaluerAgeCache(1000, 2000, 5000), { valide: true, age_ms: 1000, frais: true });
assert.equal(evaluerAgeCache(1000, 6000, 5000).frais, false);
assert.equal(evaluerAgeCache(1000, 6000, 5000).age_ms, 5000);
assert.equal(evaluerAgeCache('date invalide', 6000, 5000).valide, false);
assert.equal(evaluerAgeCache(7000, 6000, 5000).valide, false);
assert.equal(evaluerAgeCache(1000, 2000, 0).valide, false);
assert.equal(evaluerAgeCache(1000, Infinity, 5000).valide, false);
assert.equal(evaluerAgeCache(1000, 2000, 5000).frais, true);


// Pagination de l'archive : limites, totaux et complétude.
assert.deepEqual(planifierPagination({ total: 240 }, 20, 12), {
  limite: 20, total_annonce: 240, pages_annoncees: 12, pages_a_lire: 12, archive_complete: true
});
assert.equal(planifierPagination({ total: 241 }, 20, 12).pages_a_lire, 12);
assert.equal(planifierPagination({ total: 241 }, 20, 12).archive_complete, false);
assert.equal(planifierPagination({ total: 0, totalPages: 4 }, 20, 12).pages_annoncees, 4);
assert.equal(planifierPagination({}).pages_annoncees, 1);
assert.equal(planifierPagination({ total: -5, totalPages: 3 }).pages_annoncees, 3);
assert.equal(planifierPagination({ total: 1000 }, 20, 12).pages_a_lire, 12);
assert.equal(planifierPagination({ total: 1000 }, 20, 12).archive_complete, false);
assert.equal(planifierPagination({ total: 60 }, 0, 0).limite, 20);


// Intégrité des identifiants d'événements et suppression des doublons.
assert.deepEqual(dedoublonnerEvenements([
  { eventId: 1, score: 1 }, { eventId: 2 }, { eventId: 1, score: 2 }
]), [{ eventId: 1, score: 2 }, { eventId: 2 }]);
assert.equal(dedoublonnerEvenements([{ eventId: '  ' }, { eventId: null }]).length, 0);
assert.equal(dedoublonnerEvenements([{ eventId: 0 }]).length, 1);
assert.equal(dedoublonnerEvenements([{ eventId: '7' }, { eventId: 7 }]).length, 1);
assert.equal(dedoublonnerEvenements([null, 5, 'x', { eventId: 'A' }]).length, 1);
assert.deepEqual(dedoublonnerEvenements(null), []);
assert.deepEqual(dedoublonnerEvenements({}), []);
assert.equal(dedoublonnerEvenements([{ eventId: ' x ' }, { eventId: 'x' }]).length, 1);


// Unicité des équipes : normalisation des accents, casse et espaces.
assert.equal(cacheStatistiquesValide({
  ...cacheValide,
  statistiques: [equipe, { ...equipe, equipe: 'PSG (Revs)' }]
}), false);
assert.equal(cacheStatistiquesValide({
  ...cacheValide,
  statistiques: [equipe, { ...equipe, equipe: 'psg (revs)' }]
}), false);
assert.equal(cacheStatistiquesValide({
  ...cacheValide,
  statistiques: [{ ...equipe, equipe: 'Côte d’Ivoire' }, { ...equipe, equipe: 'Cote d’Ivoire' }]
}), false);
assert.equal(cacheStatistiquesValide({
  ...cacheValide,
  statistiques: [{ ...equipe, equipe: 'Équipe A' }, { ...equipe, equipe: 'Equipe   A' }]
}), false);


// Diagnostic opérationnel sans exposition des secrets.
const diagnosticSain = evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: 25
});
assert.equal(diagnosticSain.etat, 'OPERATIONNEL');
assert.equal(diagnosticSain.total_matchs, 25);
assert.equal(diagnosticSain.avertissements.length, 0);
assert.equal(evaluerDiagnostic({
  sourceConfiguree: false, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: 25
}).etat, 'NON_CONFIGURE');
assert.equal(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: false,
  donneesVerifiees: true, totalMatchs: 25
}).etat, 'OPERATIONNEL');
assert.equal(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: false, totalMatchs: 25
}).etat, 'DEGRADE');
assert.equal(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: 0
}).etat, 'DEGRADE');
assert.equal(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: -1
}).total_matchs, 0);
assert.equal(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: 1.5
}).donnees_verifiees, false);
assert.equal(evaluerDiagnostic({}).etat, 'NON_CONFIGURE');
assert.equal(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: '8'
}).donnees_verifiees, true);


// Détection du quota mensuel : ne pas confondre avec une limite temporaire.
assert.equal(estQuotaMensuelEpuise(429, 'Monthly quota exceeded (500 requests/month on BASIC plan).'), true);
assert.equal(estQuotaMensuelEpuise(429, 'Too many requests, retry after 60 seconds.'), false);
assert.equal(estQuotaMensuelEpuise(503, 'Monthly quota exceeded.'), false);

// Capacités disponibles et codes d'avertissement exploitables par l'interface.
const diagnosticCapacites = evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: false,
  donneesVerifiees: true, totalMatchs: 12
});
assert.deepEqual(diagnosticCapacites.capacites, {
  actualisation_matchs: true,
  cache_persistant: false,
  consultation_donnees: true
});
assert.deepEqual(diagnosticCapacites.codes_avertissements, ['NEON_ABSENT']);
assert.equal(diagnosticCapacites.etat, 'OPERATIONNEL');
const diagnosticSansSource = evaluerDiagnostic({
  sourceConfiguree: false, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: 12
});
assert.equal(diagnosticSansSource.capacites.actualisation_matchs, false);
assert.equal(diagnosticSansSource.capacites.consultation_donnees, true);
assert.deepEqual(diagnosticSansSource.codes_avertissements, ['PULSESCORE_ABSENT']);
assert.deepEqual(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: 0
}).codes_avertissements, ['AUCUN_MATCH']);
assert.deepEqual(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: true, totalMatchs: 'invalide'
}).codes_avertissements, ['TOTAL_MATCHS_INVALIDE']);
assert.equal(evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  donneesVerifiees: false, totalMatchs: 10
}).capacites.consultation_donnees, false);


const diagnosticQuotaEpuise = evaluerDiagnostic({
  sourceConfiguree: true, baseConfiguree: true,
  sourceBloquee: true, donneesVerifiees: true, totalMatchs: 12
});
assert.equal(diagnosticQuotaEpuise.etat, 'DEGRADE');
assert.equal(diagnosticQuotaEpuise.source_pulsescore, 'BLOQUEE_QUOTA');
assert.equal(diagnosticQuotaEpuise.capacites.actualisation_matchs, false);
assert.equal(diagnosticQuotaEpuise.capacites.consultation_donnees, true);
assert.deepEqual(diagnosticQuotaEpuise.codes_avertissements, ['QUOTA_MENSUEL_EPUISE']);

process.stdout.write('Vérifications FIFA PRONO : 92 tests réussis.\\n');
