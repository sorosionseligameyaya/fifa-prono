 
'use strict';

const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 10000;

app.use(cors());
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// =====================================
// CONFIGURATION FIFA PRONO V2
// =====================================

const API_BASE = 'https://api.pulsescore.net/api/onexbet';

const CATEGORIES = [
  'FIFA 3x3',
  'FIFA 2x4',
  'FIFA 4x4',
  'Autres championnats virtuels'
];

const etat = {
  nom: 'FIFA PRONO',
  version: '2.0.0',
  source: 'PulseScore',
  sourceConfiguree: Boolean(process.env.PULSESCORE_API_KEY),
  donneesVerifiees: false,
  matchsAnalyses: 0,
  dernierControle: null,
  derniereErreur: null
};

// Stockage temporaire
let matchs = [];
let dernierChargement = 0;
let dernierAppelAPI = 0;
let chargementEnCours = null;

const CACHE_MS = 45000;
const DELAI_API_MS = 1100;

// =====================================
// OUTILS
// =====================================

function attendre(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function texte(valeur) {
  return typeof valeur === 'string' ? valeur.trim() : '';
}

function identifierCategorie(e) {
  const championnat = texte(
    e.league || e.leagueName || e.tournament
  ).toLowerCase();

  const format = JSON.stringify(e.format || {}).toLowerCase();

  const infos = [
    championnat,
    texte(e.home),
    texte(e.away),
    format
  ].join(' ').toLowerCase();

  if (
    /3\s*x\s*3|3v3|3 vs 3|3x3/.test(infos)
  ) return 'FIFA 3x3';

  if (
    /2\s*x\s*4|2v4|2 vs 4|2x4/.test(infos)
  ) return 'FIFA 2x4';

  if (
    /4\s*x\s*4|4v4|4 vs 4|4x4/.test(infos)
  ) return 'FIFA 4x4';

  return 'Autres championnats virtuels';
}

function estVirtuel(e) {
  const championnat = texte(
    e.league || e.leagueName || e.tournament
  ).toLowerCase();

  const format = e.format || {};

  return (
    e.isVirtual === true ||
    format.kind === 'esports' ||
    /esports|e-sports|virtual|cyber football|fifa|fc 2[0-9]/i
      .test(championnat)
  );
}

function normaliserMatch(e) {
  const championnat = texte(
    e.league || e.leagueName || e.tournament
  );

  const domicile = texte(e.home);
  const exterieur = texte(e.away);

  if (!domicile || !exterieur) return null;

  return {
    id: String(e.eventId ?? e.id ?? ''),
    domicile,
    exterieur,
    championnat,
    virtuel: true,
    categorie: identifierCategorie(e),
    format: e.format || null,
    date: e.startTime || e.startDate ||
      e.date || e.time || null,
    statut: 'A_VERIFIER',
    source: 'PulseScore'
  };
}

// =====================================
// CONNEXION PULSESCORE
// =====================================

async function recupererEvenements() {
  const key = process.env.PULSESCORE_API_KEY;

  if (!key) {
    throw new Error('Clé PULSESCORE_API_KEY absente.');
  }

  const attente = DELAI_API_MS -
    (Date.now() - dernierAppelAPI);

  if (attente > 0) {
    await attendre(attente);
  }

  dernierAppelAPI = Date.now();

  const url = API_BASE +
    '/soccer/events?page=1&limit=100';

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'X-Secret': key,
      'Accept': 'application/json',
      'Accept-Encoding': 'gzip'
    },
    signal: AbortSignal.timeout(20000)
  });

  if (response.status === 429) {
    throw new Error(
      'Limite PulseScore atteinte (429). Réessayer plus tard.'
    );
  }

  if (!response.ok) {
    throw new Error(
      'Erreur PulseScore HTTP ' + response.status
    );
  }

  const data = await response.json();

  if (!Array.isArray(data.events)) {
    throw new Error(
      'Format de réponse PulseScore non reconnu.'
    );
  }

  return {
    totalSource: data.total ?? data.events.length,
    evenements: data.events
  };
}

// =====================================
// ACTUALISATION DES MATCHS
// =====================================

async function actualiserMatchs(force = false) {
  if (chargementEnCours) {
    return chargementEnCours;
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

      dernierChargement = Date.now();

      etat.donneesVerifiees = true;
      etat.matchsAnalyses = matchs.length;
      etat.dernierControle = new Date().toISOString();
      etat.derniereErreur = null;

      console.log(
        'FIFA PRONO : ' + matchs.length +
        ' matchs virtuels récupérés sur ' +
        resultat.totalSource + ' événements.'
      );

      return matchs;

    } catch (error) {
      etat.derniereErreur = error.message;

      console.error(
        'Erreur actualisation :',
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

app.get('/', (req, res) => {
  res.json({
    succes: true,
    message: 'FIFA PRONO fonctionne.',
    version: etat.version
  });
});

// =====================================
// SANTE DU SERVEUR
// =====================================

app.get('/health', (req, res) => {
  res.json({
    succes: true,
    serveur: 'ACTIF',
    stockage: 'MEMOIRE',
    date: new Date().toISOString()
  });
});

// =====================================
// STATUT DU MOTEUR
// =====================================

app.get('/api/statut', (req, res) => {
  res.json({
    succes: true,
    projet: etat.nom,
    version: etat.version,
    source: etat.source,
    source_configuree: Boolean(
      process.env.PULSESCORE_API_KEY
    ),
    donnees_verifiees: etat.donneesVerifiees,
    total_matchs: matchs.length,
    dernier_controle: etat.dernierControle,
    derniere_erreur: etat.derniereErreur,
    categories: CATEGORIES
  });
});

// =====================================
// CATEGORIES
// =====================================

app.get('/api/categories', (req, res) => {
  res.json({
    succes: true,
    categories: CATEGORIES
  });
});

// =====================================
// LISTE DES MATCHS
// =====================================

app.get('/api/matchs', async (req, res) => {
  try {
    await actualiserMatchs();

    const categorie = req.query.categorie;

    let liste = matchs;

    if (categorie) {
      liste = liste.filter(
        m => m.categorie.toLowerCase() ===
          String(categorie).toLowerCase()
      );
    }

    res.json({
      succes: true,
      version: etat.version,
      source: 'PulseScore',
      total: liste.length,
      total_virtuels: matchs.length,
      matchs: liste,
      dernier_controle: etat.dernierControle
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      total: matchs.length,
      matchs,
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
      message: 'Matchs actualisés.',
      total: matchs.length,
      matchs
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      erreur: error.message,
      total: matchs.length,
      matchs
    });
  }
});

// =====================================
// PRONOSTICS
// =====================================

app.get('/api/pronostics', (req, res) => {
  res.json({
    succes: true,
    total: 0,
    pronostics: [],
    message:
      'Le moteur attend des statistiques historiques vérifiées.'
  });
});

// =====================================
// ANALYSES
// =====================================

app.get('/api/analyses', (req, res) => {
  res.json({
    succes: true,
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
    message: 'Aucun pronostic vérifié enregistré.'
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
      diagnostic: 'PulseScore FIFA PRONO V2',
      statut_http: 200,
      total_source: resultat.totalSource,
      evenements_recus: resultat.evenements.length,
      matchs_virtuels_detectes: virtuels.length,
      exemples: virtuels.slice(0, 15),
      categories: CATEGORIES
    });

  } catch (error) {
    res.status(503).json({
      succes: false,
      diagnostic: 'PulseScore FIFA PRONO V2',
      erreur: error.message
    });
  }
});

// =====================================
// ERREUR 404
// =====================================

app.use((req, res) => {
  res.status(404).json({
    succes: false,
    erreur: 'Route introuvable.'
  });
});

// =====================================
// GESTION DES ERREURS
// =====================================

app.use((error, req, res, next) => {
  console.error('Erreur serveur :', error.message);

  res.status(500).json({
    succes: false,
    erreur: 'Erreur interne du serveur.'
  });
});

// =====================================
// DEMARRAGE
// =====================================

app.listen(PORT, '0.0.0.0', () => {
  console.log(
    'FIFA PRONO V2 démarré sur le port ' + PORT
  );

  if (!process.env.PULSESCORE_API_KEY) {
    console.error('PULSESCORE_API_KEY absente.');
  } else {
    console.log('Clé PulseScore détectée.');
  }
});
  
