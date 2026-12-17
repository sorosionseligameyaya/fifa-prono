'use strict';
const fifa = /\b(fifa|efootball|esoccer|e-soccer|volta|fc\s*2[3-9])\b/i;
async function diagnosticFixtureOdds() {
  const response = await fetch('https://fixtureodds.com/api/coverage', {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('FixtureOdds couverture HTTP ' + response.status);
  const body = await response.json();
  const site = Array.isArray(body.sites) && body.sites.find(s => s.code === '1xbet');
  if (!site || !Array.isArray(site.leagueList)) throw new Error('Format couverture non reconnu');
  const catalogue = site.leagueList.map(l => ({
    id: l.id, name: l.name, country: l.country, upcomingFixtures: l.upcomingFixtures
  }));
  const ligues = site.leagueList.filter(l => fifa.test(String(l.name || '')));
  return { source: 'FixtureOdds', site: '1xbet', dateSource: body.generatedAt || null,
    totalLiguesCatalogue: catalogue.length, catalogue, couvertureFifaConfirmee: ligues.length > 0,
    totalLiguesFifa: ligues.length, ligues,
    rencontresAnnoncees: ligues.reduce((n,l) => n + (Number(l.upcomingFixtures) || 0), 0),
    remarque: 'Couverture annoncée uniquement ; ne confirme ni les scores ni les cotes ni le direct.' };
}
module.exports = diagnosticFixtureOdds;
