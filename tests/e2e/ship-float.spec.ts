import { expect, test } from 'playwright/test';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { CameraPresetName } from '../../src/client/render/camera';
import { pause, state, step, waitReady } from './helpers/game';

/** Capturas del M2: vista exterior, cubierta y bodega (1280x720). */
const SHOT_DIR = resolve(process.cwd(), 'captures', 'M2');
const SHOTS: readonly { camera: CameraPresetName; file: string }[] = [
  { camera: 'ship-side', file: 'outside.png' },
  { camera: 'ship-deck', file: 'deck.png' },
  { camera: 'ship-hold', file: 'hold.png' },
];
/** Ticks de asentamiento antes de medir (10 s de sim). */
const SETTLE_TICKS = 600;
/** Calado de diseño (m) y tolerancia con agua en calma/normal. */
const DRAFT_M = 1.6;
const DRAFT_TOL_M = 0.5;
/** Coste máximo de la sim por tick (ms), medido en el navegador. */
const MAX_SIM_MS_PER_TICK = 0.5;

/** true si todos los valores son números finitos (NaN llega como null en el JSON del estado). */
function finiteNumbers(values: readonly unknown[]): boolean {
  return values.every((v) => typeof v === 'number' && Number.isFinite(v));
}

test.use({ viewport: { width: 1280, height: 720 } });

test('el barco flota con la física de la sim y dibuja sus vistas', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto('/');
  await waitReady(page);
  await pause(page);

  await step(page, SETTLE_TICKS);
  const s = await state(page);
  expect(s.tick).toBeGreaterThanOrEqual(SETTLE_TICKS);
  expect(s.ship, 'el barco debe existir tras spawnShip').not.toBeNull();
  const ship = s.ship!;
  expect(finiteNumbers([ship.pos.x, ship.pos.y, ship.pos.z, ship.quat.x, ship.quat.y, ship.quat.z, ship.quat.w])).toBe(true);

  // Flotación: calado = altura del agua en el origen menos la quilla. Debe estar cerca del diseño.
  const waterY = await page.evaluate(() => window.__game?.waterHeightCPU(0, 0) ?? NaN);
  const draft = waterY - ship.pos.y;
  console.log(`ship-float: calado ${draft.toFixed(3)} m (diseño ${DRAFT_M} m)`);
  expect(Math.abs(draft - DRAFT_M), `calado ${draft.toFixed(3)} m`).toBeLessThan(DRAFT_TOL_M);

  // Coste de la sim: media por tick del último bloque de step (solo sim, sin render).
  const perf = await page.evaluate(() => window.__game?.perf());
  expect(perf, 'perf() debe estar disponible').toBeDefined();
  const msPerTick = (perf?.simMs ?? NaN) / SETTLE_TICKS;
  console.log(`ship-float: sim ${msPerTick.toFixed(3)} ms/tick`);
  expect(msPerTick, `coste de sim ${msPerTick.toFixed(3)} ms/tick`).toBeLessThan(MAX_SIM_MS_PER_TICK);

  mkdirSync(SHOT_DIR, { recursive: true });
  for (const shot of SHOTS) {
    // step(0) solo dibuja: la captura muestra el mismo tick que la medición.
    await page.evaluate((name) => {
      const g = window.__game;
      if (!g) throw new Error('window.__game no existe');
      g.camera(name);
      g.step(0);
    }, shot.camera);
    const file = resolve(SHOT_DIR, shot.file);
    await page.screenshot({ path: file });

    // La captura no puede ser de un solo color (cámara perdida o escena vacía).
    const b64 = (await readFile(file)).toString('base64');
    const distinct = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('sin contexto 2d');
      ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const seen = new Set<number>();
      for (let i = 0; i < pixels.length; i += 4 * 37) {
        seen.add(((pixels[i] ?? 0) << 16) | ((pixels[i + 1] ?? 0) << 8) | (pixels[i + 2] ?? 0));
      }
      return seen.size;
    }, b64);
    expect(distinct, `${shot.file} debe tener varios colores`).toBeGreaterThanOrEqual(4);
  }

  expect(problems).toEqual([]);
});
