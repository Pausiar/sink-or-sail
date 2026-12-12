import { expect, test, type Page } from 'playwright/test';
import { pause, waitReady } from './helpers/game';

// Audio del cliente (PLAN.md M12.1 y M12.2) con la semilla 1. El contexto arranca con el primer gesto; el océano llega
// al máster; los nodos y las voces están acotados; el máster no pasa de -1 dBFS en tormenta con kraken; y el ambiente
// en tormenta tiene más de el doble de RMS que en calma.

type Audio = {
  state: string;
  liveNodes: number;
  voices: number;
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

test('el contexto arranca tras el primer gesto y el océano llega al máster', async ({ page }) => {
  await page.goto('/?seed=1');
  await waitReady(page);
  await pause(page);
  expect(await audioStats(page)).toBeNull();
  await gesture(page);
  await page.waitForTimeout(1500);
  const s = await audioStats(page);
  expect(s!.rms.master).toBeGreaterThan(0);
  expect(s!.rms.ambience).toBeGreaterThan(0);
});

test('nodos vivos y voces acotados al correr la sim con audio activo', async ({ page }) => {
  await page.goto('/?seed=1');
  await waitReady(page);
  await gesture(page);
  await page.evaluate(() => window.__game!.setTime(500));
  await page.waitForTimeout(3000);
  const base = await audioStats(page);
  let maxVoices = 0;
  let maxNodes = 0;
  // 60 s de sim en 10 lotes de 6 s, con frames reales entre lotes para que el audio actualice (crujidos incluidos).
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => window.__game!.step(360));
    await page.waitForTimeout(400);
    const s = await audioStats(page);
    maxVoices = Math.max(maxVoices, s!.voices);
    maxNodes = Math.max(maxNodes, s!.liveNodes);
  }
  const end = await audioStats(page);
  expect(maxVoices).toBeLessThanOrEqual(32);
  // Un crujido vivo son 7 nodos: el final no puede quedar muy por encima de la base (no hay fugas).
  expect(end!.liveNodes - base!.liveNodes).toBeLessThanOrEqual(14);
  expect(maxNodes - base!.liveNodes).toBeLessThanOrEqual(60);
});

test('el máster no pasa de -1 dBFS con tormenta y kraken', async ({ page }) => {
  // Con la semilla 2 hay kraken y tormenta a la vez (hacia 790 s); con la 1 no coinciden.
  await page.goto('/?seed=2');
  await waitReady(page);
  await gesture(page);
  await page.evaluate(() => window.__game!.setTime(800));
  await page.waitForTimeout(500);
  let peak = 0;
  let sawStorm = false;
  let sawKraken = false;
  for (let i = 0; i < 30; i++) {
    const s = await audioStats(page);
    peak = Math.max(peak, s!.peak.master);
    sawStorm ||= s!.stormOn;
    sawKraken ||= s!.krakenOn;
    await page.waitForTimeout(100);
  }
  const db = 20 * Math.log10(peak || 1e-9);
  expect(sawStorm && sawKraken).toBe(true);
  expect(db).toBeLessThan(-1);
  test.info().annotations.push({ type: 'escena', description: `tormenta=${sawStorm} kraken=${sawKraken} pico=${db.toFixed(2)} dBFS` });
});

test('el ambiente en tormenta tiene más del doble de RMS que en calma', async ({ page }) => {
  await page.goto('/?seed=1');
  await waitReady(page);
  await gesture(page);
  const meanRms = async (): Promise<number> => {
    let sum = 0;
    for (let i = 0; i < 8; i++) {
      sum += (await audioStats(page))!.rms.ambience;
      await page.waitForTimeout(150);
    }
    return sum / 8;
  };
  await page.evaluate(() => window.__game!.setTime(100));
  await page.waitForTimeout(3000);
  const calm = await meanRms();
  await page.evaluate(() => window.__game!.setTime(500));
  await page.waitForTimeout(3000);
  const storm = await meanRms();
  test.info().annotations.push({ type: 'rms', description: `calma=${calm.toFixed(4)} tormenta=${storm.toFixed(4)} ratio=${(storm / calm).toFixed(2)}` });
  expect(storm).toBeGreaterThan(2 * calm);
});
