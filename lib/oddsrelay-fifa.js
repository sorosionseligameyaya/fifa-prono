'use strict';

const BASE = 'https://api.oddsrelay.io';
const REGEX_FIFA = /(?:^|[^a-z0-9])fifa(?:[\s_-]*2[3-9])?(?![a-z0-9])|(?:^|[^a-z0-9])ea[\s_-]*sports[\s_-]*fc(?![a-z0-9])|(?:^|[^a-z0-9])fc[\s_-]*2[4-9](?!\d)/i;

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
  const domicile = evenement.home_team || evenement.home || '';
  const exterieur = evenement.away_team || evenement.away || '';
  const championnat = [
    evenement.sport_title,
    evenement.competition_key,
    evenement.sport_key,
    evenement.venue
  ].filter(Boolean).join(' ');
  const nomEvenement = evenement.event_name || evenement.name || '';
  const texte = [championnat, nomEvenement, domicile, exterieur].join(' ');
  // VOLTA est un mode de football propre à FIFA / EA SPORTS FC.
  // Les autres ligues virtuelles restent non classées sans preuve explicite.
  const estVoltaFifa = /volta/i.test(texte) && /soccer|football|esport|virtual|4x4/i.test(texte);
  if (!REGEX_FIFA.test(texte) && !estVoltaFifa) return null;

  return {
    id: String(evenement.id || evenement.event_id || ''),
    league: championnat,
    eventName: nomEvenement || null,
    home: domicile || null,
    away: exterieur || null,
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
    signal: AbortSignal.timeout(20000)
  });
  let corps = null;
  try { corps = await reponse.json(); } catch (_) {}
  if (!reponse.ok) {
    const code = corps && corps.error && corps.error.code ? corps.error.code : '';
    const erreur = new Error('OddsRelay HTTP ' + reponse.status + (code ? ' (' + code + ')' : ''));
    erreur.status = reponse.status;
    erreur.code = code;
    throw erreur;
  }
  return corps;
}

function bookmaker1xBet(evenement) {
  const liste = Array.isArray(evenement.bookmakers) ? evenement.bookmakers : [];
  return liste.find(b => String(b.key || '').toLowerCase() === '1xbet') || null;
}

function aCotesExploitables(bookmaker) {
  return Boolean(bookmaker && Array.isArray(bookmaker.markets) &&
    bookmaker.markets.some(m => Array.isArray(m.outcomes) &&
      m.outcomes.some(o => Number.isFinite(Number(o.price)) && Number(o.price) > 1)));
}

async function recupererMatchsFifa1xBet(cle, fetchImpl = fetch, options = {}) {
  if (!cle) {
    return { configure: false, etat: 'CLE_ABSENTE', matchs: [], pages: 0, appelsPayants: 0 };
  }

  const maintenant = options.now ? new Date(options.now) : new Date();
  const limitePages = Math.max(1, Math.min(3, Number(options.maxPages) || 1));
  let cursor = null;
  let pages = 0;
  let appelsPayants = 0;
  let coutTotal = 0;
  let soldeRestant = null;
  const evenements = [];
  const requetes = [];

  do {
    const params = new URLSearchParams({
      region: 'global',
      sports: 'esports',
      bookmakers: '1xbet',
      commenceTimeFrom: maintenant.toISOString(),
      limit: '250'
    });
    if (cursor) params.set('cursor', cursor);

    const paramsDevis = new URLSearchParams(params);
    paramsDevis.set('quote', 'true');
    const devis = await demander('/v2/odds/raw?' + paramsDevis.toString(), cle, fetchImpl);
    const cout = Number(devis && devis.cost);
    const restantBrut = devis && devis.remaining;
    const restant = restantBrut === 'unlimited' ? Infinity : Number(restantBrut);

    if (!Number.isFinite(cout) || !(Number.isFinite(restant) || restant === Infinity)) {
      return {
        configure: true, etat: 'DEVIS_INCOMPLET', matchs: [], pages,
        appelsPayants, coutTotal, soldeRestant: restantBrut ?? null,
        message: 'OddsRelay n’a pas fourni un coût et un solde vérifiables. Aucun appel payant effectué.'
      };
    }
    soldeRestant = restantBrut;
    if (cout > restant) {
      return {
        configure: true, etat: 'JETONS_INSUFFISANTS', matchs: [], pages,
        appelsPayants, coutTotal, soldeRestant,
        coutRequis: cout,
        message: 'Solde OddsRelay insuffisant. Aucun appel payant effectué.'
      };
    }

    const reponse = await demander('/v2/odds/raw?' + params.toString(), cle, fetchImpl);
    appelsPayants += 1;
    coutTotal += cout;
    pages += 1;
    requetes.push({ page: pages, cout, evenements: extraireTableau(reponse).length });
    evenements.push(...extraireTableau(reponse));
    cursor = reponse && reponse.meta ? reponse.meta.next_cursor : null;
  } while (cursor && pages < limitePages);

  const uniques = new Map();
  for (const evenement of evenements) {
    const bookmaker = bookmaker1xBet(evenement);
    if (!bookmaker || !aCotesExploitables(bookmaker)) continue;

    const evenementFifa = evenementVersFifa(evenement);
    if (!evenementFifa || !evenementFifa.id || !evenementFifa.home || !evenementFifa.away) continue;

    const ligueLisible = evenementFifa.league.replace(/[_-]+/g, ' ');
    const normalise = {
      id: evenementFifa.id,
      home: evenementFifa.home,
      away: evenementFifa.away,
      league: ligueLisible,
      name: ligueLisible,
      eventName: evenementFifa.eventName,
      format: { kind: 'esports', name: ligueLisible },
      commence_time: evenement.commence_time || null,
      status: 'upcoming',
      sport_key: evenement.sport_key || null,
      competition_key: evenement.competition_key || null,
      bookmakers: [bookmaker]
    };
    const { normaliserMatchFifa } = require('./classifier-fifa-esport');
    const match = normaliserMatchFifa(normalise, 'OddsRelay / 1xBet');
    if (!match) continue;

    match.bookmaker = '1xBet';
    match.cotes_1xbet = bookmaker.markets.map(m => ({
      marche: m.key,
      actualise_le: m.last_update || bookmaker.last_update || null,
      issues: (Array.isArray(m.outcomes) ? m.outcomes : [])
        .filter(o => Number.isFinite(Number(o.price)) && Number(o.price) > 1)
        .map(o => ({ nom: o.name, cote: Number(o.price) }))
    })).filter(m => m.issues.length > 0);
    match.couverture_1xbet_verifiee = true;
    match.date = evenement.commence_time || match.date;
    uniques.set(match.id, match);
  }

  const matchs = [...uniques.values()];
  return {
    configure: true,
    etat: matchs.length ? 'MATCHS_FIFA_1XBET_TROUVES' : 'AUCUN_MATCH_FIFA_1XBET',
    matchs,
    pages,
    appelsPayants,
    coutTotal,
    soldeRestant,
    evenementsScannes: evenements.length,
    paginationInachevee: Boolean(cursor),
    requetes,
    message: matchs.length
      ? 'Matchs FIFA/EA FC confirmés dans les cotes du bookmaker 1xBet.'
      : 'Aucun match FIFA/EA FC avec cotes 1xBet exploitables sur les pages consultées.'
  };
}

async function diagnostiquerOddsRelay(cle, fetchImpl = fetch) {
  if (!cle) {
    return { configure: false, etat: 'CLE_ABSENTE', sportsEsport: 0, evenementsScannes: 0, candidatsFifa: [] };
  }

  // Côte d'Ivoire et Global sont deux tableaux distincts : ne pas supposer
  // que le catalogue Global contient les événements servis localement.
  const regions = ['ci', 'global'];
  const sportsParRegion = {};
  const evenements = [];
  const clesFootballVirtuelParRegion = {};
  const erreursSports = [];
  let pagesSports = 0;
  let pagesEvenements = 0;

  for (const region of regions) {
    const sportsRegion = [];
    let cursorSports = null;
    let pagesSportsRegion = 0;
    try {
      do {
        const paramsSports = new URLSearchParams({ region });
        if (cursorSports) paramsSports.set('cursor', cursorSports);
        const pageSports = await demander('/v2/sports?' + paramsSports.toString(), cle, fetchImpl);
        sportsRegion.push(...extraireTableau(pageSports));
        cursorSports = pageSports && pageSports.meta ? pageSports.meta.next_cursor : null;
        pagesSportsRegion += 1;
      } while (cursorSports && pagesSportsRegion < 10);
      sportsParRegion[region] = sportsRegion.filter(estSportEsport);
      pagesSports += pagesSportsRegion;
    } catch (erreur) {
      erreursSports.push({ region, endpoint: 'sports', erreur: erreur.message });
      sportsParRegion[region] = [];
    }

    // /v2/events attend une clé exacte de sport/compétition. On interroge
    // uniquement les clés identifiées comme football virtuel ou FIFA/EA FC.
    // Le catalogue distingue les sports e-sport (ex. esports_fc_25)
    // des ligues soccer_* (ex. soccer_esportsbattle_volta). Ne pas filtrer
    // d'abord par "esport" : certaines compétitions virtuelles sont classées
    // sous soccer_ et leur titre est la seule indication de leur format.
    const clesFootballVirtuel = sportsRegion
      .filter(s => {
        const key = String(s.key || '');
        const texte = [key, s.title, s.group, s.description].filter(Boolean).join(' ').toLowerCase();
        const soccerVirtuel = /^soccer_/i.test(key) &&
          /virtual|esport|e-sport|volta|fifa|ea[ _-]*sports|fc[ _-]*2[3-9]|efootball|rush|3x3|4x4|5x5/.test(texte);
        const jeuFootballEsport = estSportEsport(s) &&
          /fifa|football|soccer|volta|fc[ _-]*2[3-9]|efootball|ea[ _-]*sports/.test(texte);
        return soccerVirtuel || jeuFootballEsport;
      })
      .map(s => String(s.key))
      .filter(Boolean)
      .filter((key, index, liste) => liste.indexOf(key) === index)
      .slice(0, 30);
    clesFootballVirtuelParRegion[region] = clesFootballVirtuel.map(key => {
      const sport = sportsRegion.find(s => String(s.key) === key) || {};
      return { key, titre: sport.title || sport.group || key };
    });
    const evenementsRegion = [];
    for (const sportKey of clesFootballVirtuel) {
      let cursor = null;
      let pagesSport = 0;
      try {
        do {
          const params = new URLSearchParams({ region, sport: sportKey });
          if (cursor) params.set('cursor', cursor);
          const page = await demander('/v2/events?' + params.toString(), cle, fetchImpl);
          evenementsRegion.push(...extraireTableau(page).map(e => ({ ...e, _oddsrelay_region: region })));
          cursor = page && page.meta ? page.meta.next_cursor : null;
          pagesSport += 1;
        } while (cursor && pagesSport < 5);
        pagesEvenements += pagesSport;
      } catch (erreur) {
        erreursSports.push({ region, endpoint: 'events', sport: sportKey, erreur: erreur.message });
      }
    }
    evenements.push(...evenementsRegion);
  }

  const sportsUniques = new Map();
  for (const [region, liste] of Object.entries(sportsParRegion)) {
    for (const sport of liste) {
      const key = String(sport.key || sport.title || JSON.stringify(sport));
      if (!sportsUniques.has(key)) sportsUniques.set(key, { ...sport, regions: [region] });
      else sportsUniques.get(key).regions.push(region);
    }
  }

  const uniques = new Map();
  for (const evenement of evenements) {
    const fifa = evenementVersFifa(evenement);
    if (fifa && fifa.id) {
      const existant = uniques.get(fifa.id);
      if (existant) {
        existant.regions = [...new Set([...(existant.regions || []), evenement._oddsrelay_region || 'inconnue'])];
      } else {
        uniques.set(fifa.id, { ...fifa, regions: [evenement._oddsrelay_region || evenement.region || 'inconnue'] });
      }
    }
  }
  const candidatsFifa = [...uniques.values()];
  const sportsEsport = [...sportsUniques.values()];
  const evenementsUniques = new Set(evenements.map(e => String(e.id || e.event_id || JSON.stringify(e))));
  return {
    configure: true,
    etat: candidatsFifa.length ? 'CANDIDATS_FIFA_DETECTES' : 'AUCUN_MATCH_FIFA_DETECTE',
    regionsInspectees: regions,
    sportsEsport: sportsEsport.length,
    sportsParRegion: Object.fromEntries(Object.entries(sportsParRegion).map(([region, liste]) => [region, liste.length])),
    sportsInspectes: sportsEsport.slice(0, 12).map(s => ({ key: s.key, titre: s.title || s.group || s.key, regions: s.regions })),
    catalogueSportsComplet: erreursSports.every(e => e.endpoint !== 'sports'),
    pagesSports,
    pagesEvenements,
    sportsSoccerEsportParRegion: clesFootballVirtuelParRegion,
    evenementsScannes: evenementsUniques.size,
    evenementsSoccerEsport: evenements.length,
    exemplesEvenementsSoccerEsport: evenements.slice(0, 20).map(e => ({ id: e.id || e.event_id || null, sport_key: e.sport_key || null, competition_key: e.competition_key || null, event_name: e.event_name || e.name || null, home_team: e.home_team || e.home || null, away_team: e.away_team || e.away || null, region: e._oddsrelay_region })),
    candidatsFifa,
    erreursSports,
    note: 'Découverte gratuite uniquement sur les régions ci et global. Les matchs ne sont confirmés 1xBet qu’après vérification de leurs cotes dans le flux raw.'
  };
}
module.exports = {
  extraireTableau,
  estSportEsport,
  evenementVersFifa,
  diagnostiquerOddsRelay,
  recupererMatchsFifa1xBet
};
