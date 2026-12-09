import { expect, test } from 'playwright/test';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { hash, pause, state, step, waitReady } from './helpers/game';

const SHOT_DIR = resolve(process.cwd(), 'test-results');
const SHOT_PATH = resolve(SHOT_DIR, 'm0.png');

test('carga sin errores, avanza la sim y dibuja algo', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto('/');
  await waitReady(page);
  await pause(page);

  const before = await state(page);
  await step(page, 120);
  const after = await state(page);
  expect(after.tick - before.tick).toBe(120);
  expect(after.timeS - before.timeS).toBeCloseTo(2, 6);

  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: SHOT_PATH });

  // Se decodifica el PNG dentro del navegador y se cuentan colores en una muestra de píxeles.
  const b64 = (await readFile(SHOT_PATH)).toString('base64');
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
  expect(distinct, 'la captura debe tener al menos 2 colores').toBeGreaterThanOrEqual(2);

  expect(problems).toEqual([]);
});

test('determinismo basico: pausa y step avanzan exactamente', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await pause(page);

  const s0 = await state(page);
  const h0 = await hash(page);
  await step(page, 30);
  const s1 = await state(page);
  const h1 = await hash(page);

  expect(s1.tick - s0.tick).toBe(30);
  expect(Number.isInteger(h1) && h1 >= 0 && h1 < 2 ** 32).toBe(true);
  expect(h1).not.toBe(h0);
});
