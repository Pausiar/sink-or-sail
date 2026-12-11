import { expect, test } from 'playwright/test';
import { generateWorld } from '../../src/sim/world/worldGen';
import { buildIslandField, sampleIslandHeight } from '../../src/sim/world/islands';
import { pause, waitReady } from './helpers/game';

// Vistas de enemigos (PLAN.md M9.5): un enemigo recién creado tiene su vista en el mismo marco, y un golpe recibido
// (PlayerHit) enciende la viñeta de daño en el mismo paso de sim.

test('enemigo creado tiene vista y un golpe enciende la viñeta en el mismo paso', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await pause(page);
  // Jugador a pie en el centro de la isla más cercana al inicio (su suelo, no el nivel del mar).
  const seed = await page.evaluate(() => window.__game!.seed);
  const world = generateWorld(seed);
  const isl = world.islands.reduce((a, b) =>
    Math.hypot(a.x - world.start.x, a.z - world.start.z) <= Math.hypot(b.x - world.start.x, b.z - world.start.z) ? a : b,
  );
  const groundY = sampleIslandHeight(buildIslandField(isl), isl.x, isl.z);
  await page.evaluate(
    ([x, y, z]: readonly [number, number, number]) => {
      const g = window.__game!;
      g.placePlayer({ frame: 'world', feet: { x, y, z }, yaw: 0, pitch: 0 });
      g.step(2);
      g.events();
    },
    [isl.x, groundY, isl.z] as const,
  );

  // Un solo paso: la serpiente creada a 1 m tiene vista dibujada y su golpe enciende la viñeta en ese mismo paso.
  // (Hay serpientes naturales despiertas cerca de la isla: se comparan incrementos, no valores absolutos.)
  const before = await page.evaluate(() => window.__game!.enemyStats());
  await page.evaluate(() => window.__game!.spawnEnemy('serpent', 1.0));
  // La semilla es aleatoria por carga: la serpiente puede morder en cualquier paso cercano. Se avanza de uno en uno
  // hasta el primer golpe y se comprueba la vista, el contador y la viñeta en ese mismo paso.
  let hit = false;
  for (let i = 0; i < 600 && !hit; i++) {
    await page.evaluate(() => window.__game!.step(1));
    const stats = await page.evaluate(() => window.__game!.enemyStats());
    hit = stats.playerHits > before.playerHits;
    if (hit) {
      const hud = await page.evaluate(() => window.__game!.hudState());
      expect(stats.serpents).toBeGreaterThan(before.serpents);
  // Ningún enemigo despierto queda sin dibujar (el tope es el de la sim).
  expect(stats.skipped).toBe(0);
      expect(hud.damageHits).toBe(stats.playerHits);
      expect(hud.vignette).toBeGreaterThan(0);
    }
  }
  expect(hit).toBe(true);
});
