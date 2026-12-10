import type { Page } from 'playwright/test';

/** Subconjunto del estado de la sim que usan los tests e2e. */
export interface SimSnapshot {
  tick: number;
  timeS: number;
  seed: number;
  phase: string;
  /** Pose del barco (null antes de spawnShip). */
  ship: {
    pos: { x: number; y: number; z: number };
    quat: { x: number; y: number; z: number; w: number };
    linvel: { x: number; y: number; z: number };
    angvel: { x: number; y: number; z: number };
  } | null;
  /** Jugadores a pie (M4.2): pies en local al barco, giro y estado. */
  players: {
    id: number;
    frame: string;
    localPos: { x: number; y: number; z: number };
    yaw: number;
    pitch: number;
    grounded: boolean;
  }[];
  /** Viento, vela, timón, ancla y navegación (M3.5). */
  controls?: {
    wind: { dirRad: number; speed: number };
    hoist: number;
    rudderAngleRad: number;
    anchor: { phase: string; anchored: boolean };
    speedMs: number;
    headingRad: number;
  };
}

/** Espera a que `window.__game.ready` sea true (máximo 20 s). */
export async function waitReady(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: 20_000 });
}

/** Pausa el bucle de rAF para que solo avance `step`. */
export async function pause(page: Page): Promise<void> {
  await page.evaluate(() => window.__game?.pause());
}

/** Avanza n ticks de sim de forma síncrona. */
export async function step(page: Page, n: number): Promise<void> {
  await page.evaluate((count) => window.__game?.step(count), n);
}

/** Copia del estado de la sim. */
export async function state(page: Page): Promise<SimSnapshot> {
  return (await page.evaluate(() => window.__game?.state())) as SimSnapshot;
}

/** Hash uint32 del estado de la sim. */
export async function hash(page: Page): Promise<number> {
  return await page.evaluate(() => window.__game?.hash() ?? -1);
}
