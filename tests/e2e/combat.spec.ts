import { expect, test } from 'playwright/test';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { pause, step, waitReady } from './helpers/game';

// Golpe con el remo contra el saco (PLAN.md M8.4): el evento MeleeHit y su efecto de vista ocurren en el mismo step de
// sim. Un paso cada vez: por cada paso se compara el número de golpes de events() con los efectos disparados en fx().

type Fx = { hits: number; misses: number; log: readonly { kind: string; tick: number }[] };

test('el evento MeleeHit y el FX de golpe se disparan en el mismo step', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await pause(page);
  // Remo en la mano, de pie en cubierta frente al saco (z ≈ −1.0) a 2.0 m, mirando a −z.
  await page.evaluate(
    (deckY: number) => {
      const g = window.__game!;
      g.giveItems(['oar']);
      g.placePlayer({ frame: 'deck', feet: { x: -1.3, y: deckY, z: 1.0 }, yaw: Math.PI, pitch: 0 });
      g.step(2);
      g.events();
    },
    SHIP_SHAPE.deckY,
  );
  // Pulsa el botón primario un tick (flanco) y suéltalo: un swing del remo (0,9 s = 54 ticks).
  await page.evaluate(() => {
    const g = window.__game!;
    g.primary(true);
    g.step(1);
    g.primary(false);
  });

  const perStep: { hitsInStep: number; fxInStep: number; fxTickOk: boolean }[] = [];
  for (let i = 0; i < 60; i++) {
    const r = await page.evaluate(() => {
      const g = window.__game!;
      const before: Fx = g.fx();
      g.step(1);
      const ev = g.events() as { type: string }[];
      const after: Fx = g.fx();
      const tick = (g.state() as { tick: number }).tick;
      const fresh = after.log.slice(before.log.length);
      return {
        hitsInStep: ev.filter((e) => e.type === 'MeleeHit').length,
        fxInStep: after.hits - before.hits,
        fxTickOk: fresh.every((f) => f.tick === tick),
      };
    });
    perStep.push(r);
  }

  const totalHits = perStep.reduce((a, s) => a + s.hitsInStep, 0);
  expect(totalHits).toBe(1);
  for (const s of perStep) {
    expect(s.fxInStep).toBe(s.hitsInStep);
    expect(s.fxTickOk).toBe(true);
  }
});
