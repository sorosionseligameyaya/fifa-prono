'use strict';
const express = require('express');
const cors = require('cors');
const path = require('path');
const { Pool } = require('pg');
const crypto = require('node:crypto');
const historiqueFifa = require('./lib/historique-fifa');
const cacheStatistiquesValide = require('./lib/validation-statistiques');
const evaluerQualiteDonnees = require('./lib/evaluer-qualite-donnees');
const { normaliserNomEquipe, chercherEquipe } = require('./lib/recherche-equipe');
const validerEquipes = require('./lib/valider-equipes');
const evaluerAgeCache = require('./lib/evaluer-age-cache');
const planifierPagination = require('./lib/planifier-pagination');
const dedoublonnerEvenements = require('./lib/dedoublonner-evenements');
const evaluerDiagnostic = require('./lib/evaluer-diagnostic');
const estQuotaMensuelEpuise = require('./lib/quota-mensuel');
const { diagnostiquerOddsRelay, recupererMatchsFifa1xBet } = require('./lib/oddsrelay-fifa');
const normaliserCandidatsOddsRelay = require('./lib/normaliser-matchs-oddsrelay');
const { extraireChampionnat: extraireChampionnatFifa, extraireEquipes, identifierFifaEsport, estMatchFifaEsport, normaliserMatchFifa } = require('./lib/classifier-fifa-esport');

const app = express();
const PORT = process.env.PORT || 10000;

const poolNeon = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    })
  : null;
app.use(cors());
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));
// Diagnostic gratuit, sans modification des sources actives.
const diagnosticFixtureOdds = require('./lib/diagnostic-fixtureodds');
const lireRencontresFixtureOdds = require('./lib/rencontres-fixtureodds');
let cacheRencontresFixture = null;
let chargementRencontresFixture = null;
app.get('/api/rencontres-fixtureodds', async (req, res) => {
  if (cacheRencontresFixture && Date.now() - cacheRencontresFixture.date < 300000)
    return res.json(cacheRencontresFixture.data);
  if (!chargementRencontresFixture) {
    chargementRencontresFixture = lireRencontresFixtureOdds().then(async data => {
      try {
        await assurerTableHistoriqueFifa();
        const noms = [...new Set(data.rencontres.map(m => m.championnat))];
        const rows = noms.length && poolNeon ? (await poolNeon.query(
          'SELECT * FROM fifa_resultats_historiques WHERE championnat = ANY($1::text[]) AND statut = \'TERMINE\' ORDER BY date_match DESC', [noms]
        )).rows : [];
        if (noms.length && !poolNeon) data.analyses_indisponibles = true;
        const parLigue = new Map();
        for (const nom of noms) parLigue.set(nom, historiqueFifa.calculerStatistiques(rows.filter(r => r.championnat === nom)));
        data.rencontres = data.rencontres.map(m => {
          const stats = parLigue.get(m.championnat) || [];
          const trouver = nom => stats.find(s => historiqueFifa.normaliserNom(s.equipe) === historiqueFifa.normaliserNom(nom));
          const a = trouver(m.domicile), b = trouver(m.exterieur);
          const analyse = historiqueFifa.construireAnalyse(a,b,{championnat:m.championnat});
          return { ...m, analyse, etat_analyse: analyse ? 'HISTORIQUE_DISPONIBLE' : 'HISTORIQUE_INSUFFISANT' };
        });
      } catch (e) {
        data.analyses_indisponibles = true;
        data.avertissement_analyse = 'Archive Neon indisponible ; rencontres conservées sans analyse.';
      }
      cacheRencontresFixture = { date: Date.now(), data };
      return data;
    }).finally(() => { chargementRencontresFixture = null; });
  }
  try { res.json(await chargementRencontresFixture); }
  catch (e) { res.status(502).json({ erreur: e.message }); }
});
let cacheDiagnosticFixtureOdds = null;
let dateDiagnosticFixtureOdds = 0;
let requeteDiagnosticFixtureOdds = null;
app.get('/api/diagnostic-fixtureodds', async (req, res) => {
  if (cacheDiagnosticFixtureOdds && Date.now() - dateDiagnosticFixtureOdds < 300000) return res.json(cacheDiagnosticFixtureOdds);
  if (!requeteDiagnosticFixtureOdds) {
    requeteDiagnosticFixtureOdds = diagnosticFixtureOdds().then(data => {
      cacheDiagnosticFixtureOdds = data;
      dateDiagnosticFixtureOdds = Date.now();
      return data;
    }).finally(() => { requeteDiagnosticFixtureOdds = null; });
  }
  try { res.json(await requeteDiagnosticFixtureOdds); }
  catch { res.status(502).json({ erreur: 'Diagnostic indisponible' }); }
});

// =====================================
// FIFA PRONO V4.3.0
// =====================================

const API_BASE = 'https://api.pulsescore.net/api/onexbet';

const CATEGORIES = [
  'FIFA 23',
  'FC 24',
  'FC 25',
  'FC 26',
  'VOLTA',
  'Autres FIFA / EA FC'
];

const CACHE_MS = 45000;
const CACHE_MATCHS_TTL_MS = 2 * 60 * 1000;
const FIFA23_CACHE_TTL_MS = Math.max(
  60_000,
  Number(process.env.FIFA23_CACHE_TTL_MS) || 24 * 60 * 60 * 1000
);
const DELAI_API_MS = 5000;

const etat = {
  nom: 'FIFA PRONO',
  version: '4.7.1',
  source: process.env.ODDSRELAY_API_KEY ? 'OddsRelay / 1xBet' : 'PulseScore',
  quotaMensuelEpuise: false,
  quotaBloqueDepuis: null,
  cacheMatchsMisAJour: null,
  cacheMatchsPerime: false,
  pulseScore: {
    dernierStatutHttp: null,
    message: null,
    retryAfter: null,
    quotaLimite: null,
    quotaRestant: null,
    quotaReset: null,
    date: null
  },
  donneesVerifiees: false,
  matchsAnalyses: 0,
  totalSource: 0,
  dernierControle: null,
  derniereErreur: null
};

let matchs = [];
let dernierChargement = 0;
let dernierAppelAPI = 0;
let fileRequetesPulseScore = Promise.resolve();
let chargementEnCours = null;
let fifa23StatsRefreshEnCours = false;
let restaurationRuntime = Promise.resolve();

async function persisterEtatRuntime() {
  if (!poolNeon) return false;
  await poolNeon.query(`
    CREATE TABLE IF NOT EXISTS fifa_prono_runtime_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      donnees JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const donnees = {
    matchs,
    donneesVerifiees: etat.donneesVerifiees,
    totalSource: etat.totalSource,
    dernierControle: etat.dernierControle,
    derniereErreur: etat.derniereErreur,
    pulseScore: etat.pulseScore,
    quotaMensuelEpuise: etat.quotaMensuelEpuise,
    quotaBloqueDepuis: etat.quotaBloqueDepuis,
    cacheMatchsMisAJour: etat.cacheMatchsMisAJour
  };
  await poolNeon.query(
    `INSERT INTO fifa_prono_runtime_state (id, donnees, updated_at)
     VALUES (1, $1::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE
     SET donnees = EXCLUDED.donnees, updated_at = NOW()`,
    [JSON.stringify(donnees)]
  );
  return true;
}

async function restaurerEtatRuntime() {
  if (!poolNeon) return false;
  await poolNeon.query(`
    CREATE TABLE IF NOT EXISTS fifa_prono_runtime_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      donnees JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const resultat = await poolNeon.query(
    'SELECT donnees FROM fifa_prono_runtime_state WHERE id = 1'
  );
  if (!resultat.rows.length) return false;

  const donnees = resultat.rows[0].donnees || {};
  if (Array.isArray(donnees.matchs)) matchs = donnees.matchs;
  etat.donneesVerifiees = donnees.donneesVerifiees === true;
  etat.totalSource = Number(donnees.totalSource) || 0;
  etat.dernierControle = donnees.dernierControle || null;
  etat.derniereErreur = donnees.derniereErreur || null;
  etat.pulseScore = donnees.pulseScore && typeof donnees.pulseScore === 'object'
    ? donnees.pulseScore
    : etat.pulseScore;
  etat.quotaMensuelEpuise = donnees.quotaMensuelEpuise === true;
  etat.quotaBloqueDepuis = donnees.quotaBloqueDepuis || null;
  etat.cacheMatchsMisAJour = donnees.cacheMatchsMisAJour || null;

  const dateCache = Date.parse(etat.cacheMatchsMisAJour || '');
  const ageCache = Number.isFinite(dateCache) ? Date.now() - dateCache : Infinity;
  etat.cacheMatchsPerime = matchs.length === 0 || ageCache > CACHE_MATCHS_TTL_MS;
  if (etat.cacheMatchsPerime) etat.donneesVerifiees = false;
  if (Number.isFinite(ageCache) && ageCache >= 0) {
    dernierChargement = Math.max(0, Date.now() - ageCache);
  }
  return true;
}

// =====================================
// OUTILS
// =====================================

function attendre(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function texte(valeur) {
  return typeof valeur === 'string' ? valeur.trim() : '';
}

function premierTexte(...valeurs) {
  for (const valeur of valeurs) {
    if (typeof valeur === 'string' && valeur.trim()) {
      return valeur.trim();
    }
  }
  return '';
}

function extraireChampionnat(e) {
  return extraireChampionnatFifa(e);
}

function extraireEquipe(e, cote) {
  const equipes = extraireEquipes(e);
  return cote === 'domicile' ? equipes.domicile : equipes.exterieur;
}

// =====================================
// IDENTIFICATION STRICTE FIFA / EA FC
// =====================================

function identifierCategorie(e) {
  const identification = identifierFifaEsport(e);
  return {
    categorie: identification.categorie || 'Autres FIFA / EA FC',
    niveau: identification.reconnu ? 'EXPLICITE' : 'NON_IDENTIFIE',
    edition: identification.edition,
    format: identification.format
  };
}

// Les autres sports virtuels (Golden Race, etc.) sont volontairement exclus.
function estVirtuel(e) {
  return estMatchFifaEsport(e);
}

// =====================================
// NORMALISATION
// =====================================

function normaliserMatch(e) {
  return normaliserMatchFifa(e, 'PulseScore');
}

// =====================================
// APPEL PULSESCORE
// =====================================

function messageErreurPulseScore(reponse, statut) {
  if (typeof reponse === 'string' && reponse.trim()) return reponse.trim().slice(0, 300);
  if (reponse && typeof reponse === 'object') {
    const message = premierTexte(reponse.message, reponse.error, reponse.detail, reponse.description, reponse.error?.message, reponse.data?.message);
    if (message) return message.slice(0, 300);
  }
  return statut === 429
    ? 'Limitation PulseScore : quota ou fréquence de requêtes dépassé.'
    : 'Réponse HTTP ' + statut + ' de PulseScore.';
}

async function interrogerPulseScore(chemin) {
  await restaurationRuntime;
  if (etat.quotaMensuelEpuise) {
    throw new Error('Quota mensuel PulseScore épuisé : appel bloqué pour éviter de consommer de nouvelles requêtes.');
  }

  const key = process.env.PULSESCORE_API_KEY;

  if (!key) {
    throw new Error('Clé PulseScore absente.');
  }

  const execution = fileRequetesPulseScore.then(async () => {
    const attente = DELAI_API_MS -
      (Date.now() - dernierAppelAPI);

    if (attente > 0) {
      await attendre(attente);
    }

    dernierAppelAPI = Date.now();

    const response = await fetch(API_BASE + chemin, {
      method: 'GET',
      headers: {
        'X-Secret': key,
        'Accept': 'application/json'
      },
      signal: AbortSignal.timeout(20000)
    });

    let contenu;

    try {
      contenu = await response.json();
    } catch {
      contenu = null;
    }

    const metadonnees = {
      statut_http: response.status,
      succes: response.ok,
      reponse: contenu,
      retry_after: response.headers.get('retry-after'),
      quota_limite: response.headers.get('x-ratelimit-limit'),
      quota_restant: response.headers.get('x-ratelimit-remaining'),
      quota_reset: response.headers.get('x-ratelimit-reset')
    };

    etat.pulseScore = {
      dernierStatutHttp: metadonnees.statut_http,
      message: response.ok ? null : messageErreurPulseScore(contenu, response.status),
      retryAfter: metadonnees.retry_after,
      quotaLimite: metadonnees.quota_limite,
      quotaRestant: metadonnees.quota_restant,
      quotaReset: metadonnees.quota_reset,
      date: new Date().toISOString()
    };

    if (estQuotaMensuelEpuise(response.status, etat.pulseScore.message)) {
      etat.quotaMensuelEpuise = true;
      etat.quotaBloqueDepuis = etat.pulseScore.date;
      etat.derniereErreur = 'Quota mensuel PulseScore épuisé : source bloquée jusqu’à réactivation du quota.';
      try {
        await persisterEtatRuntime();
      } catch (erreurCache) {
        console.error('Impossible de sauvegarder le blocage PulseScore :', erreurCache.message);
      }
    }

    return metadonnees;
  });

  fileRequetesPulseScore = execution.then(
    () => undefined,
    () => undefined
  );

  return execution;
}

// =====================================
// RECUPERATION DES EVENEMENTS
// =====================================

async function recupererEvenements() {
  const resultat = await interrogerPulseScore(
    '/soccer/events?page=1&limit=100'
  );

  if (resultat.statut_http === 429) {
    const message = messageErreurPulseScore(resultat.reponse, 429);
    const attente = resultat.retry_after
      ? ' Réessai indiqué dans : ' + resultat.retry_after + '.'
      : '';
    throw new Error('PulseScore 429 : ' + message + attente);
  }

  if (!resultat.succes) {
    throw new Error('PulseScore : ' + messageErreurPulseScore(resultat.reponse, resultat.statut_http));
  }

  const data = resultat.reponse;

  if (!Array.isArray(data?.events)) {
    throw new Error('Réponse PulseScore non reconnue.');
  }

  return {
    totalSource: data.total ?? data.events.length,
    evenements: data.events
  };
}

// =====================================
// ACTUALISATION
// =====================================

async function actualiserMatchs(force = false) {
  if (chargementEnCours) {
    return chargementEnCours;
  }

  await restaurationRuntime;

  if (process.env.ODDSRELAY_API_KEY) {
    if (!force && matchs.length > 0 && Date.now() - dernierChargement < CACHE_MS) {
      etat.source = 'OddsRelay / événements FIFA détectés (sans cotes)';
      return matchs;
    }
    chargementEnCours = (async () => {
      try {
        const diagnostic = await obtenirDiagnosticOddsRelay();
        matchs = normaliserCandidatsOddsRelay(diagnostic.candidatsFifa || []);
        etat.source = 'OddsRelay / événements FIFA détectés (sans cotes)';
        etat.donneesVerifiees = matchs.length > 0;
        etat.matchsAnalyses = matchs.length;
        etat.totalSource = Number(diagnostic.evenementsScannes) || 0;
        etat.dernierControle = new Date().toISOString();
        etat.cacheMatchsMisAJour = etat.dernierControle;
        etat.cacheMatchsPerime = false;
        etat.oddsRelay = {
          etat: diagnostic.etat || 'DIAGNOSTIC_TERMINE',
          appelsPayants: 0,
          coutTotal: 0,
          matchsDecouverts: matchs.length,
          couvertureCotesVerifiee: false,
          regionsInspectees: diagnostic.regionsInspectees || []
        };
        etat.derniereErreur = matchs.length ? null :
          'Aucun événement FIFA / EA FC confirmé dans le catalogue consulté. Aucun appel payant effectué.';
        dernierChargement = Date.now();
        try { await persisterEtatRuntime(); }
        catch (erreurCache) { console.error('Sauvegarde des événements FIFA impossible :', erreurCache.message); }
        console.log('FIFA PRONO V4.7.1 : ' + matchs.length + ' événements FIFA détectés sans cotes payantes.');
        return matchs;
      } catch (error) {
        etat.derniereErreur = error.message;
        console.error('Découverte OddsRelay :', error.message);
        throw error;
      } finally { chargementEnCours = null; }
    })();
    return chargementEnCours;
  }

  if (etat.quotaMensuelEpuise) {
    const dateCache = Date.parse(etat.cacheMatchsMisAJour || '');
    const cacheRecent = matchs.length > 0 && Number.isFinite(dateCache) &&
      Date.now() - dateCache <= CACHE_MATCHS_TTL_MS;
    etat.cacheMatchsPerime = !cacheRecent;
    if (cacheRecent) return matchs;
    etat.donneesVerifiees = false;
    throw new Error('Quota mensuel PulseScore épuisé. Aucun cache de matchs assez récent : actualisation bloquée sans inventer de données.');
  }

  if (
    !force &&
    matchs.length > 0 &&
    Date.now() - dernierChargement < CACHE_MS
  ) {
    return matchs;
  }

  chargementEnCours = (async () => {
    try {
      const resultat = await recupererEvenements();

      const virtuels = resultat.evenements
        .filter(estVirtuel)
        .map(normaliserMatch)
        .filter(Boolean);

      const uniques = new Map();

      for (const match of virtuels) {
        if (match.id) {
          uniques.set(match.id, match);
        }
      }

      matchs = Array.from(uniques.values());

      etat.donneesVerifiees = matchs.length > 0;
      etat.matchsAnalyses = matchs.length;
      etat.totalSource = resultat.totalSource;
      etat.dernierControle = new Date().toISOString();
      etat.cacheMatchsMisAJour = etat.dernierControle;
      etat.cacheMatchsPerime = false;
      etat.derniereErreur = matchs.length > 0
        ? null
        : 'Aucun match virtuel exploitable reçu : données non validées.';

      dernierChargement = Date.now();
      try {
        await persisterEtatRuntime();
      } catch (erreurCache) {
        console.error('Impossible de sauvegarder le cache des matchs :', erreurCache.message);
      }

      console.log(
        'FIFA PRONO V4.7.1 : ' +
        matchs.length +
        ' matchs virtuels récupérés.'
      );

      return matchs;

    } catch (error) {
      etat.derniereErreur = error.message;

      console.error(
        'Erreur PulseScore :',
        error.message
      );

      throw error;

    } finally {
      chargementEnCours = null;
    }
  })();

  return chargementEnCours;
}

// =====================================
// ACCUEIL
// =====================================
app.get('/api/diagnostic-db', async (req, res) => {
  if (!poolNeon) {
    return res.status(503).json({
      succes: false,
      base_de_donnees: 'NON_CONFIGUREE',
      erreur: 'La variable DATABASE_URL est absente.'
    });
  }

  try {
    const resultat = await poolNeon.query('SELECT NOW() AS heure_serveur');

    await poolNeon.query(`
      CREATE TABLE IF NOT EXISTS fifa23_cache (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        donnees JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    res.json({
      succes: true,
      base_de_donnees: 'CONNECTEE',
      fournisseur: 'Neon PostgreSQL',
      table_cache: 'PRETE',
      heure_serveur: resultat.rows[0].heure_serveur
    });
  } catch (error) {
    res.status(503).json({
      succes: false,
      base_de_donnees: 'ERREUR',
      erreur: error.message
    });
  }
});
app.get('/', (req, res) => {
  res.sendFile(
    path.join(__dirname, 'public', 'index.html')
  );
});

// =====================================
// SANTE
// =====================================

// DEVIS ODDSRELAY — uniquement des requêtes quote=true, jamais de cotes payantes
let devisOddsRelayEnCours = null;
let dernierDevisOddsRelay = null;
let dernierDevisOddsRelayAt = 0;
app.get('/api/diagnostic-oddsrelay-devis', async (req, res) => {
  if (!process.env.ODDSRELAY_API_KEY) {
    return res.json({ succes: true, etat: 'CLE_ABSENTE', message: 'Clé OddsRelay absente.' });
  }
  if (dernierDevisOddsRelay && Date.now() - dernierDevisOddsRelayAt < 10 * 60 * 1000) {
    return res.json({ succes: true, cache: true, ...dernierDevisOddsRelay });
  }
  if (!devisOddsRelayEnCours) {
    devisOddsRelayEnCours = recupererMatchsFifa1xBet(process.env.ODDSRELAY_API_KEY, fetch, {
      regions: ['ci', 'global'],
      autoriserAppelsPayants: false
    }).then(resultat => {
      dernierDevisOddsRelay = resultat;
      dernierDevisOddsRelayAt = Date.now();
      etat.oddsRelay = {
        ...(etat.oddsRelay || {}),
        etat: resultat.etat,
        appelsPayants: 0,
        coutTotal: 0,
        coutEstimeTotal: resultat.coutEstimeTotal,
        devisRegions: resultat.devisRegions
      };
      return resultat;
    }).finally(() => { devisOddsRelayEnCours = null; });
  }
  try {
    return res.json({ succes: true, cache: false, ...await devisOddsRelayEnCours });
  } catch (erreur) {
    console.error('Devis OddsRelay :', erreur.message);
    return res.status(erreur.status || 502).json({
      succes: false, etat: 'ERREUR_DEVIS', erreur: erreur.message
    });
  }
});

// DIAGNOSTIC ODDSRELAY — découverte gratuite, sans appel de cotes payantes
let diagnosticOddsRelayEnCours = null;
let dernierDiagnosticOddsRelay = null;
let dernierDiagnosticOddsRelayAt = 0;

async function obtenirDiagnosticOddsRelay() {
  const dureeCache = 5 * 60 * 1000;
  if (dernierDiagnosticOddsRelay && Date.now() - dernierDiagnosticOddsRelayAt < dureeCache) {
    return dernierDiagnosticOddsRelay;
  }
  if (!diagnosticOddsRelayEnCours) {
    diagnosticOddsRelayEnCours = diagnostiquerOddsRelay(process.env.ODDSRELAY_API_KEY)
      .then(resultat => {
        dernierDiagnosticOddsRelay = resultat;
        dernierDiagnosticOddsRelayAt = Date.now();
        return resultat;
      })
      .finally(() => { diagnosticOddsRelayEnCours = null; });
  }
  return diagnosticOddsRelayEnCours;
}

app.get('/api/diagnostic-oddsrelay', async (req, res) => {
  if (!process.env.ODDSRELAY_API_KEY) {
    return res.json({
      succes: true,
      source: 'OddsRelay',
      configuree: false,
      etat: 'CLE_ABSENTE',
      message: 'Ajoutez ODDSRELAY_API_KEY dans Render pour lancer le diagnostic.'
    });
  }

  try {
    const cache = Boolean(dernierDiagnosticOddsRelay &&
      Date.now() - dernierDiagnosticOddsRelayAt < 5 * 60 * 1000);
    const resultat = await obtenirDiagnosticOddsRelay();
    return res.json({ succes: true, source: 'OddsRelay', cache, ...resultat });
  } catch (erreur) {
    console.error('Diagnostic OddsRelay :', erreur.message);
    return res.status(erreur.status || 502).json({
      succes: false,
      source: 'OddsRelay',
      etat: 'ERREUR_SOURCE',
      erreur: erreur.message
    });
  }
});

app.get('/health', (req, res) => {
  res.json({
    succes: true,
    serveur: 'ACTIF',
    version: etat.version,
    date: new Date().toISOString()
  });
});

// =====================================
// DIAGNOSTIC DE DISPONIBILITE
// =====================================

app.get('/api/diagnostic', async (req, res) => {
  await restaurationRuntime;
  const diagnostic = evaluerDiagnostic({
    sourceConfiguree: Boolean(process.env.ODDSRELAY_API_KEY || process.env.PULSESCORE_API_KEY),
    sourceBloquee: etat.quotaMensuelEpuise && !process.env.ODDSRELAY_API_KEY,
    baseConfiguree: Boolean(process.env.DATABASE_URL),
    donneesVerifiees: etat.donneesVerifiees,
    totalMatchs: matchs.length
  });

  // Ce diagnostic expose uniquement des états de configuration,
  // jamais les clés API, URLs privées ou chaînes de connexion.
  res.json({
    succes: true,
    projet: etat.nom,
    version: etat.version,
    date: new Date().toISOString(),
    pulseScore: { ...etat.pulseScore },
    quota_mensuel_epuise: etat.quotaMensuelEpuise,
    quota_bloque_depuis: etat.quotaBloqueDepuis,
    cache_matchs_perime: etat.cacheMatchsPerime,
    cache_matchs_mis_a_jour: etat.cacheMatchsMisAJour,
    derniere_erreur_source: etat.derniereErreur,
    ...diagnostic
  });
});

// =====================================
// STATUT
// =====================================

app.get('/api/statut', async (req, res) => {
  await restaurationRuntime;
  res.json({
    succes: true,
    projet: etat.nom,
    version: etat.version,
    source: etat.source,

    source_configuree: Boolean(process.env.ODDSRELAY_API_KEY || process.env.PULSESCORE_API_KEY),
    oddsrelay_configuree: Boolean(process.env.ODDSRELAY_API_KEY),
    source_active: etat.source,
    oddsrelay: etat.oddsRelay || null,
    quota_mensuel_epuise: etat.quotaMensuelEpuise,
    quota_bloque_depuis: etat.quotaBloqueDepuis,
    cache_matchs_perime: etat.cacheMatchsPerime,
    cache_matchs_mis_a_jour: etat.cacheMatchsMisAJour,

    donnees_verifiees: etat.donneesVerifiees,
    total_matchs: matchs.length,
    total_source: etat.totalSource,

    dernier_controle: etat.dernierControle,
    derniere_erreur: etat.derniereErreur,
    pulseScore: { ...etat.pulseScore },

    categories: CATEGORIES
  });
});

// =====================================
// CATEGORIES ET COMPTEURS
// =====================================

app.get('/api/categories', (req, res) => {
  const compteurs = {};

  for (const categorie of CATEGORIES) {
    compteurs[categorie] = matchs.filter(
      m => m.categorie === categorie
    ).length;
  }

  res.json({
    succes: true,
    categories: CATEGORIES,
    compteurs
  });
});

// =====================================
// MATCHS
// =====================================

app.get('/api/matchs', async (req, res) => {
  try {
    await actualiserMatchs();

    const categorie = texte(req.query.categorie);

    let liste = matchs;

    if (categorie) {
      liste = liste.filter(
        m => m.categorie.toLowerCase() ===
          categorie.toLowerCase()
      );
    }

    res.json({
      succes: true,
      version: etat.version,
      source: etat.source,
      oddsrelay_configuree: Boolean(process.env.ODDSRELAY_API_KEY),
      oddsrelay: etat.oddsRelay || null,
      cache_secours: etat.quotaMensuelEpuise && !etat.cacheMatchsPerime && etat.source !== 'OddsRelay / 1xBet',
      cache_perime: etat.cacheMatchsPerime,
      cache_mis_a_jour: etat.cacheMatchsMisAJour,
      quota_mensuel_epuise: etat.quotaMensuelEpuise,
      total: liste.length,
      total_virtuels: matchs.length,
      matchs: liste,
      dernier_controle: etat.dernierControle
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      total: etat.cacheMatchsPerime ? 0 : matchs.length,
      matchs: etat.cacheMatchsPerime ? [] : matchs,
      cache_archive_disponible: matchs.length > 0,
      cache_perime: etat.cacheMatchsPerime,
      quota_mensuel_epuise: etat.quotaMensuelEpuise,
      erreur: error.message
    });
  }
});

// =====================================
// DIAGNOSTIC DES FORMATS
// =====================================

app.get('/api/diagnostic-formats', async (req, res) => {
  try {
    await actualiserMatchs();

    const compteurs = {};

    for (const categorie of CATEGORIES) {
      compteurs[categorie] = matchs.filter(
        m => m.categorie === categorie
      ).length;
    }

    const nonIdentifies = matchs.filter(
      m => m.identification_format === 'NON_IDENTIFIE'
    );

    res.json({
      succes: true,
      version: etat.version,
      total_matchs: matchs.length,
      compteurs,
      total_formats_non_identifies: nonIdentifies.length,
      exemples_non_identifies: nonIdentifies.slice(0, 20),
      remarque:
        'Un format est classé uniquement si une indication explicite existe dans les données reçues.'
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});
app.get('/api/etat-cache-fifa23', async (req, res) => {
  if (!poolNeon) {
    return res.status(503).json({
      succes: false,
      cache: 'INDISPONIBLE',
      erreur: 'La variable DATABASE_URL est absente.'
    });
  }

  try {
    await poolNeon.query(`
      CREATE TABLE IF NOT EXISTS fifa23_cache (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        donnees JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const resultat = await poolNeon.query(
      `SELECT
         donnees->>'total_equipes' AS total_equipes,
         donnees->>'total_matchs_exploites' AS total_matchs,
         updated_at
       FROM fifa23_cache
       WHERE id = 1`
    );

    if (resultat.rows.length === 0) {
      return res.json({
        succes: true,
        cache: 'VIDE',
        message: 'Aucune statistique enregistrée.'
      });
    }

    res.json({
      succes: true,
      cache: 'REMPLI',
      ...resultat.rows[0]
    });
  } catch (error) {
    res.status(500).json({
      succes: false,
      erreur: error.message
    });
  }
});
// =====================================
// ACTUALISATION MANUELLE
// =====================================

app.get('/api/actualiser', async (req, res) => {
  try {
    await actualiserMatchs(true);

    res.json({
      succes: true,
      message: String(etat.source || '').startsWith('OddsRelay')
        ? 'Événements FIFA détectés depuis le catalogue OddsRelay. Aucune cote payante téléchargée.'
        : etat.quotaMensuelEpuise
          ? 'Cache Neon récent chargé. Aucun nouvel appel PulseScore n’a été effectué.'
          : 'Matchs actualisés depuis PulseScore.',
      source: String(etat.source || '').startsWith('OddsRelay')
        ? etat.source
        : etat.quotaMensuelEpuise ? 'Neon PostgreSQL (cache de secours)' : 'PulseScore',
      cache_secours: etat.quotaMensuelEpuise && !etat.cacheMatchsPerime,
      cache_perime: etat.cacheMatchsPerime,
      cache_mis_a_jour: etat.cacheMatchsMisAJour,
      quota_mensuel_epuise: etat.quotaMensuelEpuise,
      total: etat.cacheMatchsPerime ? 0 : matchs.length,
      matchs: etat.cacheMatchsPerime ? [] : matchs
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message,
      total: etat.cacheMatchsPerime ? 0 : matchs.length,
      matchs: etat.cacheMatchsPerime ? [] : matchs,
      cache_archive_disponible: matchs.length > 0,
      cache_perime: etat.cacheMatchsPerime,
      quota_mensuel_epuise: etat.quotaMensuelEpuise
    });
  }
});

// =====================================
// PRONOSTICS
// =====================================

app.get('/api/pronostics', (req, res) => {
  res.json({
    succes: true,
    version: etat.version,
    total: 0,
    pronostics: [],
    message:
      'En attente de résultats historiques vérifiés.'
  });
});

// =====================================
// ANALYSES
// =====================================

app.get('/api/analyses', (req, res) => {
  res.json({
    succes: true,
    version: etat.version,
    total: 0,
    analyses: [],
    message:
      'Analyses en attente de données historiques vérifiées.'
  });
});

// =====================================
// HISTORIQUE
// =====================================

app.get('/api/historique', (req, res) => {
  res.json({
    succes: true,
    total: 0,
    gagnes: 0,
    perdus: 0,
    en_attente: 0,
    historique: [],
    message:
      'Aucun pronostic vérifié enregistré.'
  });
});

// =====================================
// DIAGNOSTIC PULSESCORE
// =====================================

app.get('/api/diagnostic-pulsescore', async (req, res) => {
  try {
    const resultat = await recupererEvenements();

    const virtuels = resultat.evenements
      .filter(estVirtuel)
      .map(normaliserMatch)
      .filter(Boolean);

    res.json({
      succes: true,
      diagnostic: 'PulseScore FIFA PRONO V3',
      statut_http: 200,
      total_source: resultat.totalSource,
      evenements_recus: resultat.evenements.length,
      matchs_virtuels_detectes: virtuels.length,
      exemples: virtuels.slice(0, 20),
      categories: CATEGORIES
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      diagnostic: 'PulseScore FIFA PRONO V3',
      erreur: error.message
    });
  }
});

// =====================================
// DIAGNOSTIC PREMATCH ET RESULTATS
// =====================================

app.get('/api/diagnostic-evenement/:id', async (req, res) => {
  try {
    const id = String(req.params.id);

    if (!/^\d+$/.test(id)) {
      return res.status(400).json({
        succes: false,
        erreur: 'Identifiant invalide.'
      });
    }

    const prematch = await interrogerPulseScore(
      '/soccer/events/' + encodeURIComponent(id)
    );

    const resultats = await interrogerPulseScore(
      '/results/events/' + encodeURIComponent(id)
    );

    res.json({
      succes: true,
      id: id,
      diagnostic: 'Comparaison PulseScore',
      prematch: prematch,
      resultats: resultats
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

// =====================================
// DIAGNOSTIC DES RESULTATS GENERAUX
// =====================================

app.get('/api/diagnostic-resultats', async (req, res) => {
  try {
    const resultat = await interrogerPulseScore(
      '/results?sport=soccer&page=1&limit=100'
    );

    const contenu = resultat.reponse;
    const donnees = contenu?.results;

    res.json({
      succes: resultat.succes,
      diagnostic: 'Résultats généraux PulseScore',
      statut_http: resultat.statut_http,
      total: contenu?.total ?? null,
      nombre_donnees: Array.isArray(donnees)
        ? donnees.length
        : null,
      reponse: contenu
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

// =====================================
// DIAGNOSTIC HISTORIQUE FIFA 23
// =====================================

app.get('/api/diagnostic-fifa23', async (req, res) => {
  try {
    const resultat = await interrogerPulseScore(
      '/results?sport=soccer&league=2498899&page=1&limit=20'
    );

    const contenu = resultat.reponse;
    const donnees = contenu?.results;

    res.json({
      succes: resultat.succes,
      diagnostic: 'Historique FIFA 23',
      statut_http: resultat.statut_http,
      total: contenu?.total ?? null,
      page: contenu?.page ?? null,
      nombre_donnees: Array.isArray(donnees)
        ? donnees.length
        : 0,
      matchs: Array.isArray(donnees) ? donnees : [],
      erreur: resultat.succes ? null : contenu
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

app.get('/api/diagnostic-ligues-resultats', async (req, res) => {
  try {
    const resultat = await interrogerPulseScore(
      '/results/leagues?sport=soccer'
    );

    res.json({
      succes: resultat.succes,
      statut_http: resultat.statut_http,
      reponse: resultat.reponse
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

// =====================================
// RECHERCHE AUTOMATIQUE DES LIGUES FIFA
// =====================================

app.get('/api/recherche-ligues-fifa', async (req, res) => {
  try {
    const premier = await interrogerPulseScore(
      '/results/leagues?sport=soccer&page=1&limit=50'
    );

    if (!premier.succes) {
      return res.status(502).json({
        succes: false,
        erreur: premier.reponse
      });
    }

    const contenu = premier.reponse;
    const totalPagesAnnoncees = Math.max(1, Number(contenu?.totalPages) || 1);
    // Recherche de diagnostic plafonnée à 5 pages pour protéger le quota
    // PulseScore : cet endpoint n'est pas nécessaire au chargement normal.
    const MAX_PAGES_RECHERCHE_LIGUES = 5;
    const totalPages = Math.min(
      totalPagesAnnoncees,
      MAX_PAGES_RECHERCHE_LIGUES
    );
    const toutesLesLigues = Array.isArray(contenu?.leagues)
      ? [...contenu.leagues]
      : [];

    for (let page = 2; page <= totalPages; page++) {
      const resultat = await interrogerPulseScore(
        `/results/leagues?sport=soccer&page=${page}&limit=50`
      );

      if (resultat.succes && Array.isArray(resultat.reponse?.leagues)) {
        toutesLesLigues.push(...resultat.reponse.leagues);
      }
    }

    const motsCles = /fifa|e.?football|e.?soccer|esoccer|virtual|volta|fc\s?2[3-6]/i;

    const liguesFifa = toutesLesLigues.filter(ligue =>
      motsCles.test(ligue.name || '')
    );

    res.json({
      succes: true,
      diagnostic: 'Recherche automatique des ligues FIFA',
      pages_parcourues: totalPages,
      pages_annoncees: totalPagesAnnoncees,
      archive_complete: totalPages >= totalPagesAnnoncees,
      total_ligues: toutesLesLigues.length,
      ligues_detectees: liguesFifa.length,
      ligues: liguesFifa
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

app.get('/api/diagnostic-fifa23-final', async (req, res) => {
  try {
    const ligue = encodeURIComponent('FIFA 23. Volta daily league');

    const resultat = await interrogerPulseScore(
      `/results?sport=soccer&league=${ligue}&page=1&limit=20`
    );

    const contenu = resultat.reponse;
    const donnees = contenu?.results;

    res.json({
      succes: resultat.succes,
      diagnostic: 'Résultats FIFA 23',
      statut_http: resultat.statut_http,
      total: contenu?.total ?? null,
      nombre_donnees: Array.isArray(donnees) ? donnees.length : 0,
      matchs: Array.isArray(donnees) ? donnees : [],
      erreur: resultat.succes ? null : contenu
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

// =====================================
// VERIFICATION RESULTAT FINAL FIFA 23
// =====================================

app.get('/api/test-resultat-final-fifa23', async (req, res) => {
  try {
    const resultat = await interrogerPulseScore(
      '/results/events/776558541'
    );

    res.json({
      succes: resultat.succes,
      diagnostic: 'Vérification résultat final FIFA 23',
      statut_http: resultat.statut_http,
      evenement: resultat.reponse,
      erreur: resultat.succes ? null : resultat.reponse
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

app.get('/api/test-statut-fifa23', async (req, res) => {
  try {
    const resultat = await interrogerPulseScore(
      '/results/events/776629907'
    );

    res.json({
      succes: resultat.succes,
      statut_http: resultat.statut_http,
      diagnostic: 'Statut événement FIFA 23',
      evenement: resultat.reponse?.data ?? null
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

app.get('/api/test-anciens-fifa23', async (req, res) => {
  try {
    const resultat = await interrogerPulseScore(
      '/results?sport=soccer&league=FIFA%2023.%20Volta%20daily%20league&page=5&limit=20'
    );

    const donnees = resultat.reponse?.results || [];

    res.json({
      succes: resultat.succes,
      statut_http: resultat.statut_http,
      diagnostic: 'Anciens événements FIFA 23',
      total: resultat.reponse?.total ?? null,
      page: resultat.reponse?.page ?? null,
      nombre: donnees.length,
      matchs: donnees
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

// =====================================
// HISTORIQUE ET STATISTIQUES FIFA 23
// =====================================

app.get('/api/statistiques-fifa23', async (req, res) => {
  let cachePerime = null;
  let stockageCacheDisponible = Boolean(poolNeon);
  let avertissementStockageCache = null;

  // Le validateur partagé est couvert par des tests unitaires.


  const servirCachePerime = () => {
    if (!cachePerime || !cacheStatistiquesValide(cachePerime.donnees)) return false;
    const evaluationAge = evaluerAgeCache(cachePerime.updated_at, Date.now(), FIFA23_CACHE_TTL_MS);
    if (!evaluationAge.valide) return false;
    const age = evaluationAge.age_ms;

    res.set('Warning', '110 - "Réponse historique : cache périmé"');
    res.json({
      ...cachePerime.donnees,
      source_cache: 'Neon PostgreSQL',
      age_cache_ms: age,
      cache_frais: false,
      cache_perime_utilise: true,
      avertissement_cache:
        'PulseScore est temporairement indisponible. Les statistiques affichées proviennent du dernier cache enregistré et peuvent être anciennes.'
    });
    return true;
  };

  try {

    if (stockageCacheDisponible) {
      try {
        // Le cache est facultatif : une panne Neon ne doit pas bloquer
        // la récupération directe des statistiques depuis PulseScore.
        await poolNeon.query(`
          CREATE TABLE IF NOT EXISTS fifa23_cache (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            donnees JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);

        const cache = await poolNeon.query(
          'SELECT donnees, updated_at FROM fifa23_cache WHERE id = 1'
        );

        if (cache.rows.length > 0) {
          if (cacheStatistiquesValide(cache.rows[0].donnees)) {
            cachePerime = cache.rows[0];
          } else {
            console.warn('Cache FIFA 23 ignoré : structure ou valeurs statistiques invalides.');
          }
          const evaluationAge = evaluerAgeCache(
            cache.rows[0].updated_at,
            Date.now(),
            FIFA23_CACHE_TTL_MS
          );
          const ageCacheMs = evaluationAge.age_ms;

          if (cachePerime && evaluationAge.valide && evaluationAge.frais) {
            return res.json({
              ...cache.rows[0].donnees,
              source_cache: 'Neon PostgreSQL',
              age_cache_ms: ageCacheMs,
              cache_frais: true
            });
          }

          console.log('Cache FIFA 23 expiré : actualisation des statistiques.');
        }
      } catch (error) {
        stockageCacheDisponible = false;
        avertissementStockageCache =
          'Neon PostgreSQL est indisponible : les statistiques seront récupérées sans cache.';
        console.error('Lecture du cache FIFA 23 impossible :', error.message);
      }
    }

    // Si le quota PulseScore est épuisé, ne jamais tenter une nouvelle
    // requête réseau. Utiliser le dernier cache valide avec un avertissement
    // de fraîcheur, même s'il dépasse le TTL normal.
    if (etat.quotaMensuelEpuise) {
      if (servirCachePerime()) return;
      return res.status(503).json({
        succes: false,
        erreur: 'Quota PulseScore épuisé et aucune archive statistique en cache. Analyse indisponible sans données fiables.',
        code: 'QUOTA_EPUISE_SANS_CACHE'
      });
    }

    // Une seule actualisation de l'archive à la fois : les requêtes
    // concurrentes attendent puis relisent le cache au lieu de rappeler
    // PulseScore et de consommer inutilement le quota mensuel.
    const debutAttenteActualisation = Date.now();
    while (fifa23StatsRefreshEnCours) {
      if (Date.now() - debutAttenteActualisation >= 90000) {
        res.set('Retry-After', '15');
        return res.status(503).json({
          succes: false,
          erreur: 'Une actualisation des statistiques est toujours en cours. Réessaie dans quelques instants.',
          code: 'ACTUALISATION_DEJA_EN_COURS'
        });
      }
      await attendre(250);
    }

    fifa23StatsRefreshEnCours = true;
    try {
      if (stockageCacheDisponible) {
        try {
          const cacheApresAttente = await poolNeon.query(
            'SELECT donnees, updated_at FROM fifa23_cache WHERE id = 1'
          );
          if (cacheApresAttente.rows.length > 0) {
            if (cacheStatistiquesValide(cacheApresAttente.rows[0].donnees)) {
              cachePerime = cacheApresAttente.rows[0];
            } else {
              cachePerime = null;
              console.warn('Cache FIFA 23 ignoré après attente : données invalides.');
            }
            const evaluationAge = evaluerAgeCache(
              cacheApresAttente.rows[0].updated_at,
              Date.now(),
              FIFA23_CACHE_TTL_MS
            );
            const age = evaluationAge.age_ms;
            if (cachePerime && evaluationAge.valide && evaluationAge.frais) {
              return res.json({
                ...cacheApresAttente.rows[0].donnees,
                source_cache: 'Neon PostgreSQL',
                age_cache_ms: age,
                cache_frais: true
              });
            }
          }
        } catch (error) {
          stockageCacheDisponible = false;
          avertissementStockageCache =
            'Neon PostgreSQL est indisponible : actualisation sans cache.';
          console.error('Relecture du cache FIFA 23 impossible :', error.message);
        }
      }

const nomLigue = encodeURIComponent(
  'FIFA 23. Volta daily league'
);

const limite = 20;

const premierePage = await interrogerPulseScore(
  `/results?sport=soccer&league=${nomLigue}&page=1&limit=${limite}`
);

if (!premierePage.succes) {
  if (servirCachePerime()) return;
  return res.status(502).json({
    succes: false,
    erreur: 'Échec de récupération de la première page.',
    details: premierePage.reponse
  });
}

const contenu = premierePage.reponse;

if (!Array.isArray(contenu?.results)) {
  if (servirCachePerime()) return;
  return res.status(502).json({
    succes: false,
    erreur: 'Format de réponse PulseScore invalide.'
  });
}

// Garde-fou : 12 pages maximum par actualisation pour maîtriser
// le quota PulseScore. Le calcul est isolé et couvert par des tests.
const MAX_PAGES_PAR_ACTUALISATION = 12;
const planPagination = planifierPagination(
  contenu,
  limite,
  MAX_PAGES_PAR_ACTUALISATION
);
const totalAnnonce = planPagination.total_annonce;
const totalPagesAnnoncees = planPagination.pages_annoncees;
const totalPages = planPagination.pages_a_lire;
const archiveComplete = planPagination.archive_complete;

let evenements = [...contenu.results];
const pagesRecues = [1];

for (let page = 2; page <= totalPages; page++) {
  const resultat = await interrogerPulseScore(
    `/results?sport=soccer&league=${nomLigue}&page=${page}&limit=${limite}`
  );

  if (
    !resultat.succes ||
    !Array.isArray(resultat.reponse?.results)
  ) {
    if (servirCachePerime()) return;
    return res.status(502).json({
      succes: false,
      erreur: 'Une page de résultats n’a pas pu être récupérée.',
      page_en_echec: page,
      pages_recues: pagesRecues,
      evenements_recus: evenements.length,
      total_annonce: totalAnnonce
    });
  }

  evenements.push(...resultat.reponse.results);
  pagesRecues.push(page);
}

const filtres = evenements.filter(e => {
  if (
    !e ||
    e.isVirtual !== true ||
    e.format?.kind !== 'esports' ||
    e.league !== 'FIFA 23. Volta daily league' ||
    typeof e.home !== 'string' ||
    !e.home.trim() ||
    typeof e.away !== 'string' ||
    !e.away.trim() ||
    !/^\d+$/.test(String(e.score?.home)) ||
    !/^\d+$/.test(String(e.score?.away))
  ) return false;

  const butsDomicile = Number(e.score.home);
  const butsExterieur = Number(e.score.away);
  return Number.isSafeInteger(butsDomicile) &&
    Number.isSafeInteger(butsExterieur);
});

const matchsHistoriques = dedoublonnerEvenements(filtres);

// Ne jamais remplacer un cache exploitable par une archive vide ou invalide.
if (matchsHistoriques.length === 0) {
  if (servirCachePerime()) return;
  return res.status(502).json({
    succes: false,
    erreur: 'Aucun match historique exploitable reçu. Le cache existant est conservé.'
  });
}

const equipes = {};

function creerEquipe(nom) {
  if (!nom) return null;

  if (!equipes[nom]) {
    equipes[nom] = {
      equipe: nom,
      matchs: 0,
      victoires: 0,
      nuls: 0,
      defaites: 0,
      buts_marques: 0,
      buts_encaisses: 0,
      plus_de_1_5: 0,
      plus_de_2_5: 0,
      btts_oui: 0
    };
  }

  return equipes[nom];
}

for (const match of matchsHistoriques) {
  const domicile = match.home;
  const exterieur = match.away;
  const butsDomicile = Number(match.score.home);
  const butsExterieur = Number(match.score.away);

  const equipeDomicile = creerEquipe(domicile);
  const equipeExterieure = creerEquipe(exterieur);

  if (!equipeDomicile || !equipeExterieure) continue;

  equipeDomicile.matchs++;
  equipeExterieure.matchs++;

  equipeDomicile.buts_marques += butsDomicile;
  equipeDomicile.buts_encaisses += butsExterieur;

  equipeExterieure.buts_marques += butsExterieur;
  equipeExterieure.buts_encaisses += butsDomicile;

  if (butsDomicile > butsExterieur) {
    equipeDomicile.victoires++;
    equipeExterieure.defaites++;
  } else if (butsDomicile < butsExterieur) {
    equipeExterieure.victoires++;
    equipeDomicile.defaites++;
  } else {
    equipeDomicile.nuls++;
    equipeExterieure.nuls++;
  }

  const totalButs = butsDomicile + butsExterieur;

  if (totalButs >= 2) {
    equipeDomicile.plus_de_1_5++;
    equipeExterieure.plus_de_1_5++;
  }

  if (totalButs >= 3) {
    equipeDomicile.plus_de_2_5++;
    equipeExterieure.plus_de_2_5++;
  }

  if (butsDomicile > 0 && butsExterieur > 0) {
    equipeDomicile.btts_oui++;
    equipeExterieure.btts_oui++;
  }
}

const statistiques = Object.values(equipes).map(e => ({
  ...e,
  moyenne_buts_marques: Number(
    (e.buts_marques / e.matchs).toFixed(2)
  ),
  moyenne_buts_encaisses: Number(
    (e.buts_encaisses / e.matchs).toFixed(2)
  ),
  taux_victoires: Number(
    (100 * e.victoires / e.matchs).toFixed(1)
  ),
  taux_plus_de_1_5: Number(
    (100 * e.plus_de_1_5 / e.matchs).toFixed(1)
  ),
  taux_plus_de_2_5: Number(
    (100 * e.plus_de_2_5 / e.matchs).toFixed(1)
  ),
  taux_btts: Number(
    (100 * e.btts_oui / e.matchs).toFixed(1)
  )
}));

const donneesStatistiques = {
  succes: true,
  diagnostic: 'Statistiques historiques FIFA 23',
  source: 'PulseScore',
  ligue: 'FIFA 23. Volta daily league',
  pages_parcourues: pagesRecues.length,
  pages_annoncees: totalPagesAnnoncees,
  archive_complete: archiveComplete,
  total_evenements_recus: evenements.length,
  total_matchs_exploites: matchsHistoriques.length,
  total_equipes: statistiques.length,
  avertissement: archiveComplete
    ? 'Données issues de l’archive /results. Le statut final individuel n’est pas exposé explicitement : statistiques indicatives.'
    : 'Archive partielle : seules les ' + MAX_PAGES_PAR_ACTUALISATION +
      ' premières pages sur ' + totalPagesAnnoncees +
      ' ont été consultées pour protéger le quota PulseScore. Le statut final individuel n’est pas exposé explicitement : statistiques indicatives.',
  statistiques
};

if (stockageCacheDisponible) {
  try {
    await poolNeon.query(
      `INSERT INTO fifa23_cache (id, donnees)
       VALUES (1, $1::jsonb)
       ON CONFLICT (id)
       DO UPDATE SET
         donnees = EXCLUDED.donnees,
         updated_at = NOW()`,
      [JSON.stringify(donneesStatistiques)]
    );
  } catch (error) {
    stockageCacheDisponible = false;
    avertissementStockageCache =
      'Statistiques récupérées depuis PulseScore, mais leur sauvegarde dans Neon a échoué.';
    console.error('Écriture du cache FIFA 23 impossible :', error.message);
  }
}

if (!stockageCacheDisponible) {
  donneesStatistiques.stockage_cache_disponible = false;
  donneesStatistiques.avertissement_stockage_cache =
    avertissementStockageCache ||
    'Cache Neon indisponible : données récupérées sans sauvegarde persistante.';
}

return res.json(donneesStatistiques);
    } finally {
      fifa23StatsRefreshEnCours = false;
    }
} catch (error) {
  res.status(503).json({
    succes: false,
    erreur: error.message
  });
}
});

app.get('/api/analyse-fifa23', async (req, res) => {
  try {
    const validation = validerEquipes(req.query.equipe1, req.query.equipe2);
    if (!validation.valide) {
      return res.status(validation.statut).json({
        succes: false,
        erreur: validation.erreur
      });
    }
    const { equipe1, equipe2 } = validation;

    // Appel interne local : évite un détour par le domaine public Render
    // et les délais supplémentaires d'un auto-appel externe.
    const url =
      'http://127.0.0.1:' + PORT + '/api/statistiques-fifa23';

    const response = await fetch(url, {
      // L'archive peut nécessiter plusieurs appels PulseScore séquentiels.
      signal: AbortSignal.timeout(90000)
    });
    const donnees = await response.json();

    if (
      !response.ok ||
      !donnees.succes ||
      !Array.isArray(donnees.statistiques)
    ) {
      return res.status(502).json({
        succes: false,
        erreur: 'Statistiques historiques indisponibles.'
      });
    }

    const correspondancesA = chercherEquipe(donnees.statistiques, equipe1);
    const correspondancesB = chercherEquipe(donnees.statistiques, equipe2);

    if (normaliserNomEquipe(equipe1) === normaliserNomEquipe(equipe2)) {
      return res.status(400).json({
        succes: false,
        erreur: 'Les deux noms désignent la même équipe.'
      });
    }

    if (correspondancesA.length > 1 || correspondancesB.length > 1) {
      return res.status(409).json({
        succes: false,
        erreur: 'Nom d’équipe ambigu après normalisation. Utilise le nom exact affiché dans la liste.'
      });
    }

    const a = correspondancesA[0];
    const b = correspondancesB[0];

    if (!a || !b) {
      return res.status(404).json({
        succes: false,
        erreur: 'Équipe introuvable.',
        equipes_disponibles:
          donnees.statistiques
            .filter(e => e && typeof e.equipe === 'string')
            .map(e => e.equipe)
      });
    }

    const moyenne = (x, y) =>
      Number(((x + y) / 2).toFixed(1));

    const buts1 = Number(
      ((a.moyenne_buts_marques +
        b.moyenne_buts_encaisses) / 2).toFixed(2)
    );

    const buts2 = Number(
      ((b.moyenne_buts_marques +
        a.moyenne_buts_encaisses) / 2).toFixed(2)
    );

    const totalButs = Number((buts1 + buts2).toFixed(2));

    const tendances = {
      plus_de_1_5: moyenne(
        a.taux_plus_de_1_5,
        b.taux_plus_de_1_5
      ),
      plus_de_2_5: moyenne(
        a.taux_plus_de_2_5,
        b.taux_plus_de_2_5
      ),
      btts: moyenne(
        a.taux_btts,
        b.taux_btts
      )
    };

    function fiabilite(matchs) {
      if (matchs >= 15) return 'Bonne base historique';
      if (matchs >= 10) return 'Base moyenne';
      return 'Données limitées';
    }

    const avantages = {
      victoires:
        a.taux_victoires > b.taux_victoires
          ? equipe1
          : a.taux_victoires < b.taux_victoires
            ? equipe2 : 'Égalité',

      attaque:
        a.moyenne_buts_marques >
        b.moyenne_buts_marques
          ? equipe1
          : a.moyenne_buts_marques <
            b.moyenne_buts_marques
            ? equipe2 : 'Égalité',

      defense:
        a.moyenne_buts_encaisses <
        b.moyenne_buts_encaisses
          ? equipe1
          : a.moyenne_buts_encaisses >
            b.moyenne_buts_encaisses
            ? equipe2 : 'Égalité'
    };

    res.json({
      succes: true,
      analyse: 'Analyse statistique FIFA 23',
      source: 'PulseScore',
      equipe1: a,
      equipe2: b,
      avantages,
      buts_attendus: {
        equipe1: buts1,
        equipe2: buts2,
        total: totalButs
      },
      tendances_historiques: tendances,
      fiabilite: {
        equipe1: fiabilite(a.matchs),
        equipe2: fiabilite(b.matchs),
        nombre_matchs_total: a.matchs + b.matchs
      },
      qualite_donnees: evaluerQualiteDonnees({
        matchsEquipe1: a.matchs,
        matchsEquipe2: b.matchs,
        archiveComplete: donnees.archive_complete,
        cachePerime: donnees.cache_perime_utilise === true
      }),
      source_cache: donnees.source_cache || 'PulseScore',
      cache_frais: donnees.cache_frais === true,
      cache_perime_utilise: donnees.cache_perime_utilise === true,
      age_cache_ms: Number.isFinite(donnees.age_cache_ms)
        ? donnees.age_cache_ms
        : null,
      avertissement_cache: donnees.avertissement_cache || null,
      stockage_cache_disponible: donnees.stockage_cache_disponible !== false,
      avertissement_stockage_cache: donnees.avertissement_stockage_cache || null,
      archive_complete: donnees.archive_complete,
      pages_parcourues: donnees.pages_parcourues,
      pages_annoncees: donnees.pages_annoncees,
      avertissement:
        'Les tendances sont des moyennes historiques des deux équipes. Elles ne représentent pas des probabilités garanties pour cette confrontation. Les archives PulseScore utilisées ne fournissent pas un statut final explicite pour chaque événement : ces statistiques doivent donc être considérées comme indicatives.'
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message
    });
  }
});

// =====================================
// RECUPERATION DES DETAILS D'UN MATCH
// =====================================

async function recupererDetailEvenement(id) {
  if (!/^\d+$/.test(String(id))) {
    throw new Error('Identifiant de match invalide.');
  }

  // Tous les appels PulseScore passent par la même file d'attente :
  // cela évite les appels simultanés et réduit les risques de HTTP 429.
  const resultat = await interrogerPulseScore(
    '/soccer/events/' + encodeURIComponent(id)
  );

  if (resultat.statut_http === 429) {
    const message = messageErreurPulseScore(resultat.reponse, 429);
    const attente = resultat.retry_after
      ? ' Réessai indiqué dans : ' + resultat.retry_after + '.'
      : '';
    throw new Error('PulseScore 429 : ' + message + attente);
  }

  if (!resultat.succes) {
    throw new Error('PulseScore : ' + messageErreurPulseScore(resultat.reponse, resultat.statut_http));
  }

  const evenement = resultat.reponse?.data ?? resultat.reponse;

  if (!evenement || typeof evenement !== 'object') {
    throw new Error('Détails du match introuvables.');
  }

  return evenement;
}

// =====================================
// ANALYSE D'UN MATCH PAR IDENTIFIANT
// =====================================

app.get('/api/analyse-match/:id', async (req, res) => {
  try {
    console.log('ANALYSE MATCH DEMANDEE :', req.params.id);

    const evenement = await recupererDetailEvenement(req.params.id);

    const domicile = extraireEquipe(evenement, 'domicile');
    const exterieur = extraireEquipe(evenement, 'exterieur');
    const championnat = extraireChampionnat(evenement);

    if (!domicile || !exterieur || !championnat) {
      return res.status(422).json({
        succes: false,
        erreur: 'Informations du match incomplètes.',
        domicile,
        exterieur,
        championnat,
        cles_evenement: Object.keys(evenement),
        donnees_brutes: evenement
      });
    }

    const identification = identifierCategorie(evenement);

    res.json({
      succes: true,
      analyse: 'Identification du match',
      source: 'PulseScore',
      match: {
        id: String(req.params.id),
        domicile,
        exterieur,
        championnat,
        categorie: identification.categorie,
        identification_format: identification.niveau
      },
      statistiques_disponibles: false,
      message:
        'Identification réussie. Les statistiques historiques de cette compétition restent à vérifier.'
    });

  } catch (error) {
    console.error('Erreur analyse match :', error.message);

    res.status(502).json({
      succes: false,
      erreur: error.message
    });
  }
});

// =====================================
// ARCHIVE DES RESULTATS FIFA PRONO
// =====================================
let tableHistoriqueFifaPrete = null;
async function assurerTableHistoriqueFifa() {
  if (!poolNeon) throw new Error('Neon PostgreSQL n’est pas configuré.');
  if (!tableHistoriqueFifaPrete) {
    tableHistoriqueFifaPrete = poolNeon.query(`
      CREATE TABLE IF NOT EXISTS fifa_resultats_historiques (
        event_id TEXT PRIMARY KEY, domicile TEXT NOT NULL, exterieur TEXT NOT NULL,
        championnat TEXT NOT NULL, categorie TEXT NOT NULL, format TEXT,
        score_domicile INTEGER NOT NULL CHECK (score_domicile BETWEEN 0 AND 99),
        score_exterieur INTEGER NOT NULL CHECK (score_exterieur BETWEEN 0 AND 99),
        date_match TIMESTAMPTZ NOT NULL,
        statut TEXT NOT NULL DEFAULT 'TERMINE' CHECK (statut = 'TERMINE'),
        source_saisie TEXT NOT NULL DEFAULT 'MANUELLE',
        cree_le TIMESTAMPTZ NOT NULL DEFAULT NOW(), modifie_le TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS fifa_resultats_equipes_idx
        ON fifa_resultats_historiques (categorie, championnat, date_match DESC);
    `).catch(error => { tableHistoriqueFifaPrete = null; throw error; });
  }
  await tableHistoriqueFifaPrete;
}
function verifierJetonResultats(req) {
  const attendu = process.env.FIFA_RESULTATS_TOKEN;
  if (!attendu) return { ok: false, statut: 503, erreur: 'Saisie protégée non activée : configure FIFA_RESULTATS_TOKEN dans Render.' };
  const fourni = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(fourni), b = Buffer.from(attendu);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, statut: 401, erreur: 'Code administrateur incorrect.' };
  return { ok: true };
}
app.get('/api/historique-fifa', async (req, res) => {
  try {
    await assurerTableHistoriqueFifa();
    const [total, derniers] = await Promise.all([
      poolNeon.query('SELECT COUNT(*)::int AS total FROM fifa_resultats_historiques'),
      poolNeon.query(`SELECT event_id, domicile, exterieur, championnat, categorie, format,
        score_domicile, score_exterieur, date_match, source_saisie
        FROM fifa_resultats_historiques ORDER BY date_match DESC LIMIT 100`)
    ]);
    res.json({ succes: true, total: total.rows[0].total, resultats: derniers.rows });
  } catch (error) { res.status(503).json({ succes: false, erreur: error.message }); }
});
app.post('/api/historique-fifa/resultats', async (req, res) => {
  const auth = verifierJetonResultats(req);
  if (!auth.ok) return res.status(auth.statut).json({ succes: false, erreur: auth.erreur });
  const validation = historiqueFifa.validerResultat(req.body);
  if (!validation.valide) return res.status(400).json({ succes: false, erreur: validation.erreur });
  try {
    await assurerTableHistoriqueFifa();
    const r = validation.resultat;
    const saved = await poolNeon.query(`
      INSERT INTO fifa_resultats_historiques
        (event_id, domicile, exterieur, championnat, categorie, format, score_domicile, score_exterieur, date_match, statut, source_saisie)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'TERMINE','MANUELLE')
      ON CONFLICT (event_id) DO UPDATE SET
        domicile=EXCLUDED.domicile, exterieur=EXCLUDED.exterieur,
        championnat=EXCLUDED.championnat, categorie=EXCLUDED.categorie,
        format=EXCLUDED.format, score_domicile=EXCLUDED.score_domicile,
        score_exterieur=EXCLUDED.score_exterieur, date_match=EXCLUDED.date_match, modifie_le=NOW()
      RETURNING event_id, domicile, exterieur, score_domicile, score_exterieur, date_match
    `, [r.event_id,r.domicile,r.exterieur,r.championnat,r.categorie,r.format,r.score_domicile,r.score_exterieur,r.date]);
    res.status(201).json({ succes: true, resultat: saved.rows[0], source: 'SAISIE_MANUELLE',
      message: 'Résultat enregistré. Il sera utilisé dans les statistiques avec son statut de saisie manuelle.' });
  } catch (error) { res.status(503).json({ succes: false, erreur: error.message }); }
});
app.get('/api/analyse-historique-fifa', async (req, res) => {
  try {
    const equipe1 = String(req.query.equipe1 || '').trim();
    const equipe2 = String(req.query.equipe2 || '').trim();
    const categorie = String(req.query.categorie || '').trim();
    const championnat = String(req.query.championnat || '').trim();
    if (!equipe1 || !equipe2 || historiqueFifa.normaliserNom(equipe1) === historiqueFifa.normaliserNom(equipe2))
      return res.status(400).json({ succes: false, erreur: 'Deux équipes différentes sont obligatoires.' });
    await assurerTableHistoriqueFifa();
    const q = await poolNeon.query(`
      SELECT event_id, domicile, exterieur, championnat, categorie, format,
        score_domicile, score_exterieur, date_match, statut
      FROM fifa_resultats_historiques
      WHERE ($1 = '' OR categorie = $1) AND ($2 = '' OR championnat = $2)
      ORDER BY date_match DESC
    `, [categorie, championnat]);
    const stats = historiqueFifa.calculerStatistiques(q.rows);
    const trouver = nom => stats.find(e => historiqueFifa.normaliserNom(e.equipe) === historiqueFifa.normaliserNom(nom));
    const a = trouver(equipe1), b = trouver(equipe2);
    if (!a || !b) return res.status(404).json({
      succes: false, code: 'HISTORIQUE_INSUFFISANT',
      erreur: 'Pas encore assez de résultats enregistrés pour ces deux équipes dans cette catégorie/compétition.',
      equipes_disponibles: stats.map(e => ({ equipe: e.equipe, matchs: e.matchs }))
    });
    res.json(historiqueFifa.construireAnalyse(a, b, { categorie: categorie || null, championnat: championnat || null, resultats_utilises: q.rows.length }));
  } catch (error) { res.status(503).json({ succes: false, erreur: error.message }); }
});

// =====================================
// GESTION DES ERREURS
// =====================================

app.use((req, res) => {
  res.status(404).json({
    succes: false,
    erreur: 'Route introuvable.'
  });
});

// =====================================
// DEMARRAGE DU SERVEUR
// =====================================

restaurationRuntime = restaurerEtatRuntime().catch(error => {
  console.error('Restauration du cache runtime Neon impossible :', error.message);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(
    'FIFA PRONO V4.7.1 démarré sur le port ' + PORT
  );

  if (!process.env.PULSESCORE_API_KEY) {
    console.error('PULSESCORE_API_KEY absente.');
  } else {
    console.log('Clé PulseScore détectée.');
  }
});
    
