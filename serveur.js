
'use strict';

const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 10000;

app.use(cors());
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Catégories du projet
const CATEGORIES = [
  'FIFA 3x3',
  'FIFA 2x4',
  'FIFA 4x4',
  'Autres championnats virtuels'
];

// État du moteur
const etat = {
  nom: 'FIFA PRONO',
  version: '1.0.0',
  source: 'PulseScore',
  sourceConfiguree: Boolean(process.env.PULSESCORE_API_KEY),
  donneesVerifiees: false,
  matchsAnalyses: 0,
  dernierControle: null
};

// Accueil
app.get('/', (req, res) => {
  res.json({
    succes: true,
    message: 'FIFA PRONO fonctionne.',
    version: etat.version
  });
});

// Vérification du serveur
app.get('/health', (req, res) => {
  res.json({
    succes: true,
    serveur: 'ACTIF',
    stockage: 'MEMOIRE',
    date: new Date().toISOString()
  });
});

// État du moteur
app.get('/api/statut', (req, res) => {
  res.json({
    succes: true,
    projet: etat.nom,
    version: etat.version,
    source: etat.source,
    source_configuree: etat.sourceConfiguree,
    donnees_verifiees: etat.donneesVerifiees,
    categories: CATEGORIES,
    message: etat.sourceConfiguree
      ? 'Clé source présente. Connexion à vérifier.'
      : 'Source de données non configurée.'
  });
});

// Catégories disponibles
app.get('/api/categories', (req, res) => {
  res.json({
    succes: true,
    categories: CATEGORIES
  });
});

// Matchs
app.get('/api/matchs', (req, res) => {
  res.json({
    succes: true,
    total: 0,
    matchs: [],
    message: 'En attente de connexion à une source de matchs vérifiée.'
  });
});

// Pronostics
app.get('/api/pronostics', (req, res) => {
  res.json({
    succes: true,
    total: 0,
    pronostics: [],
    message: 'Aucun pronostic disponible pour le moment.'
  });
});

// Historique
app.get('/api/historique', (req, res) => {
  res.json({
    succes: true,
    total: 0,
    gagnes: 0,
    perdus: 0,
    en_attente: 0,
    historique: []
  });
});

// Erreur 404
app.use((req, res) => {
  res.status(404).json({
    succes: false,
    erreur: 'Route introuvable.'
  });
});

// Gestion des erreurs
app.use((error, req, res, next) => {
  console.error('Erreur serveur :', error.message);

  res.status(500).json({
    succes: false,
    erreur: 'Une erreur interne est survenue.'
  });
});

// Démarrage
app.listen(PORT, '0.0.0.0', () => {
  console.log('FIFA PRONO démarré sur le port ' + PORT);
});
