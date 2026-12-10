import { expect, test, type Page } from 'playwright/test';
import { generateWorld } from '../../src/sim/world/worldGen';
import { pause, state, step, waitReady } from './helpers/game';

// Mundo visible (PLAN.md M5.5): draw calls en tres posiciones con semilla fija, y brújula con marcador de puerto
// que apunta al puerto real. Todo con la semilla 1 (?seed=1) para que las posiciones sean reproducibles.

const SEED = 1;
/** Límite de llamadas de dibujo en vista típica (PLAN.md M5.5). */
const DRAW_CALLS_MAX = 250;
/** Tolerancia del ángulo del marcador frente al rumbo real al puerto (grados). */
const BEARING_TOL_DEG = 2;
/** Distancia a la orilla de la isla en la posición junto a isla (m). */
const SHORE_DIST_M = 150;
/** Tolerancia de la distancia mostrada en la brújula (m). */
const DIST_TOL_M = 3;

interface Perf {
  drawCalls: number;
  triangles: number;
  renderMs: number;
  frames: number;
}

interface Pose {
  frame: number;
  camera: { pos: [number, number, number]; quat: [number, number, number, number] };
}

/** Rumbo (grados) de la dirección horizontal de la cámara: forward = q · (0, 0, −1), mismo criterio que main.ts. */
function headingDegOf(q: [number, number, number, number]): number {
  const [x, y, z, w] = q;
  // Rotar (0,0,−1) por q: v' = v + 2w(q×v) + 2 q×(q×v) con v = (0,0,−1).
  const vx = 0;
  const vy = 0;
  const vz = -1;
  const cx = y * vz - z * vy;
  const cy = z * vx - x * vz;
  const cz = x * vy - y * vx;
  const dx = 2 * (w * cx + (y * cz - z * cy));
  const dy = 2 * (w * cy + (z * cx - x * cz));
  const dz = vz + 2 * (w * cz + (x * cy - y * cx));
  return bearing(dx, dz);
}

/** Rumbo de brújula (grados, 0 = +Z, 90 = +X) de un vector horizontal. */
function bearing(x: number, z: number): number {
  return (((Math.atan2(x, z) * 180) / Math.PI) % 360 + 360) % 360;
}

/** Diferencia firmada en (−180, 180]. */
function rel(to: number, from: number): number {
  let d = (((to - from) % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

/** Lecturas de un marcador de la brújula (data-* del DOM). */
async function markerData(page: Page, testid: string): Promise<Record<string, string>> {
  return page.getByTestId(testid).evaluate((el) => ({ ...(el as HTMLElement).dataset }) as Record<string, string>);
}

/** Medias de render y contadores tras un tick (la cámara ya está en su sitio). */
async function measure(page: Page): Promise<Perf> {
  await step(page, 2);
  const samples: number[] = [];
  for (let i = 0; i < 10; i++) {
    await step(page, 1);
    samples.push((await page.evaluate(() => window.__game!.perf())).renderMs);
  }
  const p = await page.evaluate(() => window.__game!.perf());
  const renderMs = samples.reduce((a, b) => a + b, 0) / samples.length;
  return { drawCalls: p.drawCalls, triangles: p.triangles, renderMs, frames: p.frames };
}

async function pose(page: Page): Promise<Pose> {
  return (await page.evaluate(() => window.__game!.renderPose())) as Pose;
}

test.describe('mundo visible y brújula (M5.5)', () => {
  let world: ReturnType<typeof generateWorld>;
  test.beforeAll(() => {
    world = generateWorld(SEED);
  });

  test.beforeEach(async ({ page }) => {
    await page.goto(`/?seed=${SEED}`);
    await waitReady(page);
    await pause(page);
  });

  test('salida mirando al puerto: draw calls ≤ 250 y el marcador apunta al puerto', async ({ page }) => {
    const s = await state(page);
    const local = s.players[0]!.localPos;
    // En cubierta, mirando a proa (yaw 0 = +z del barco), que al nacer apunta al puerto.
    await page.evaluate(
      ([x, y, z]) => window.__game!.placePlayer({ frame: 'deck', feet: { x, y, z }, yaw: 0, pitch: 0 }),
      [local.x, local.y, local.z] as const,
    );
    const perf = await measure(page);
    console.log(`M5.5 salida-mirando-puerto drawCalls=${perf.drawCalls} triangles=${perf.triangles} renderMsAvg=${perf.renderMs.toFixed(2)}`);
    expect(perf.drawCalls).toBeLessThanOrEqual(DRAW_CALLS_MAX);

    await expect(page.getByTestId('compass')).toBeVisible();
    const p = await pose(page);
    const trueBearing = bearing(world.port.x - p.camera.pos[0], world.port.z - p.camera.pos[2]);
    const heading = headingDegOf(p.camera.quat);
    const m = await markerData(page, 'compass-port');
    expect(Math.abs(rel(Number(m.bearingDeg), trueBearing)), 'rumbo absoluto del marcador').toBeLessThanOrEqual(BEARING_TOL_DEG);
    expect(Math.abs(Number(m.relDeg) - rel(trueBearing, heading)), 'ángulo relativo del marcador').toBeLessThanOrEqual(BEARING_TOL_DEG);
    expect(m.onScreen).toBe('true');
  });

  test('junto a una isla a 150 m: draw calls ≤ 250, marcador de isla a la distancia real y del puerto correcto', async ({
    page,
  }) => {
    const near = world.islands.reduce((a, b) =>
      Math.hypot(a.x - world.start.x, a.z - world.start.z) <= Math.hypot(b.x - world.start.x, b.z - world.start.z) ? a : b,
    );
    // Punto a SHORE_DIST_M de la orilla, en la dirección desde la isla hacia el inicio.
    const ang = Math.atan2(world.start.x - near.x, world.start.z - near.z);
    const d = near.r + SHORE_DIST_M;
    const px = near.x + Math.sin(ang) * d;
    const pz = near.z + Math.cos(ang) * d;
    // Mirando a la isla.
    const yaw = Math.atan2(near.x - px, near.z - pz);
    await page.evaluate(
      ([x, z, y]) => window.__game!.placePlayer({ frame: 'world', feet: { x, y: 0, z }, yaw: y, pitch: 0 }),
      [px, pz, yaw] as const,
    );
    const perf = await measure(page);
    console.log(`M5.5 isla-150m drawCalls=${perf.drawCalls} triangles=${perf.triangles} renderMsAvg=${perf.renderMs.toFixed(2)}`);
    expect(perf.drawCalls).toBeLessThanOrEqual(DRAW_CALLS_MAX);

    // Solo cuentan los marcadores visibles: los ocultos conservan datos de una lectura anterior.
    const islandDists = await page
      .getByTestId('compass-island')
      .evaluateAll((els) =>
        els.filter((el) => (el as HTMLElement).style.display !== 'none').map((el) => Number((el as HTMLElement).dataset.distM)),
      );
    expect(
      islandDists.some((dm) => Math.abs(dm - SHORE_DIST_M) <= DIST_TOL_M),
      `marcadores de isla: ${islandDists.map((v) => v.toFixed(0)).join(', ')}`,
    ).toBe(true);

    const p = await pose(page);
    const trueBearing = bearing(world.port.x - p.camera.pos[0], world.port.z - p.camera.pos[2]);
    const heading = headingDegOf(p.camera.quat);
    const m = await markerData(page, 'compass-port');
    expect(Math.abs(rel(Number(m.bearingDeg), trueBearing))).toBeLessThanOrEqual(BEARING_TOL_DEG);
    expect(Math.abs(Number(m.relDeg) - rel(trueBearing, heading))).toBeLessThanOrEqual(BEARING_TOL_DEG);
  });

  test('vista aérea (inspección): draw calls ≤ 250 y la brújula existe con el marcador del puerto', async ({ page }) => {
    // Vista aérea a 900 m sobre el puerto, mirando hacia él.
    await page.evaluate(
      ([eye, target]) => window.__game!.lookFrom(eye, target, false),
      [
        { x: world.port.x, y: 900, z: world.port.z - 900 },
        { x: world.port.x, y: 0, z: world.port.z },
      ] as const,
    );
    const perf = await measure(page);
    console.log(`M5.5 aerea-900m drawCalls=${perf.drawCalls} triangles=${perf.triangles} renderMsAvg=${perf.renderMs.toFixed(2)}`);
    expect(perf.drawCalls).toBeLessThanOrEqual(DRAW_CALLS_MAX);

    await expect(page.getByTestId('compass')).toBeVisible();
    const p = await pose(page);
    const trueBearing = bearing(world.port.x - p.camera.pos[0], world.port.z - p.camera.pos[2]);
    const heading = headingDegOf(p.camera.quat);
    const m = await markerData(page, 'compass-port');
    expect(Math.abs(rel(Number(m.bearingDeg), trueBearing))).toBeLessThanOrEqual(BEARING_TOL_DEG);
    expect(Math.abs(Number(m.relDeg) - rel(trueBearing, heading))).toBeLessThanOrEqual(BEARING_TOL_DEG);
  });
});
