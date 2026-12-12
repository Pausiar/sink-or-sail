import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from 'playwright/test';

const CAPTURE_DIR = resolve(process.cwd(), 'captures', 'M13');
import { waitReady } from './helpers/game';

const seedOf = (page: Page): Promise<number> => page.evaluate(() => window.__game!.seed);
const phaseOf = (page: Page): Promise<string> => page.evaluate(() => window.__game!.appPhase());

/** Partida desde el título con semilla aleatoria. */
async function startFromTitle(page: Page): Promise<void> {
  await page.goto('/?menu=1');
  await waitReady(page);
  await page.getByRole('button', { name: 'Zarpar' }).click();
  await page.waitForFunction(() => window.__game!.appPhase() === 'playing', undefined, { timeout: 20_000 });
}

/** Fuerza el fin, espera la cinemática (5 s) y los resultados. */
async function endAndWaitResults(page: Page, kind: 'won' | 'lost'): Promise<void> {
  await page.evaluate((k) => window.__game!.forceEnd(k), kind);
  await expect(page.getByRole('button', { name: 'Otra vez' })).toBeVisible({ timeout: 30_000 });
}

test('título → jugar → derrota forzada → resultados → Otra vez: semilla distinta, sin recarga', async ({ page }) => {
  test.setTimeout(240_000);
  await startFromTitle(page);
  await page.evaluate(() => {
    (window as unknown as { __noReload: number }).__noReload = 42;
  });
  const first = await seedOf(page);
  await endAndWaitResults(page, 'lost');
  await expect(page.getByText('DERROTA', { exact: true })).toBeVisible();
  mkdirSync(CAPTURE_DIR, { recursive: true });
  await page.screenshot({ path: resolve(CAPTURE_DIR, 'resultados-derrota-1280x720.png') });
  await expect(page.getByText('Comida de peces')).toBeVisible();
  await page.getByRole('button', { name: 'Otra vez' }).click();
  await page.waitForFunction(() => window.__game!.resultsVisible() === false, undefined, { timeout: 20_000 });
  expect(await phaseOf(page)).toBe('playing');
  expect(await seedOf(page)).not.toBe(first);
  expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload)).toBe(42);
});

test('Misma semilla repite el mundo; Menú vuelve al título; victoria forzada muestra VICTORIA', async ({ page }) => {
  test.setTimeout(240_000);
  await startFromTitle(page);
  const seed = await seedOf(page);
  await endAndWaitResults(page, 'won');
  await expect(page.getByText('VICTORIA', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Misma semilla' }).click();
  await page.waitForFunction(() => window.__game!.resultsVisible() === false, undefined, { timeout: 20_000 });
  expect(await seedOf(page)).toBe(seed);
  await endAndWaitResults(page, 'lost');
  await page.getByRole('button', { name: 'Menú' }).click();
  await page.waitForFunction(() => window.__game!.appPhase() === 'menu', undefined, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: '¿Llegamos Ya, Capitán?' })).toBeVisible();
});

test('Cómo jugar muestra los controles y los cuatro consejos desde el título', async ({ page }) => {
  await page.goto('/?menu=1');
  await waitReady(page);
  await page.getByRole('button', { name: 'Cómo jugar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cómo jugar' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.sos-tips li')).toHaveCount(4);
  await expect(dialog.getByText('Las tablas tapan agujeros. Mantén E.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Volver' }).click();
  await expect(dialog).toBeHidden();
});

test('tres reinicios no dejan fugas: geometrías, texturas y nodos de audio vuelven a la base (±5 %)', async ({ page }) => {
  test.setTimeout(600_000);
  await startFromTitle(page);
  // Primera vuelta de calentamiento: la base se mide después de que el mundo y los materiales existan.
  await endAndWaitResults(page, 'lost');
  await page.getByRole('button', { name: 'Otra vez' }).click();
  await page.waitForFunction(() => window.__game!.resultsVisible() === false, undefined, { timeout: 20_000 });
  await page.waitForTimeout(1000);
  const base = await page.evaluate(() => ({ mem: window.__game!.renderMemory(), nodes: window.__game!.audio()?.liveNodes ?? 0 }));
  const within = (v: number, b: number, abs = 0): boolean => Math.abs(v - b) <= Math.max(0.05 * b, abs);
  for (let i = 0; i < 3; i++) {
    await endAndWaitResults(page, i % 2 === 0 ? 'lost' : 'won');
    await page.getByRole('button', { name: 'Otra vez' }).click().catch(async () => {
      await page.getByRole('button', { name: 'Misma semilla' }).click();
    });
    await page.waitForFunction(() => window.__game!.resultsVisible() === false, undefined, { timeout: 20_000 });
    await page.waitForTimeout(1000);
    const now = await page.evaluate(() => ({ mem: window.__game!.renderMemory(), nodes: window.__game!.audio()?.liveNodes ?? 0 }));
    console.log(`FUGAS vuelta ${i + 1}: geom ${now.mem.geometries} (base ${base.mem.geometries}), tex ${now.mem.textures} (base ${base.mem.textures}), nodos ${now.nodes} (base ${base.nodes})`);
    expect(within(now.mem.geometries, base.mem.geometries), 'geometrías').toBe(true);
    expect(within(now.mem.textures, base.mem.textures), 'texturas').toBe(true);
    expect(within(now.nodes, base.nodes, 10), 'nodos de audio').toBe(true);
  }
});
