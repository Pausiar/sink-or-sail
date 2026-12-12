import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from 'playwright/test';
import { TUNING } from '../../src/shared/tuning';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { generateWorld, type RockSpec } from '../../src/sim/world/worldGen';
import type { HoleOpenedEvent } from '../../src/sim/core/events';
import { pause, state, step, waitReady, type SimSnapshot } from './helpers/game';

// Bucle central (PLAN.md M6.7): chocar → aviso de vía de agua y agua subiendo; parchear con E mantenida y tablas;
// victoria; derrota por hundimiento; R reinicia con una simulación nueva. El avance es con __game.step (no depende
// de fps). La entrada de E, G, Q y 1–5 es de teclado real. Semilla fija (?seed=7): el mundo sale de generateWorld(7).

const SEED = 7;
const SHOT_DIR = resolve(process.cwd(), 'captures', 'M6');
const world = generateWorld(SEED);

/** Subconjunto del estado que usa este spec (casco e inventario). */
interface CoreSnap extends SimSnapshot {
  hull: { structure: number; floodL: number; holes: { slotId: number; size: string }[]; sinking: boolean };
  players: (SimSnapshot['players'][number] & { inventory: { planks: number } })[];
}

/** Primera roca de mar abierto a 300–900 m de la salida y de al menos 3 m de radio. */
function pickRock(): RockSpec {
  for (const g of world.rockGroups) {
    if (g.origin !== 'openSea') continue;
    for (const r of g.rocks) {
      const d = Math.hypot(r.x - world.start.x, r.z - world.start.z);
      if (d > 300 && d < 900 && r.r >= 3) return r;
    }
  }
  throw new Error('core-loop: no hay roca de mar abierto para la semilla de prueba');
}

/** Pose de parche desde la bodega para la ranura `slotId`: junto a la pared, mirando a la ranura (ver NOTES.md, M6.7). */
function patchPose(slotId: number): { frame: 'deck'; feet: { x: number; y: number; z: number }; yaw: number; pitch: number } {
  const p = SHIP_SHAPE.holeSlots[slotId]!.position;
  const feet = { x: Math.sign(p.x) * 1.0, y: SHIP_SHAPE.hold.floorY, z: p.z };
  const eye = { x: feet.x, y: feet.y + TUNING.player.eyeHeightM, z: feet.z };
  const dx = p.x - eye.x;
  const dy = p.y - eye.y;
  const dz = p.z - eye.z;
  return { frame: 'deck', feet, yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

/** Litros de la bodega según el texto del HUD (panel de estado). */
async function waterFromHud(page: Page): Promise<number> {
  const text = (await page.getByTestId('hud-water').textContent()) ?? '';
  const m = /Agua: (\d+)/.exec(text);
  if (!m) throw new Error(`hud-water sin cifra: "${text}"`);
  return Number(m[1]);
}

test.use({ viewport: { width: 1280, height: 720 } });

test('chocar contra una roca abre una vía de agua: el HUD avisa, el agua sube y el parche con E cierra el agujero', async ({
  page,
}) => {
  await page.goto(`/?seed=${SEED}`);
  await waitReady(page);
  await pause(page);

  // Choque: el barco llega a 4 m/s con la proa contra la roca (teletransporte con el gancho placeShip).
  const rock = pickRock();
  const yaw = Math.atan2(rock.x - world.start.x, rock.z - world.start.z);
  const cx = rock.x - Math.sin(yaw) * (rock.r + 8);
  const cz = rock.z - Math.cos(yaw) * (rock.r + 8);
  await page.evaluate((p) => window.__game!.placeShip(p.x, p.z, p.yaw, 4), { x: cx, z: cz, yaw });
  await step(page, 20);

  const events = (await page.evaluate(() => window.__game!.events())) as { type: string }[];
  expect(events.some((e) => e.type === 'ShipCollided')).toBe(true);
  expect(events.some((e) => e.type === 'HoleOpened')).toBe(true);

  // Aviso de vía de agua y agua subiendo (el agujero bajo la flotación entra con el barco en marcha).
  await expect(page.getByTestId('hud-leak')).toBeVisible();
  await expect(page.getByTestId('hud-leak')).toHaveText('¡VÍA DE AGUA!');
  await page.screenshot({ path: resolveShot('hud-leak.png') });
  const waterA = await waterFromHud(page);
  // El aviso dura 2 s de sim (120 ticks) desde el agujero: pasados 120 ticks ya no está, salvo que se abra otro agujero.
  await step(page, 120);
  const waterB = await waterFromHud(page);
  expect(waterA).toBeGreaterThan(0);
  expect(waterB).toBeGreaterThan(waterA);
  const later = (await page.evaluate(() => window.__game!.events())) as { type: string }[];
  if (!later.some((e) => e.type === 'HoleOpened')) await expect(page.getByTestId('hud-leak')).toBeHidden();

  // Parche del agujero del choque (el que abrió el HoleOpened de este golpe), desde la bodega.
  const opened = events.find((e) => e.type === 'HoleOpened') as HoleOpenedEvent | undefined;
  expect(opened).toBeDefined();
  const slotId = opened!.slotId;
  const slot = SHIP_SHAPE.holeSlots[slotId]!;
  expect(slot.belowWaterline).toBe(true);
  await page.evaluate((pose) => window.__game!.placePlayer(pose), patchPose(slotId));
  await step(page, 1);
  await expect(page.getByTestId('hud-arrow')).toBeVisible();
  await expect(page.getByTestId('hud-arrow')).toContainText('Agujero a');
  await page.screenshot({ path: resolveShot('hud-hold.png') });

  // E mantenida con el teclado real: un mediano lleva 2,5 s (150 ticks) con 2 tablas.
  await page.keyboard.down('KeyE');
  await step(page, 160);
  await page.keyboard.up('KeyE');
  const snap = (await state(page)) as CoreSnap;
  expect(snap.hull.holes.some((h) => h.slotId === slotId)).toBe(false);
  expect(snap.players[0]!.inventory.planks).toBe(4);
  await expect(page.getByTestId('hud-counters')).toHaveText('Tablas: 4 · Brea: 0');
});

test('llegar a la bocana muestra la pantalla de victoria', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await waitReady(page);
  await pause(page);

  // 40 m antes de la bocana, dentro de la zona de victoria de 80 m, quieto.
  const yaw = Math.atan2(world.port.x - world.start.x, world.port.z - world.start.z);
  const x = world.port.x - Math.sin(yaw) * 40;
  const z = world.port.z - Math.cos(yaw) * 40;
  await page.evaluate((p) => window.__game!.placeShip(p.x, p.z, p.yaw, 0), { x, z, yaw });
  await step(page, 1);

  expect((await state(page)).phase).toBe('won');
  // Pantalla de resultados (M13.4): cinemática de 5 s de reloj de pared y luego el panel con el título y el rango.
  const results = page.getByTestId('results');
  await expect(results).toBeVisible();
  await expect(results.getByRole('heading', { name: 'VICTORIA' })).toBeVisible({ timeout: 15_000 });
  await expect(results.locator('.sos-rank')).toContainText('Rango:');
  await page.screenshot({ path: resolveShot('hud-won.png') });
});

test('hundirse muestra la derrota tras 6 s de sim; R reinicia con una simulación nueva, 3 veces seguidas', async ({
  page,
}) => {
  await page.goto(`/?seed=${SEED}`);
  await waitReady(page);
  await pause(page);

  for (let round = 1; round <= 3; round++) {
    // 6000 L en la bodega: el hundimiento empieza en el siguiente tick y la derrota llega a los 6 s de sim.
    await page.evaluate(() => window.__game!.setFloodL(6000));
    await step(page, 300);
    expect((await state(page)).phase).toBe('playing');
    await step(page, 80);
    expect((await state(page)).phase).toBe('lost');
    const results = page.getByTestId('results');
    await expect(results.getByRole('heading', { name: 'DERROTA' })).toBeVisible({ timeout: 15_000 });
    await expect(results.getByRole('button', { name: 'Otra vez' })).toBeVisible();
    if (round === 1) await page.screenshot({ path: resolveShot('hud-lost.png') });

    // R: la sim anterior se libera (dispose) y se crea una nueva con la misma semilla; el tick vuelve a 0.
    await page.keyboard.press('KeyR');
    await page.waitForFunction(() => (window.__game!.state() as { tick: number }).tick === 0);
    const fresh = (await state(page)) as CoreSnap;
    expect(fresh.phase).toBe('playing');
    expect(fresh.hull.floodL).toBe(0);
    expect(fresh.seed).toBe(SEED);
    await expect(page.getByTestId('results')).toBeHidden();
    expect(await page.evaluate(() => window.__game!.disposedSims())).toBe(round);
  }

  // La sim nueva funciona: avanza y responde a los hooks.
  await step(page, 10);
  expect((await state(page)).tick).toBe(10);
});

/** Ruta de una captura del HUD en captures/M6 (se crea si falta). */
function resolveShot(name: string): string {
  mkdirSync(SHOT_DIR, { recursive: true });
  return resolve(SHOT_DIR, name);
}
