import { expect, test } from 'playwright/test';
import { pause, waitReady } from './helpers/game';

// Amenazas del mar (PLAN.md M10.4) con la semilla 1 (kraken sí; llega a los 740 s): el aviso (burbujas y tentáculos
// dibujados) ocurre antes del primer golpe, y un tiburón activo tiene vista.

test('kraken: aviso y tentáculos dibujados antes del primer golpe', async ({ page }) => {
  await page.goto('/?seed=1');
  await waitReady(page);
  await pause(page);
  await page.evaluate(() => {
    window.__game!.setTime(730);
    window.__game!.step(2);
  });
  const warning = await page.evaluate(() => window.__game!.threatStats());
  expect(warning.bubbles).toBeGreaterThan(0);
  expect(warning.tentaclesDrawn).toBe(0);

  await page.evaluate(() => {
    window.__game!.setTime(739.5);
    window.__game!.step(1);
  });
  let sawWarn = false;
  let drawnBeforeStrike = false;
  let struck = false;
  // Lotes de 6 pasos (0,1 s): el aviso dura 1,2 s, así que ningún lote se lo salta; los eventos se acumulan entre lecturas.
  for (let i = 0; i < 300 && !struck; i++) {
    const r = await page.evaluate(() => {
      window.__game!.step(6);
      return { ev: JSON.stringify(window.__game!.events()), stats: window.__game!.threatStats() };
    });
    if (r.ev.includes('"TentacleWarn"')) sawWarn = true;
    if (r.ev.includes('"TentacleStrike"')) struck = true;
    if (!struck && r.stats.tentaclesDrawn > 0) drawnBeforeStrike = true;
  }
  expect(sawWarn).toBe(true);
  expect(drawnBeforeStrike).toBe(true);
  expect(struck).toBe(true);
});

test('tiburón activo tiene vista', async ({ page }) => {
  await page.goto('/?seed=1');
  await waitReady(page);
  await pause(page);
  await page.evaluate(() => {
    window.__game!.setTime(275);
    window.__game!.step(2);
  });
  const stats = await page.evaluate(() => window.__game!.threatStats());
  expect(stats.sharks).toBeGreaterThan(0);
});
