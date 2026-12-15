const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('public/index.html', 'utf8');
const scripts = [...html.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script>/gi)];

if (scripts.length === 0) {
  throw new Error('Aucun script intégré trouvé dans public/index.html.');
}

let erreurs = 0;

scripts.forEach((match, index) => {
  const code = match[1].trim();
  if (!code) return;

  try {
    new vm.Script(code, { filename: 'public/index.html:inline-script-' + (index + 1) });
    process.stdout.write('OK — script intégré ' + (index + 1) + '\\n');
  } catch (error) {
    erreurs++;
    process.stderr.write('ERREUR — script intégré ' + (index + 1) + ' : ' + error.message + '\\n');
  }
});

if (erreurs > 0) {
  process.exitCode = 1;
} else {
  process.stdout.write('Vérification syntaxique de l’interface terminée.\\n');
}
