'use strict';
const fifa = /\b(fifa|efootball|esoccer|e-soccer|volta|fc\s*2[3-9])\b/i;
async function diagnosticFixtureOdds() {
  const base = 'https://fixtureodds.com/api/v1/1xbet';
  const result = { source: 'FixtureOdds', mode: 'demo', couvertureFifaConfirmee: false };
  for (const resource of ['leagues', 'fixtures']) {
    try {
      const response = await fetch(base + '/' + resource, {
        headers: { Authorization: 'Bearer demo', Accept: 'application/json' },
        signal: AbortSignal.timeout(15000)
      });
      const body = await response.json();
      const rows = Array.isArray(body.data) ? body.data : [];
      const matches = rows.filter(row => fifa.test(JSON.stringify([row.name, row.league?.name, row.home, row.away])));
      result[resource] = { http: response.status, total: rows.length, candidats: matches.slice(0, 50),
        erreur: response.ok ? null : (body.error?.code || 'HTTP_' + response.status),
        pagination: Boolean(body.meta?.nextCursor) };
      if (matches.length) result.couvertureFifaConfirmee = true;
    } catch (error) {
      result[resource] = { erreur: error.message };
    }
  }
  return result;
}
module.exports = diagnosticFixtureOdds;
