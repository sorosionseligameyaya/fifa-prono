'use strict';

function evaluerDiagnostic(options = {}) {
  const sourceConfiguree = options.sourceConfiguree === true;
  const baseConfiguree = options.baseConfiguree === true;
  const donneesVerifiees = options.donneesVerifiees === true;
  const totalMatchs = Number(options.totalMatchs);
  const nombreMatchsValide = Number.isSafeInteger(totalMatchs) && totalMatchs >= 0;
  const totalMatchsExploitable = nombreMatchsValide && totalMatchs > 0;
  const avertissements = [];
  const codesAvertissements = [];

  if (!sourceConfiguree) {
    codesAvertissements.push('PULSESCORE_ABSENT');
    avertissements.push('La clé PulseScore est absente : les matchs ne peuvent pas être actualisés.');
  }
  if (!baseConfiguree) {
    codesAvertissements.push('NEON_ABSENT');
    avertissements.push('Neon PostgreSQL n’est pas configuré : le cache persistant est indisponible.');
  }
  if (!donneesVerifiees) {
    codesAvertissements.push('DONNEES_NON_VERIFIEES');
    avertissements.push('Aucun jeu de données de matchs vérifié n’est actuellement disponible.');
  } else if (!nombreMatchsValide) {
    codesAvertissements.push('TOTAL_MATCHS_INVALIDE');
    avertissements.push('Le nombre de matchs disponible est invalide.');
  } else if (totalMatchs === 0) {
    codesAvertissements.push('AUCUN_MATCH');
    avertissements.push('Aucun match exploitable n’est actuellement disponible.');
  }

  let etat = 'OPERATIONNEL';
  if (!sourceConfiguree) etat = 'NON_CONFIGURE';
  else if (!donneesVerifiees || !totalMatchsExploitable) etat = 'DEGRADE';

  return {
    etat,
    source_pulsescore: sourceConfiguree ? 'CONFIGUREE' : 'ABSENTE',
    base_neon: baseConfiguree ? 'CONFIGUREE' : 'ABSENTE',
    donnees_verifiees: donneesVerifiees && totalMatchsExploitable,
    total_matchs: nombreMatchsValide ? totalMatchs : 0,
    capacites: {
      actualisation_matchs: sourceConfiguree,
      cache_persistant: baseConfiguree,
      consultation_donnees: donneesVerifiees && totalMatchsExploitable
    },
    codes_avertissements: codesAvertissements,
    avertissements
  };
}

module.exports = evaluerDiagnostic;
