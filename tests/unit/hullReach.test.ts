// Alcance de parche de las ranuras del casco (PLAN.md §2.4, M6.8): toda ranura debe tener un pie caminable en la
// bodega desde el que el rayo de la mirada alcance el agujero a repair.reachM. Usa el controlador de personaje real
// (KinematicCharacterController vía moveCharacter) para decidir qué posiciones están libres, no una rejilla supuesta.
import { beforeAll, describe, expect, it } from 'vitest';
import { initRapier } from '../../src/sim/physics/physicsWorld';
import { DeckWorld } from '../../src/sim/physics/deckWorld';
import { createCharacter, moveCharacter, type CharacterHandle } from '../../src/sim/physics/character';
import { Simulation } from '../../src/sim/simulation';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';
import type { HoleOpenedEvent } from '../../src/sim/core/events';

const STEP_M = 0.1;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const SPEED_MS = 4;
const TICKS_PER_S = 60;
const MAX_RUN_S = 25;

const P = TUNING.player;
const R = TUNING.repair;
const HOLD = SHIP_SHAPE.hold;
const HALF_W = HOLD.widthM / 2;
const HALF_L = HOLD.lengthM / 2;

interface Pt {
  readonly x: number;
  readonly z: number;
}

/** Pies caminables de la bodega (rejilla de STEP_M), alcanzables desde la escalera por vecinos de 8 direcciones. */
function walkableFeet(deck: DeckWorld): Pt[] {
  const ch: CharacterHandle = createCharacter(deck, { x: 0, y: HOLD.floorY, z: -HALF_L + 1 });
  const cols = Math.round((2 * HALF_W) / STEP_M) + 1;
  const rows = Math.round((2 * HALF_L) / STEP_M) + 1;
  const xAt = (i: number) => -HALF_W + i * STEP_M;
  const zAt = (j: number) => -HALF_L + j * STEP_M;
  const free = new Uint8Array(cols * rows);
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const m = moveCharacter(ch, { x: xAt(i), y: HOLD.floorY, z: zAt(j) }, { x: 0, y: 0, z: 0 }).movement;
      free[i * rows + j] = Math.hypot(m.x, m.y, m.z) < 1e-4 ? 1 : 0;
    }
  }
  // Arranque: la celda libre más cercana al pie de la escalera (x = 0, z = -0,7 m).
  const si = Math.round((0 + HALF_W) / STEP_M);
  let start = -1;
  for (let j = Math.round((-0.7 + HALF_L) / STEP_M); j >= 0 && start < 0; j--) {
    if (free[si * rows + j]) start = si * rows + j;
  }
  if (start < 0) throw new Error('hullReach: no hay pie libre junto a la escalera');
  const seen = new Uint8Array(cols * rows);
  const queue = [start];
  seen[start] = 1;
  const out: Pt[] = [];
  for (let q = 0; q < queue.length; q++) {
    const idx = queue[q]!;
    const i = Math.floor(idx / rows);
    const j = idx % rows;
    out.push({ x: xAt(i), z: zAt(j) });
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const a = i + di;
      const b = j + dj;
      if (a < 0 || b < 0 || a >= cols || b >= rows) continue;
      const n = a * rows + b;
      if (!free[n] || seen[n]) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  ch.world.removeCollider(ch.collider, true);
  ch.world.removeCharacterController(ch.controller);
  return out;
}

/** true si desde algún pie alcanzable la mirada llega a la ranura con el alcance de reparación. */
function patchable(feet: readonly Pt[], slotId: number): boolean {
  const slot = SHIP_SHAPE.holeSlots[slotId];
  if (!slot) throw new Error(`hullReach: no hay ranura ${slotId}`);
  const eyeY = HOLD.floorY + P.eyeHeightM;
  return feet.some((f) => {
    const d = Math.hypot(f.x - slot.position.x, eyeY - slot.position.y, f.z - slot.position.z);
    return d - R.holeRadiusM <= R.reachM;
  });
}

describe('alcance de parche de las ranuras del casco (M6.8)', () => {
  let deck: DeckWorld;
  let feet: Pt[];

  beforeAll(async () => {
    await initRapier();
    deck = DeckWorld.create();
    feet = walkableFeet(deck);
  });

  it('todas las ranuras tienen un pie caminable desde el que se puede parchear', () => {
    const blocked = SHIP_SHAPE.holeSlots.filter((s) => !patchable(feet, s.id)).map((s) => s.id);
    expect(blocked, `ranuras sin pie parcheable: ${blocked.join(', ')}`).toEqual([]);
  });

  it('el pasillo de la bodega llega a proa y popa de la zona de ranuras', () => {
    const zs = feet.map((f) => f.z);
    expect(Math.max(...zs)).toBeGreaterThanOrEqual(3.9);
    expect(Math.min(...zs)).toBeLessThanOrEqual(-3.9);
  });

  it.each(SEEDS)('choque frontal a 4 m/s en la semilla %i abre un agujero parcheable', async (seed) => {
    const sim = await Simulation.create(seed);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    const w = sim.getWorldSpec();
    const open = w.rockGroups.filter((g) => g.origin === 'openSea').flatMap((g) => g.rocks);
    const rock = open.find((q) => Math.hypot(q.x - w.start.x, q.z - w.start.z) > 600) ?? open[0];
    if (!rock) throw new Error(`semilla ${seed}: sin rocas en mar abierto`);
    const dx = rock.x - w.start.x;
    const dz = rock.z - w.start.z;
    const len = Math.hypot(dx, dz);
    const back = rock.r + TUNING.ship.lengthM / 2 + 60;
    sim.placeShipForTest(rock.x - (dx / len) * back, rock.z - (dz / len) * back, Math.atan2(dx, dz), SPEED_MS);

    const holes: HoleOpenedEvent[] = [];
    let collided = false;
    for (let i = 0; i < MAX_RUN_S * TICKS_PER_S && !collided; i++) {
      sim.step(new Map());
      for (const e of sim.drainEvents()) {
        if (e.type === 'ShipCollided') collided = true;
        if (e.type === 'HoleOpened') holes.push(e as HoleOpenedEvent);
      }
    }
    expect(collided, `semilla ${seed}: no hubo choque`).toBe(true);
    expect(holes.length, `semilla ${seed}: el choque no abrió agujero`).toBeGreaterThan(0);
    for (const h of holes) {
      expect(patchable(feet, h.slotId), `semilla ${seed}: ranura ${h.slotId} sin pie parcheable`).toBe(true);
    }
    sim.dispose();
  }, 60_000);
});
