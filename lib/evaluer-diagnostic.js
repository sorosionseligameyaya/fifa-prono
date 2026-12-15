'use strict';

function evaluerDiagnostic(options = {}) {
  const sourceConfiguree = options.sourceConfiguree === true;
  const baseConfiguree = options.baseConfiguree === true;
  const donneesVerifiees = options.donneesVerifiees === true;
  const totalMatchs = Number(options.totalMatchs);
  const nombreMatchsValide = Number.isSafeInteger(totalMatchs) && totalMatchs >= 0;
  const avertissements = [];

  if (!sourceConfiguree) {
    avertissements.push('La clé PulseScore est absente : les matchs ne peuvent pas être actualisés.');
  }
  if (!baseConfiguree) {
    avertissements.push('Neon PostgreSQL n’est pas configuré : le cache persistant est indisponible.');
  }
  if (!donneesVerifiees || !nombreMatchsValide || totalMatchs === 0) {
    avertissements.push('Aucun jeu de données de matchs vérifié n’est actuellement disponible.');
  }

  let etat = 'OPERATIONNEL';
  if (!sourceConfiguree) etat = 'NON_CONFIGURE';
  else if (!donneesVerifiees || !nombreMatchsValide || totalMatchs === 0) etat = 'DEGRADE';

  return {
    etat,
    source_pulsescore: sourceConfiguree ? 'CONFIGUREE' : 'ABSENTE',
    base_neon: baseConfiguree ? 'CONFIGUREE' : 'ABSENTE',
    donnees_verifiees: donneesVerifiees && nombreMatchsValide && totalMatchs > 0,
    total_matchs: nombreMatchsValide ? totalMatchs : 0,
    avertissements
  };
}

module.exports = evaluerDiagnostic;
