'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../serveur.js'), 'utf8');

assert.match(
  source,
  /chercherEquipe\(donnees\.statistiques,\s*equipe1\)/
);
assert.match(
  source,
  /chercherEquipe\(donnees\.statistiques,\s*equipe2\)/
);
assert.match(
  source,
  /if \(etat\.quotaMensuelEpuise\)\s*\{\s*if \(servirCachePerime\(\)\) return;/
);
assert.match(source, /QUOTA_EPUISE_SANS_CACHE/);

process.stdout.write('Flux analyse FIFA et verrou quota : 4 vérifications réussies.\n');
