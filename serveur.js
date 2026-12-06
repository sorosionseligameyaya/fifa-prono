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
// FIFA PRONO V3
// =====================================

const API_BASE = 'https://api.pulsescore.net/api/onexbet';

const CATEGORIES = [
  'FIFA 3x3',
  'FIFA 2x4',
  'FIFA 4x4',
  'Autres championnats virtuels'
];

const CACHE_MS = 45000;
const DELAI_API_MS = 5000;

const etat = {
  nom: 'FIFA PRONO',
  version: '3.0.0',
  source: 'PulseScore',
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
  return premierTexte(
    e.league,
    e.leagueName,
    e.tournament,
    e.competition,
    e.championship
  );
}

function extraireEquipe(e, cote) {
  if (cote === 'domicile') {
    return premierTexte(
      e.home,
      e.homeTeam,
      e.team1,
      e.player1
    );
  }

  return premierTexte(
    e.away,
    e.awayTeam,
    e.team2,
    e.player2
  );
}

// =====================================
// IDENTIFICATION DU FORMAT
// =====================================

function identifierCategorie(e) {
  const championnat = extraireChampionnat(e);

  const format = e.format &&
    typeof e.format === 'object'
      ? e.format
      : {};

  const informations = [
    championnat,
    texte(e.home),
    texte(e.away),
    texte(format.name),
    texte(format.title),
    texte(format.kind),
    texte(format.mode),
    texte(format.description)
  ].join(' ').toLowerCase();

  if (/(?:fifa\s*)?3\s*(?:x|v|vs)\s*3|3x3/.test(informations)) {
    return {
      categorie: 'FIFA 3x3',
      niveau: 'EXPLICITE'
    };
  }

  if (/(?:fifa\s*)?2\s*(?:x|v|vs)\s*4|2x4/.test(informations)) {
    return {
      categorie: 'FIFA 2x4',
      niveau: 'EXPLICITE'
    };
  }

  if (/(?:fifa\s*)?4\s*(?:x|v|vs)\s*4|4x4/.test(informations)) {
    return {
      categorie: 'FIFA 4x4',
      niveau: 'EXPLICITE'
    };
  }

  return {
    categorie: 'Autres championnats virtuels',
    niveau: 'NON_IDENTIFIE'
  };
}

// =====================================
// DETECTION DES MATCHS VIRTUELS
// =====================================

function estVirtuel(e) {
  const championnat = extraireChampionnat(e);

  const format = e.format &&
    typeof e.format === 'object'
      ? e.format
      : {};

  const informations = [
    championnat,
    texte(e.home),
    texte(e.away),
    texte(format.kind)
  ].join(' ');

  return (
    e.isVirtual === true ||
    e.isEsports === true ||
    format.kind === 'esports' ||
    format.kind === 'simulated' ||
    /esports|e-sports|virtual|cyber football|fifa|fc\s*2[0-9]/i
      .test(informations)
  );
}

// =====================================
// NORMALISATION
// =====================================

function normaliserMatch(e) {
  const championnat = extraireChampionnat(e);

  const domicile = extraireEquipe(e, 'domicile');
  const exterieur = extraireEquipe(e, 'exterieur');

  if (!domicile || !exterieur) {
    return null;
  }

  const identification = identifierCategorie(e);

  return {
    id: String(
      e.eventId ??
      e.id ??
      ''
    ),

    domicile,
    exterieur,
    championnat,

    categorie: identification.categorie,
    identification_format: identification.niveau,

    format: e.format || null,

    date:
      e.startTime ??
      e.startDate ??
      e.date ??
      e.time ??
      null,

    statut: 'A_VERIFIER',
    resultat_verifie: false,

    source: 'PulseScore'
  };
}

// =====================================
// APPEL PULSESCORE
// =====================================

async function interrogerPulseScore(chemin) {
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

    return {
      statut_http: response.status,
      succes: response.ok,
      reponse: contenu
    };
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

  const url = API_BASE + '/soccer/events?page=1&limit=100';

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
    throw new Error('Limite PulseScore atteinte (429).');
  }

  if (!response.ok) {
    throw new Error('Erreur PulseScore HTTP ' + response.status);
  }

  const data = await response.json();

  if (!Array.isArray(data.events)) {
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

      etat.donneesVerifiees = true;
      etat.matchsAnalyses = matchs.length;
      etat.totalSource = resultat.totalSource;
      etat.dernierControle = new Date().toISOString();
      etat.derniereErreur = null;

      dernierChargement = Date.now();

      console.log(
        'FIFA PRONO V3 : ' +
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

app.get('/', (req, res) => {
  res.sendFile(
    path.join(__dirname, 'public', 'index.html')
  );
});

// =====================================
// SANTE
// =====================================

app.get('/health', (req, res) => {
  res.json({
    succes: true,
    serveur: 'ACTIF',
    version: etat.version,
    date: new Date().toISOString()
  });
});

// =====================================
// STATUT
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
    total_source: etat.totalSource,

    dernier_controle: etat.dernierControle,
    derniere_erreur: etat.derniereErreur,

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
