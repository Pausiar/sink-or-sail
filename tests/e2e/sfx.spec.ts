import { expect, test, type Page } from 'playwright/test';
import { pause, waitReady } from './helpers/game';

// Efectos, música y lluvia (PLAN.md M12.3 y M12.4). Semilla 1: el aviso del kraken hacia 730 s. Semilla 2: tormenta y
// kraken a la vez hacia 800 s. Las medidas de sonido las da `__game.audio()`; la escucha es humana (pendiente).

type Audio = {
  state: string;
  liveNodes: number;
  voices: number;
  holeLoops: number;
  music: { intensity: number; pending: number; appliedAtS: number } | null;
  stormOn: boolean;
  krakenOn: boolean;
  peak: Record<'master' | 'music' | 'sfx' | 'ambience' | 'ui', number>;
  rms: Record<'master' | 'music' | 'sfx' | 'ambience' | 'ui', number>;
} | null;

const audioStats = (page: Page): Promise<Audio> => page.evaluate(() => window.__game!.audio());

async function gesture(page: Page): Promise<void> {
  await page.locator('#game').click();
  await expect
    .poll(async () => (await audioStats(page))?.state ?? 'none', { timeout: 10_000 })
    .toBe('running');
}

/** Doce agujeros: pequeños, medianos y grandes, para que los chorros suenen a la vez. */
const HOLES = Array.from({ length: 12 }, (_, i) => ({ slotId: i, size: (['small', 'medium', 'large'] as const)[i % 3]! }));

test('el aviso del kraken pasa la música a la capa 3 en un compás', async ({ page }) => {
  await page.goto('/?seed=1');
  await waitReady(page);
  await gesture(page);
  await page.waitForTimeout(800);
  await page.evaluate(() => window.__game!.setTime(730));
  // Un compás son 2,5 s; el cambio se aplica en el siguiente. Damos margen de dos compases en tiempo real.
  await expect
    .poll(async () => (await audioStats(page))?.music?.intensity ?? -1, { timeout: 6_000, intervals: [100] })
    .toBe(3);
});

test('el máster no pasa de -1 dBFS en la escena más ruidosa (tormenta, kraken y agujeros)', async ({ page }) => {
  await page.goto('/?seed=2');
  await waitReady(page);
  await gesture(page);
  await page.evaluate((holes) => {
    window.__game!.openHoles(holes);
    window.__game!.setTime(800);
    window.__game!.step(2);
  }, HOLES);
  await page.waitForTimeout(800);
  let peak = 0;
  let sawStorm = false;
  let sawKraken = false;
  let loops = 0;
  for (let i = 0; i < 40; i++) {
    const s = await audioStats(page);
    peak = Math.max(peak, s!.peak.master);
    sawStorm ||= s!.stormOn;
    sawKraken ||= s!.krakenOn;
    loops = Math.max(loops, s!.holeLoops);
    await page.waitForTimeout(100);
  }
  const db = 20 * Math.log10(peak || 1e-9);
  expect(sawStorm && sawKraken).toBe(true);
  // La sim puede abrir más agujeros durante la escena: al menos los nuestros, con un chorro por agujero.
  expect(loops).toBeGreaterThanOrEqual(HOLES.length);
  test.info().annotations.push({ type: 'escena', description: `pico=${db.toFixed(2)} dBFS agujeros=${loops}` });
  expect(db).toBeLessThan(-1);
});

test('los nodos vivos no crecen en 10 min de sim con eventos repetidos', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/?seed=2');
  await waitReady(page);
  await gesture(page);
  await page.evaluate((holes) => {
    window.__game!.openHoles(holes);
    window.__game!.setTime(500);
  }, HOLES);
  await page.waitForTimeout(2000);
  // Residuo en reposo: se pausa la sim (no hay eventos nuevos), se espera a que acaben las notas, truenos y crujidos
  // en vuelo (el trueno más lejano suena ~8,7 s después del destello y dura 3,5 s: ~12,2 s) y se mide. Un chorro son 4 nodos y se descuenta.
  const restResidual = async (): Promise<{ r: number; a: NonNullable<Audio> }> => {
    await pause(page);
    await page.waitForTimeout(13_000);
    const a = await audioStats(page);
    return { r: a!.liveNodes - 4 * a!.holeLoops, a: a! };
  };
  const base = await restResidual();
  let maxVoices = 0;
  let maxTransient = base.r;
  // 600 s de sim en 3 ventanas de 200 s (20 lotes de 10 s cada una), con frames reales entre lotes.
  const windows: number[] = [];
  let end = base;
  for (let w = 0; w < 3; w++) {
    for (let i = 0; i < 20; i++) {
      await page.evaluate(() => window.__game!.step(600));
      await page.waitForTimeout(120);
      const a = await audioStats(page);
      maxVoices = Math.max(maxVoices, a!.voices);
      maxTransient = Math.max(maxTransient, a!.liveNodes - 4 * a!.holeLoops);
    }
    end = await restResidual();
    windows.push(end.r);
    console.log(`reposo ventana ${w}: residuo=${end.r} nodos=${end.a.liveNodes} musica=${JSON.stringify(end.a.music)} tormenta=${end.a.stormOn} kraken=${end.a.krakenOn}`);
  }
  test.info().annotations.push({
    type: 'nodos',
    description: `base reposo=${base.r} ventanas reposo=${windows.join(',')} pico transitorio=${maxTransient} chorros ${base.a.holeLoops}->${end.a.holeLoops} nodos final=${end.a.liveNodes}`,
  });
  console.log(test.info().annotations.map((a) => a.description).join('\n'));
  expect(maxVoices).toBeLessThanOrEqual(32);
  // El residuo en reposo vuelve a la base (tolerancia 4): si no, hay una fuga.
  expect(Math.abs(windows[2]! - base.r)).toBeLessThanOrEqual(4);
  // Y no crece de forma monótona entre ventanas (una fuga lenta lo haría).
  expect(windows[0]! < windows[1]! && windows[1]! < windows[2]!).toBe(false);
  // Pico transitorio: como mucho 32 voces del pool con unos 8 nodos cada una (tope por construcción).
  expect(maxTransient - base.r).toBeLessThanOrEqual(32 * 8);
  expect(end.a.holeLoops).toBeGreaterThanOrEqual(HOLES.length);
});
