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
  // Le devis couvre une seule page. Ne jamais autoriser plusieurs pages payantes
  // sur la base du coût estimé pour une seule page.
  const limitePages = 1;
  const regions = Array.isArray(options.regions) && options.regions.length
    ? [...new Set(options.regions.map(r => String(r).toLowerCase()).filter(r => /^[a-z]{2,8}$/.test(r)))]
    : ['ci', 'global'];
  const autoriserAppelsPayants = options.autoriserAppelsPayants === true;
  const devisRegions = [];
  const parametresRegions = [];
  let soldeRestant = null;
  let pages = 0;
  let appelsPayants = 0;
  let coutTotal = 0;
  const evenements = [];
  const requetes = [];

  // Phase 1 : obtenir TOUS les devis avant le moindre appel payant.
  for (const region of regions) {
    const params = new URLSearchParams({
      region,
      sports: 'esports',
      bookmakers: '1xbet',
      commenceTimeFrom: maintenant.toISOString(),
      limit: '250'
    });
    const paramsDevis = new URLSearchParams(params);
    paramsDevis.set('quote', 'true');
    let devis;
    try {
      devis = await demander('/v2/odds/raw?' + paramsDevis.toString(), cle, fetchImpl);
    } catch (erreur) {
      // OddsRelay peut ne pas proposer un bookmaker dans une région donnée.
      // Cette indisponibilité régionale ne doit pas empêcher de vérifier les autres régions.
      if (erreur.status === 403 && erreur.code === 'bookmaker_not_in_region') {
        devisRegions.push({
          region,
          valide: false,
          compatible: false,
          cout: null,
          soldeRestant: null,
          code: erreur.code,
          message: '1xBet n’est pas disponible dans cette région OddsRelay.'
        });
        continue;
      }
      throw erreur;
    }
    parametresRegions.push({ region, params });
    const cout = Number(devis && devis.cost);
    const restantBrut = devis && devis.remaining;
    const restant = restantBrut === 'unlimited' ? Infinity : Number(restantBrut);

    if (!Number.isFinite(cout) || cout < 0 || !(Number.isFinite(restant) || restant === Infinity)) {
      devisRegions.push({
        region, valide: false, cout: null,
        soldeRestant: restantBrut ?? null,
        message: 'Coût ou solde non communiqué par OddsRelay.'
      });
      return {
        configure: true, etat: 'DEVIS_INCOMPLET', matchs: [], pages,
        appelsPayants, coutTotal: 0, coutEstimeTotal: null,
        soldeRestant: restantBrut ?? null, devisRegions,
        message: 'Devis incomplet. Aucun appel payant effectué.'
      };
    }

    soldeRestant = restantBrut;
    devisRegions.push({ region, valide: true, cout, soldeRestant: restantBrut });
  }

  const devisValides = devisRegions.filter(devis => devis.valide === true);
  if (devisValides.length === 0) {
    return {
      configure: true,
      etat: 'BOOKMAKER_INDISPONIBLE_DANS_LES_REGIONS',
      matchs: [],
      pages,
      appelsPayants: 0,
      coutTotal: 0,
      coutEstimeTotal: null,
      soldeRestant: null,
      devisRegions,
      regionsCompatibles: [],
      message: 'OddsRelay ne propose pas 1xBet dans les régions demandées. Aucun appel payant effectué.'
    };
  }

  const coutEstimeTotal = devisValides.reduce((total, devis) => total + devis.cout, 0);
  const soldesNumeriques = devisValides
    .map(d => d.soldeRestant === 'unlimited' ? Infinity : Number(d.soldeRestant))
    .filter(n => Number.isFinite(n) || n === Infinity);
  const soldeDisponible = soldesNumeriques.length ? Math.min(...soldesNumeriques) : 0;
  const soldeSuffisant = coutEstimeTotal <= soldeDisponible;
  for (const devis of devisRegions) {
    if (devis.valide) devis.suffisant = soldeSuffisant;
  }

  if (!soldeSuffisant) {
    return {
      configure: true, etat: 'JETONS_INSUFFISANTS', matchs: [], pages,
      appelsPayants: 0, coutTotal: 0, coutEstimeTotal,
      soldeRestant, devisRegions,
      coutRequis: coutEstimeTotal,
      message: 'Le coût cumulé des régions dépasse le solde OddsRelay. Aucun appel payant effectué.'
    };
  }

  if (!autoriserAppelsPayants) {
    return {
      configure: true,
      etat: 'DEVIS_EN_ATTENTE_VALIDATION',
      matchs: [],
      pages: 0,
      appelsPayants: 0,
      coutTotal: 0,
      coutEstimeTotal,
      soldeRestant,
      devisRegions,
      regionsVerifiees: parametresRegions.map(item => item.region),
      regionsIndisponibles: devisRegions.filter(d => !d.valide).map(d => d.region),
      message: 'Devis obtenus pour toutes les régions. Aucun appel payant effectué.'
    };
  }

  // Phase 2 : seulement après devis complets et validation du budget cumulé.
  for (const { region, params } of parametresRegions) {
    let cursor = null;
    let pagesRegion = 0;
    do {
      const paramsPage = new URLSearchParams(params);
      if (cursor) paramsPage.set('cursor', cursor);
      const reponse = await demander('/v2/odds/raw?' + paramsPage.toString(), cle, fetchImpl);
      appelsPayants += 1;
      coutTotal += devisRegions.find(d => d.region === region).cout;
      pages += 1;
      pagesRegion += 1;
      requetes.push({ region, page: pagesRegion, cout: devisRegions.find(d => d.region === region).cout, evenements: extraireTableau(reponse).length });
      evenements.push(...extraireTableau(reponse));
      cursor = reponse && reponse.meta ? reponse.meta.next_cursor : null;
    } while (cursor && pagesRegion < limitePages);
  }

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
    coutEstimeTotal,
    soldeRestant,
    devisRegions,
    evenementsScannes: evenements.length,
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
  const catalogueSportsParRegion = {};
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
      catalogueSportsParRegion[region] = sportsRegion;
      sportsParRegion[region] = sportsRegion.filter(estSportEsport);
      pagesSports += pagesSportsRegion;
    } catch (erreur) {
      erreursSports.push({ region, endpoint: 'sports', erreur: erreur.message });
      sportsParRegion[region] = [];
    }

    // Découverte pilotée par le vrai catalogue OddsRelay : ne jamais présenter
    // une clé codée en dur comme une compétition confirmée par le fournisseur.
    const evenementsRegion = [];
    const catalogue = catalogueSportsParRegion[region] || [];
    const clesCandidates = catalogue.filter(sport => {
      const key = String(sport.key || '').toLowerCase();
      const titre = [sport.title, sport.group, sport.description].filter(Boolean).join(' ').toLowerCase();
      return (key.startsWith('soccer_') || /football|soccer/i.test(titre) || /fifa|ea[\s_-]*sports|fc[\s_-]*2[4-9]/i.test(key + ' ' + titre)) &&
        /volta|virtual|fifa|ea[\s_-]*sports|e[\s_-]?football|fc[\s_-]*2[4-9]/i.test(key + ' ' + titre);
    });
    const sportsAInterroger = [
      { key: 'soccer', title: 'Préfixe soccer (contrôle large)' },
      ...clesCandidates.map(sport => ({ key: String(sport.key), title: sport.title || sport.group || sport.key }))
    ];
    const statsCles = [];
    for (const sport of sportsAInterroger) {
      const sportKey = sport.key;
      let cursor = null;
      let pagesSport = 0;
      let evenementsCle = 0;
      try {
        do {
          const params = new URLSearchParams({ region, sport: sportKey });
          if (cursor) params.set('cursor', cursor);
          const page = await demander('/v2/events?' + params.toString(), cle, fetchImpl);
          const donnees = extraireTableau(page);
          evenementsCle += donnees.length;
          evenementsRegion.push(...donnees.map(e => ({ ...e, _oddsrelay_region: region })));
          cursor = page && page.meta ? page.meta.next_cursor : null;
          pagesSport += 1;
        } while (cursor && pagesSport < 10);
        pagesEvenements += pagesSport;
        statsCles.push({ key: sportKey, titre: sport.title, evenements: evenementsCle, pages: pagesSport });
      } catch (erreur) {
        erreursSports.push({ region, endpoint: 'events', sport: sportKey, erreur: erreur.message });
        statsCles.push({ key: sportKey, titre: sport.title, evenements: null, erreur: erreur.message });
      }
    }
    clesFootballVirtuelParRegion[region] = statsCles;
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
    catalogueFootballVirtuelTrouveParRegion: Object.fromEntries(Object.entries(catalogueSportsParRegion).map(([region, liste]) => [region, liste.filter(s => /volta|virtual|fifa|ea[\s_-]*sports|e[\s_-]?football|fc[\s_-]*2[4-9]/i.test([s.key, s.title, s.group, s.description].filter(Boolean).join(' '))).map(s => ({ key: s.key, titre: s.title || s.group || s.key }))])),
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
