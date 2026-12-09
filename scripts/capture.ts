/**
 * Capturas de referencia de un hito: `npm run capture -- --milestone M1`.
 * Construye con VITE_TEST=1, sirve `vite preview` en un puerto libre y guarda
 * captures/<hito>/<look>-<camera>.png (1280x720). Sale con código 1 si algo falla o si una
 * captura es de un solo color. El servidor se para siempre al terminar.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { CHROMIUM_ARGS, chromiumExecutable } from '../tests/e2e/helpers/launch';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOOKS = ['clear', 'overcast', 'storm', 'dusk'] as const;
const CAMERAS = ['ocean-low', 'ocean-high'] as const;
const SHOT_WIDTH = 1280;
const SHOT_HEIGHT = 720;
const STEP_TICKS = 30;
const READY_TIMEOUT_MS = 30_000;
const SERVER_TIMEOUT_MS = 30_000;

/** Lee `--milestone <id>` (p. ej. M1) de los argumentos. */
function parseMilestone(argv: readonly string[]): string {
  const i = argv.indexOf('--milestone');
  const value = i >= 0 ? argv[i + 1] : undefined;
  if (!value || !/^M\d+$/.test(value)) {
    throw new Error('uso: npm run capture -- --milestone M1');
  }
  return value;
}

/** Puerto TCP libre elegido por el sistema. */
function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.on('error', rej);
    srv.listen(0, () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        rej(new Error('no se pudo reservar un puerto'));
        return;
      }
      const port = addr.port;
      srv.close(() => res(port));
    });
  });
}

/** Espera a que el servidor responda 200 en la URL dada. */
async function waitHttp(url: string): Promise<void> {
  const deadline = Date.now() + SERVER_TIMEOUT_MS;
  for (;;) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // Todavía no escucha.
    }
    if (Date.now() > deadline) throw new Error(`vite preview no respondió en ${SERVER_TIMEOUT_MS} ms`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** true si todos los píxeles de la captura tienen el mismo color. */
async function isSingleColor(probe: Page, file: string): Promise<boolean> {
  const b64 = readFileSync(file).toString('base64');
  return probe.evaluate(async (data) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('sin contexto 2d');
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 4; i < px.length; i += 4) {
      if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) return false;
    }
    return true;
  }, b64);
}

async function main(): Promise<void> {
  const milestone = parseMilestone(process.argv.slice(2));
  const outDir = resolve(ROOT, 'captures', milestone);

  const build = spawnSync('npm', ['run', 'build'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, VITE_TEST: '1' },
  });
  if (build.status !== 0) throw new Error('la construcción falló');

  const port = await freePort();
  const viteBin = resolve(ROOT, 'node_modules/vite/bin/vite.js');
  const server: ChildProcess = spawn(
    process.execPath,
    [viteBin, 'preview', '--port', String(port), '--strictPort'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  const failures: string[] = [];
  const browser = await chromium
    .launch({ executablePath: chromiumExecutable(), args: CHROMIUM_ARGS, headless: true })
    .catch((err: unknown) => {
      server.kill();
      throw err;
    });
  try {
    const baseUrl = `http://localhost:${port}/`;
    await waitHttp(baseUrl);
    mkdirSync(outDir, { recursive: true });

    const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
    const probe = await browser.newPage();
    page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') failures.push(`console.error: ${m.text()}`);
    });

    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, {
      timeout: READY_TIMEOUT_MS,
      polling: 100,
    });

    for (const look of LOOKS) {
      for (const camera of CAMERAS) {
        const name = `${look}-${camera}`;
        await page.evaluate(
          ([l, c, n]) => {
            const g = window.__game;
            if (!g) throw new Error('window.__game no existe');
            g.pause();
            g.look(l);
            g.camera(c);
            g.step(n);
          },
          [look, camera, STEP_TICKS] as const,
        );
        const file = resolve(outDir, `${name}.png`);
        await page.screenshot({ path: file });
        const single = await isSingleColor(probe, file);
        console.log(`${name}: ${file}${single ? ' (UN SOLO COLOR)' : ''}`);
        if (single) failures.push(`captura de un solo color: ${name}`);
      }
    }
    await page.close();
    await probe.close();
  } finally {
    await browser.close();
    server.kill();
  }

  if (failures.length > 0) {
    console.error('\ncapture: fallos:');
    for (const f of failures) console.error('  ' + f);
    process.exitCode = 1;
  } else {
    console.log(`\ncapture: ${LOOKS.length * CAMERAS.length} capturas en ${outDir}`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
