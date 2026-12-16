'use strict';

function lireNom(valeur) {
  if (typeof valeur === 'string' || typeof valeur === 'number') return String(valeur).trim();
  if (!valeur || typeof valeur !== 'object') return '';
  for (const cle of ['N', 'name', 'title', 'label', 'value']) {
    const candidat = valeur[cle];
    if (typeof candidat === 'string' && candidat.trim()) return candidat.trim();
  }
  return '';
}

function premierTexte(...valeurs) {
  for (const valeur of valeurs) {
    const resultat = lireNom(valeur);
    if (resultat) return resultat;
  }
  return '';
}

function extraireChampionnat(e = {}) {
  return premierTexte(
    e.league, e.leagueName, e.tournament, e.competition,
    e.championship, e.L, e.LE, e.league_name
  );
}

function extraireEquipes(e = {}) {
  return {
    domicile: premierTexte(e.home, e.homeTeam, e.team1, e.player1, e.O1),
    exterieur: premierTexte(e.away, e.awayTeam, e.team2, e.player2, e.O2)
  };
}

function identifierFifaEsport(e = {}) {
  const equipes = extraireEquipes(e);
  const formatObjet = e.format && typeof e.format === 'object' ? e.format : {};
  const informations = [
    extraireChampionnat(e),
    lireNom(e.name), lireNom(e.eventName), lireNom(e.sportName),
    equipes.domicile, equipes.exterieur,
    lireNom(formatObjet.name), lireNom(formatObjet.title),
    lireNom(formatObjet.kind), lireNom(formatObjet.mode),
    lireNom(formatObjet.description)
  ].filter(Boolean).join(' ').toLowerCase();

  const contientVolta = /(?:^|[^a-z0-9])volta(?:$|[^a-z0-9])/.test(informations);
  const expliciteFifa = /\bfifa\b|\bea\s*sports\s*fc\b|\bfc\s*2[4-9]\b/.test(informations) ||
    (contientVolta && /soccer|football|esport|virtual|4x4/.test(informations));
  if (!expliciteFifa) {
    return { reconnu: false, edition: null, categorie: null, format: null };
  }

  const editionMatch = informations.match(/\bfifa\s*(2[3-9])\b|\b(?:ea\s*sports\s*)?fc\s*(2[4-9])\b/);
  let edition = null;
  if (editionMatch) edition = editionMatch[1] ? 'FIFA ' + editionMatch[1] : 'FC ' + editionMatch[2];

  let format = 'Format non précisé';
  if (/5\s*(?:x|v|vs)\s*5|5x5/.test(informations) && /rush/.test(informations)) format = '5x5 Rush';
  else if (/3\s*(?:x|v|vs)\s*3|3x3/.test(informations)) format = '3x3';
  else if (/4\s*(?:x|v|vs)\s*4|4x4/.test(informations)) format = '4x4';
  else if (/2\s*(?:x|v|vs)\s*4|2x4/.test(informations)) format = '2x4';
  else if (/2\s*(?:x|v|vs)\s*3|2x3/.test(informations)) format = '2x3';
  else if (/volta/.test(informations)) format = 'Volta';
  else if (/penalt/.test(informations)) format = 'Penalty';
  else if (/e-?sports? battle/.test(informations)) format = 'eSports Battle';
  else if (/rush/.test(informations)) format = 'Rush';

  return {
    reconnu: true,
    edition: edition || 'FIFA / EA FC (édition non précisée)',
    categorie: contientVolta ? 'VOLTA' : (edition || 'Autres FIFA / EA FC'),
    format
  };
}

function estMatchFifaEsport(e) {
  return identifierFifaEsport(e).reconnu;
}

function normaliserMatchFifa(e = {}, source = 'SOURCE_A_VERIFIER') {
  const equipes = extraireEquipes(e);
  if (!equipes.domicile || !equipes.exterieur) return null;

  const identification = identifierFifaEsport(e);
  if (!identification.reconnu) return null;

  const score = e.SC && typeof e.SC === 'object' ? e.SC : {};
  const scoreFinal = score.FS && typeof score.FS === 'object' ? score.FS : {};
  const identifiant = e.eventId ?? e.id ?? e.I ?? null;
  const horodatage = e.startTime ?? e.startDate ?? e.date ?? e.time ?? e.S ?? null;

  return {
    id: identifiant === null ? '' : String(identifiant),
    domicile: equipes.domicile,
    exterieur: equipes.exterieur,
    championnat: extraireChampionnat(e) || 'Compétition FIFA / EA FC',
    edition: identification.edition,
    categorie: identification.categorie,
    format: identification.format,
    date: horodatage,
    statut_source: lireNom(score.I) || lireNom(e.status) || null,
    score: scoreFinal.S1 !== undefined && scoreFinal.S2 !== undefined
      ? { domicile: Number(scoreFinal.S1), exterieur: Number(scoreFinal.S2) }
      : null,
    statut: 'A_VERIFIER',
    resultat_verifie: false,
    source
  };
}

module.exports = {
  lireNom,
  extraireChampionnat,
  extraireEquipes,
  identifierFifaEsport,
  estMatchFifaEsport,
  normaliserMatchFifa
};
