'use strict';

const BASE = 'https://api.oddsrelay.io';

function extraireTableau(reponse) {
  if (Array.isArray(reponse)) return reponse;
  return Array.isArray(reponse && reponse.data) ? reponse.data : [];
}

function estSportEsport(sport = {}) {
  const texte = [sport.key, sport.group, sport.title, sport.description]
    .filter(Boolean).join(' ').toLowerCase();
  return /esport|e-sport|electronic sports/.test(texte);
}

function evenementVersFifa(evenement = {}) {
  const domicile = evenement.home_team || '';
  const exterieur = evenement.away_team || '';
  if (!domicile || !exterieur) return null;

  const championnat = [
    evenement.sport_title,
    evenement.competition_key,
    evenement.sport_key
  ].filter(Boolean).join(' ');
  const texte = [championnat, domicile, exterieur].join(' ');
  if (!/(?:^|[^a-z0-9])fifa(?:[\s_-]*2[3-9])?(?![a-z0-9])|(?:^|[^a-z0-9])ea[\s_-]*sports[\s_-]*fc(?![a-z0-9])|(?:^|[^a-z0-9])fc[\s_-]*2[4-9](?!\d)/i.test(texte)) return null;

  return {
    id: String(evenement.id || ''),
    league: championnat,
    home: domicile,
    away: exterieur,
    startTime: evenement.commence_time || null,
    status: evenement.status || null,
    source: 'OddsRelay',
    bookmaker_verifie: false,
    hasCoverage: Array.isArray(evenement.has_coverage) ? evenement.has_coverage : []
  };
}

async function demander(chemin, cle, fetchImpl = fetch) {
  const url = new URL(chemin, BASE);
  const reponse = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Authorization: 'Bearer ' + cle,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(15000)
  });
  if (!reponse.ok) {
    let detail = '';
    try {
      const corps = await reponse.json();
      detail = corps && corps.error && corps.error.code ? corps.error.code : '';
    } catch (_) {}
    const erreur = new Error('OddsRelay HTTP ' + reponse.status + (detail ? ' (' + detail + ')' : ''));
    erreur.status = reponse.status;
    throw erreur;
  }
  return reponse.json();
}

async function diagnostiquerOddsRelay(cle, fetchImpl = fetch) {
  if (!cle) {
    return { configure: false, etat: 'CLE_ABSENTE', sportsEsport: 0, evenementsScannes: 0, candidatsFifa: [] };
  }

  const sports = [];
  let cursorSports = null;
  let pagesSports = 0;
  do {
    const paramsSports = new URLSearchParams({ region: 'global' });
    if (cursorSports) paramsSports.set('cursor', cursorSports);
    const pageSports = await demander('/v2/sports?' + paramsSports.toString(), cle, fetchImpl);
    sports.push(...extraireTableau(pageSports));
    cursorSports = pageSports && pageSports.meta ? pageSports.meta.next_cursor : null;
    pagesSports += 1;
  } while (cursorSports && pagesSports < 3);
  const sportsEsport = sports.filter(estSportEsport);
  const evenements = [];
  const erreursSports = [];

  // Limite de sécurité : le diagnostic reste léger et les routes discovery sont gratuites.
  for (const sport of sportsEsport.slice(0, 8)) {
    if (!sport.key) continue;
    try {
      let cursor = null;
      let pages = 0;
      do {
        const params = new URLSearchParams({ region: 'global', sport: sport.key });
        if (cursor) params.set('cursor', cursor);
        const page = await demander('/v2/events?' + params.toString(), cle, fetchImpl);
        evenements.push(...extraireTableau(page));
        cursor = page && page.meta ? page.meta.next_cursor : null;
        pages += 1;
      } while (cursor && pages < 2);
    } catch (erreur) {
      erreursSports.push({ sport: sport.key, erreur: erreur.message });
    }
  }

  const uniques = new Map();
  for (const evenement of evenements) {
    const fifa = evenementVersFifa(evenement);
    if (fifa && fifa.id) uniques.set(fifa.id, fifa);
  }

  const candidatsFifa = [...uniques.values()];
  return {
    configure: true,
    etat: candidatsFifa.length ? 'CANDIDATS_FIFA_DETECTES' : 'AUCUN_MATCH_FIFA_DETECTE',
    sportsEsport: sportsEsport.length,
    sportsInspectes: sportsEsport.slice(0, 8).map(s => ({ key: s.key, titre: s.title || s.group || s.key })),
    evenementsScannes: evenements.length,
    candidatsFifa,
    erreursSports,
    note: 'Découverte OddsRelay uniquement : la couverture 1xBet par événement reste à vérifier via le flux raw. Aucun match n’est ajouté au flux principal et aucune cote payante n’est appelée.'
  };
}

module.exports = { extraireTableau, estSportEsport, evenementVersFifa, diagnostiquerOddsRelay };
