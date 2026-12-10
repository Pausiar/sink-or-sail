// Colisiones del barco con el mundo por semilla (PLAN.md M5.3): rocas, islas (heightfield), muelle,
// y paso libre por el hueco del arrecife. Sin daño: solo eventos ShipContact con fuerza.
import { describe, expect, it } from 'vitest';
import { Simulation, type SimEvent } from '../../src/sim/simulation';
import type { ShipContactEvent } from '../../src/sim/core/events';
import { TUNING } from '../../src/shared/tuning';
import type { WorldSpec } from '../../src/sim/world/worldGen';

const SEED = 1;
const SPEED_MS = 4;
const TOL_M = 0.5;
const TICKS_PER_S = 60;

/** Escenario: pose inicial (x, z, rumbo) y objeto de referencia (centro y radio si lo tiene). */
interface Setup {
  readonly x: number;
  readonly z: number;
  readonly yawRad: number;
  readonly ref: { readonly x: number; readonly z: number; readonly r?: number };
}

/** Crea la sim de la semilla, coloca el barco según `setup(w)` a 4 m/s y avanza `ticks` ticks. */
async function run(setup: (w: WorldSpec) => Setup, ticks: number) {
  const sim = await Simulation.create(SEED);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  const s = setup(sim.getWorldSpec());
  sim.placeShipForTest(s.x, s.z, s.yawRad, SPEED_MS);
  let minCenterDist = Infinity;
  const contacts: { tick: number; ev: ShipContactEvent }[] = [];
  const speedAt: number[] = [];
  for (let i = 0; i < ticks; i++) {
    sim.step(new Map());
    const ship = sim.getState().ship;
    if (!ship) throw new Error('el barco debe existir');
    minCenterDist = Math.min(minCenterDist, Math.hypot(ship.pos.x - s.ref.x, ship.pos.z - s.ref.z));
    speedAt.push(Math.hypot(ship.linvel.x, ship.linvel.z));
    for (const e of sim.drainEvents()) {
      if (isContact(e)) contacts.push({ tick: i, ev: e });
    }
  }
  return { sim, setup: s, minCenterDist, contacts, speedAt };
}

function isContact(e: SimEvent): e is ShipContactEvent {
  return e.type === 'ShipContact';
}

describe('colisiones del barco con el mundo (M5.3)', () => {
  it('roca en mar abierto: el barco se detiene o rebota, no la atraviesa y hay contacto con fuerza', async () => {
    const r = await run((w) => {
      const open = w.rockGroups.filter((g) => g.origin === 'openSea').flatMap((g) => g.rocks);
      const rock = open.find((q) => Math.hypot(q.x - w.start.x, q.z - w.start.z) > 600) ?? open[0];
      if (!rock) throw new Error('sin rocas en mar abierto');
      const dx = rock.x - w.start.x;
      const dz = rock.z - w.start.z;
      const len = Math.hypot(dx, dz);
      const back = rock.r + TUNING.ship.lengthM / 2 + 60;
      return {
        x: rock.x - (dx / len) * back,
        z: rock.z - (dz / len) * back,
        yawRad: Math.atan2(dx, dz),
        ref: rock,
      };
    }, 25 * TICKS_PER_S);
    const rockR = r.setup.ref.r ?? 0;
    const minAllowed = rockR + TUNING.ship.maxHalfBeamM - TOL_M;
    expect(r.minCenterDist).toBeGreaterThanOrEqual(minAllowed);
    const forced = r.contacts.filter((c) => c.ev.colliderKind === 'rock' && c.ev.forceN > 0);
    expect(forced.length).toBeGreaterThan(0);
    // Tras el choque el barco va más lento que los 4 m/s de entrada (se detiene o rebota).
    const afterContact = r.speedAt.slice(forced[0]!.tick + 2 * TICKS_PER_S, forced[0]!.tick + 3 * TICKS_PER_S);
    expect(Math.max(...afterContact)).toBeLessThan(SPEED_MS);
    // El contacto es con el lado de proa: la fuerza empuja al barco hacia atrás (normal con z < 0).
    expect(forced[0]!.ev.normal.z).toBeLessThan(0);
  });

  it('isla (heightfield): el barco se detiene en la playa y hay contacto con fuerza', async () => {
    const r = await run((w) => {
      const island = w.islands.find((i) => i.size === 'medium') ?? w.islands[0];
      if (!island) throw new Error('sin islas');
      const dx = w.start.x - island.x;
      const dz = w.start.z - island.z;
      const len = Math.hypot(dx, dz);
      const d = island.r + 60;
      const x = island.x + (dx / len) * d;
      const z = island.z + (dz / len) * d;
      return { x, z, yawRad: Math.atan2(island.x - x, island.z - z), ref: island };
    }, 60 * TICKS_PER_S);
    expect(r.minCenterDist).toBeGreaterThanOrEqual((r.setup.ref.r ?? 0) - TOL_M);
    const forced = r.contacts.filter((c) => c.ev.colliderKind === 'island' && c.ev.forceN > 0);
    expect(forced.length).toBeGreaterThan(0);
  });

  it('muelle del puerto: el barco se detiene ante el muelle sin cruzarlo', async () => {
    const r = await run((w) => ({ x: w.port.x, z: w.port.z - TUNING.worldPhysics.dock.halfWidthM - 60, yawRad: 0, ref: w.port }), 20 * TICKS_PER_S);
    const forced = r.contacts.filter((c) => c.ev.colliderKind === 'dock' && c.ev.forceN > 0);
    expect(forced.length).toBeGreaterThan(0);
    const z = r.sim.getState().ship!.pos.z;
    expect(z).toBeLessThan(r.setup.ref.z - TUNING.worldPhysics.dock.halfWidthM);
  });

  it('paso por el hueco del arrecife sin tocar: ningún evento de contacto', async () => {
    let gap = { x: 0, z: 0 };
    let u = { x: 0, z: 0 };
    const r = await run((w) => {
      const ux = w.start.x - w.port.x;
      const uz = w.start.z - w.port.z;
      const len = Math.hypot(ux, uz);
      u = { x: ux / len, z: uz / len };
      // Centro del arrecife: la distancia a lo largo de la recta puerto-salida, media de las rocas de la banda.
      const along = w.reef.reduce((a, q) => a + (q.x - w.port.x) * u.x + (q.z - w.port.z) * u.z, 0) / w.reef.length;
      gap = { x: w.port.x + u.x * along, z: w.port.z + u.z * along };
      const back = 150;
      return { x: gap.x + u.x * back, z: gap.z + u.z * back, yawRad: Math.atan2(-u.x, -u.z), ref: gap };
    }, 60 * TICKS_PER_S);
    expect(r.contacts).toHaveLength(0);
    expect(r.minCenterDist).toBeLessThan(5);
  });

  it('determinismo: la misma semilla y el mismo escenario dan el mismo hash y los mismos contactos', async () => {
    const scenario = (w: WorldSpec): Setup => {
      const dx = w.port.x - w.start.x;
      const dz = w.port.z - w.start.z;
      return { x: w.start.x, z: w.start.z, yawRad: Math.atan2(dx, dz), ref: w.port };
    };
    const a = await run(scenario, 20 * TICKS_PER_S);
    const b = await run(scenario, 20 * TICKS_PER_S);
    expect(a.sim.hash()).toBe(b.sim.hash());
    expect(a.contacts.map((c) => c.ev.forceN)).toEqual(b.contacts.map((c) => c.ev.forceN));
  });
});
