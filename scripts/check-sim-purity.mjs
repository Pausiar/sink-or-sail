// Comprueba la pureza de src/sim y src/shared: sin RNG global, reloj, DOM ni imports de src/client.
// Sale con código 1 y muestra archivo:línea si encuentra alguna infracción.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const DIRS = ['src/sim', 'src/shared'];
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs'];

const RULES = [
  { name: 'Math.random', re: /\bMath\.random\b/ },
  { name: 'Date', re: /\bDate\./ },
  { name: 'new Date', re: /\bnew Date\b/ },
  { name: 'performance', re: /\bperformance\./ },
  { name: 'window', re: /\bwindow\b/ },
  { name: 'document', re: /\bdocument\b/ },
  { name: 'requestAnimationFrame', re: /\brequestAnimationFrame\b/ },
  // Import hacia src/client: from '../client/x', from 'src/client', import('../client'), require('...client/...').
  { name: 'import de src/client', re: /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"][^'"]*(?:^|\/)client(?:\/|['"])/ },
];

function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listFiles(full));
    } else if (EXTENSIONS.some((ext) => entry.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

const violations = [];
let scanned = 0;
for (const dir of DIRS) {
  for (const file of listFiles(join(ROOT, dir))) {
    scanned++;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      // Se ignoran comentarios de línea completa y bloques de JSDoc.
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
      for (const rule of RULES) {
        if (rule.re.test(line)) {
          violations.push(`${relative(ROOT, file)}:${i + 1}: ${rule.name}: ${trimmed}`);
        }
      }
    });
  }
}

if (violations.length > 0) {
  console.error('check-sim-purity: se encontraron infracciones:');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log(`check-sim-purity: OK (${scanned} archivos en ${DIRS.join(', ')})`);
