// Agujeros por choque del casco (PLAN.md M6.1). Tabla de v_n, enfriamiento por par, ranura libre más cercana,
// eventos y determinismo. Usa Simulation con placeShipForTest, como collisions.test.ts.
import { describe, expect, it } from 'vitest';
import { Simulation, type SimEvent } from '../../src/sim/simulation';
import { TUNING } from '../../src/shared/tuning';
import type { ShipContactEvent, HoleOpenedEvent, ShipCollidedEvent, StructureChangedEvent } from '../../src/sim/core/events';
import type { ShipPose } from '../../src/sim/core/state';
import { createHullState } from '../../src/sim/core/state';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { applyShipContacts, impactHoleSizes, nearestFreeSlot, toShipLocal } from '../../src/sim/ship/hull';

const TPS = 60;
/** Distancia (m) entre la proa y la roca al empezar: el impacto ocurre al primer segundo. */
const GAP_M = 3;

/** Pose en reposo en el origen con rumbo (yaw) dado, para pruebas puras. */
function poseYaw(yawRad: number): ShipPose {
  const q = { x: 0, y: Math.sin(yawRad / 2), z: 0, w: Math.cos(yawRad / 2) };
  return { pos: { x: 0, y: 0, z: 0 }, quat: q, linvel: { x: 0, y: 0, z: 0 }, angvel: { x: 0, y: 0, z: 0 } };
}

/** Roca de mar abierto y punto de salida con el barco a GAP_M de la proa, mirando a la roca. */
async function rockScenario(seed = 1) {
  const sim = await Simulation.create(seed);
  sim.spawnShip({ keelYM: TUNING.ship.spawnKeelY });
  const w = sim.getWorldSpec();
  const open = w.rockGroups.filter((g) => g.origin === 'openSea').flatMap((g) => g.rocks);
  const rock = open.find((q) => Math.hypot(q.x - w.start.x, q.z - w.start.z) > 600) ?? open[0];
  if (!rock) throw new Error('sin rocas en mar abierto');
  const dx = rock.x - w.start.x;
  const dz = rock.z - w.start.z;
  const len = Math.hypot(dx, dz);
  const back = rock.r + TUNING.ship.lengthM / 2 + GAP_M;
  return {
    sim,
    x: rock.x - (dx / len) * back,
    z: rock.z - (dz / len) * back,
    yaw: Math.atan2(dx, dz),
  };
}

/**
 * Lanza el barco contra la roca a `speedMs`. Si `sustainS` > 0, mantiene esa velocidad hacia la roca durante
 * ese tiempo (contacto continuo: el barco no se frena). Devuelve todos los eventos del periodo.
 */
async function hitRock(speedMs: number, durationS: number, sustainS = 0): Promise<{ sim: Simulation; events: SimEvent[] }> {
  const s = await rockScenario();
  s.sim.placeShipForTest(s.x, s.z, s.yaw, speedMs);
  const events: SimEvent[] = [];
  const ticks = Math.round(durationS * TPS);
  for (let i = 0; i < ticks; i++) {
    s.sim.step(new Map());
    for (const e of s.sim.drainEvents()) events.push(e);
    if (i < sustainS * TPS) {
      const ship = s.sim.getState().ship;
      if (!ship) throw new Error('el barco debe existir');
      s.sim.placeShipForTest(ship.pos.x, ship.pos.z, s.yaw, speedMs);
    }
  }
  return { sim: s.sim, events };
}

function ofType<T extends SimEvent['type']>(events: SimEvent[], type: T): Extract<SimEvent, { type: T }>[] {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

describe('tabla de daño por velocidad normal (M6.1, §2.4)', () => {
  it('rozamiento por debajo de 1 m/s: sin agujero', () => {
    expect(impactHoleSizes(0.8)).toEqual([]);
    expect(impactHoleSizes(0.999)).toEqual([]);
  });

  it('1,0–2,5 m/s: un agujero pequeño; 2,5–4,5: mediano; ≥ 4,5: grande + pequeño', () => {
    expect(impactHoleSizes(1)).toEqual(['small']);
    expect(impactHoleSizes(2.0)).toEqual(['small']);
    expect(impactHoleSizes(2.49)).toEqual(['small']);
    expect(impactHoleSizes(2.5)).toEqual(['medium']);
    expect(impactHoleSizes(3.5)).toEqual(['medium']);
    expect(impactHoleSizes(4.49)).toEqual(['medium']);
    expect(impactHoleSizes(4.5)).toEqual(['large', 'small']);
    expect(impactHoleSizes(5.5)).toEqual(['large', 'small']);
  });
});

describe('ranura libre más cercana y coordenadas locales (M6.1)', () => {
  it('toShipLocal invierte la pose: con rumbo de 90° la proa (+Z local) apunta a +X del mundo', () => {
    // Proa local (0,0,1) → mundo (1,0,0). Por tanto el punto del mundo (2,0,0) está 2 m a proa: local (0,0,2).
    const p = toShipLocal(poseYaw(Math.PI / 2), { x: 2, y: 0, z: 0 });
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(0, 9);
    expect(p.z).toBeCloseTo(2, 9);
  });

  it('elige la ranura libre más cercana al punto de contacto', () => {
    const pt = { x: 1.9, y: 0.3, z: 4 };
    const slot = nearestFreeSlot([], pt);
    expect(slot).not.toBeNull();
    // Dos ranuras por banda y altura están cerca de la proa; la elegida debe ser de la banda de estribor (x > 0).
    expect(slot!.position.x).toBeGreaterThan(0);
    expect(Math.abs(slot!.position.z - pt.z)).toBeLessThan(2);
    // Si esa ranura ya tiene agujero, la siguiente más cercana es otra distinta.
    const next = nearestFreeSlot([{ slotId: slot!.id }], pt);
    expect(next!.id).not.toBe(slot!.id);
  });

  it('sin ranura libre no devuelve nada', () => {
    const all = SHIP_SHAPE.holeSlots.map((s) => ({ slotId: s.id }));
    expect(nearestFreeSlot(all, { x: 0, y: 0, z: 0 })).toBeNull();
  });
});

describe('contactos del casco (M6.1, pura)', () => {
  /** Contacto sintético con velocidad normal de impacto `vn` (m/s) y par `handle`. */
  function contact(vn: number, handle = 7) {
    return {
      objectHandle: handle,
      colliderKind: 'rock' as const,
      point: { x: 1.9, y: 0.3, z: 4 },
      normal: { x: 0, y: 0, z: -1 },
      forceN: 1e6,
      relVelNormal: -vn,
    };
  }

  it('el golpe resta la estructura de la tabla y emite ShipCollided, HoleOpened y StructureChanged', () => {
    const hull = createHullState();
    const events = applyShipContacts(hull, [contact(3.5)], poseYaw(0), 10);
    expect(events.map((e) => e.type)).toEqual(['ShipCollided', 'HoleOpened', 'StructureChanged']);
    expect(hull.holes).toHaveLength(1);
    expect(hull.holes[0]!.size).toBe('medium');
    expect(hull.structure).toBe(TUNING.hull.structureMax - TUNING.hull.holeDamage.medium);
  });

  it('sin ranura libre el golpe resta el doble y no abre agujero', () => {
    const hull = createHullState();
    hull.holes = SHIP_SHAPE.holeSlots.map((s) => ({ slotId: s.id, size: 'small' as const }));
    const events = applyShipContacts(hull, [contact(3.5)], poseYaw(0), 10);
    expect(events.map((e) => e.type)).toEqual(['ShipCollided', 'StructureChanged']);
    const st = events[1] as StructureChangedEvent;
    expect(st.delta).toBe(-2 * TUNING.hull.holeDamage.medium);
    expect(hull.holes).toHaveLength(SHIP_SHAPE.holeSlots.length);
  });

  it('el enfriamiento corta el mismo par, pero otro objeto sí puede dañar', () => {
    const hull = createHullState();
    const a = applyShipContacts(hull, [contact(2, 7)], poseYaw(0), 10);
    const b = applyShipContacts(hull, [contact(2, 7)], poseYaw(0), 10 + TUNING.hull.contactCooldownS / 2);
    const c = applyShipContacts(hull, [contact(2, 8)], poseYaw(0), 10 + TUNING.hull.contactCooldownS / 2);
    expect(a.filter((e) => e.type === 'HoleOpened')).toHaveLength(1);
    expect(b).toHaveLength(0);
    expect(c.filter((e) => e.type === 'HoleOpened')).toHaveLength(1);
  });

  it('el enfriamiento vence tras TUNING.hull.contactCooldownS', () => {
    const hull = createHullState();
    applyShipContacts(hull, [contact(2)], poseYaw(0), 10);
    const later = applyShipContacts(hull, [contact(2)], poseYaw(0), 10 + TUNING.hull.contactCooldownS + 0.01);
    expect(later.filter((e) => e.type === 'HoleOpened')).toHaveLength(1);
  });

  it('por debajo de 1 m/s no hay evento ni enfriamiento', () => {
    const hull = createHullState();
    const events = applyShipContacts(hull, [contact(0.8)], poseYaw(0), 10);
    expect(events).toEqual([]);
    expect(hull.cooldowns).toEqual([]);
    expect(hull.structure).toBe(TUNING.hull.structureMax);
  });

  it('la estructura no baja de 0', () => {
    const hull = createHullState();
    hull.structure = 1;
    const events = applyShipContacts(hull, [contact(5.5)], poseYaw(0), 10);
    const st = events.find((e) => e.type === 'StructureChanged') as StructureChangedEvent;
    expect(st.structure).toBe(0);
    expect(hull.structure).toBe(0);
  });
});

describe('choques en la simulación completa (M6.1)', () => {
  it('2,0 m/s contra una roca: 1 agujero pequeño', async () => {
    const { events } = await hitRock(2.0, 2);
    const holes = ofType(events, 'HoleOpened');
    expect(holes).toHaveLength(1);
    expect(holes[0]!.size).toBe('small');
    const coll = ofType(events, 'ShipCollided');
    expect(coll.length).toBeGreaterThan(0);
    expect(coll[0]!.vnMs).toBeGreaterThan(1.9);
    expect(coll[0]!.vnMs).toBeLessThan(2.1);
  });

  it('3,5 m/s: 1 agujero mediano', async () => {
    const { events } = await hitRock(3.5, 2);
    const holes = ofType(events, 'HoleOpened');
    expect(holes).toHaveLength(1);
    expect(holes[0]!.size).toBe('medium');
  });

  it('5,5 m/s: grande + pequeño, y la estructura baja 14', async () => {
    const { sim, events } = await hitRock(5.5, 2);
    const sizes = ofType(events, 'HoleOpened').map((e) => e.size).sort();
    expect(sizes).toEqual(['large', 'small']);
    const structure = ofType(events, 'StructureChanged')[0]!;
    expect(structure.delta).toBe(-(TUNING.hull.holeDamage.large + TUNING.hull.holeDamage.small));
    expect(sim.getState().hull.structure).toBe(TUNING.hull.structureMax - 14);
  });

  it('0,8 m/s: el barco roza la roca sin agujero ni daño', async () => {
    // A 0,8 m/s la roca está a ~3,7 s: hay que simular más tiempo para que llegue el contacto.
    const { sim, events } = await hitRock(0.8, 6);
    expect(ofType(events, 'ShipContact').some((e) => e.forceN > 0)).toBe(true);
    expect(ofType(events, 'ShipCollided')).toHaveLength(0);
    expect(ofType(events, 'HoleOpened')).toHaveLength(0);
    expect(sim.getState().hull.structure).toBe(TUNING.hull.structureMax);
  });

  it('contacto continuo de 3 s contra una roca: como mucho 4 eventos de daño', async () => {
    const { sim, events } = await hitRock(2.0, 4, 3);
    const coll = ofType(events, 'ShipCollided');
    expect(coll.length).toBeGreaterThanOrEqual(2); // el enfriamiento deja pasar algún golpe
    expect(coll.length).toBeLessThanOrEqual(4);
    expect(ofType(events, 'ShipContact').length).toBeGreaterThan(coll.length); // hay contacto, no solo golpes
    expect(sim.getState().hull.holes.length).toBe(coll.length);
  });

  it('es determinista: misma escena, mismo hash y mismos eventos', async () => {
    const a = await hitRock(5.5, 2);
    const b = await hitRock(5.5, 2);
    expect(a.sim.hash()).toBe(b.sim.hash());
    const pick = (ev: SimEvent[]) =>
      ev
        .filter((e): e is HoleOpenedEvent | ShipCollidedEvent | StructureChangedEvent =>
          e.type === 'HoleOpened' || e.type === 'ShipCollided' || e.type === 'StructureChanged',
        )
        .map((e) => JSON.stringify(e));
    expect(pick(a.events)).toEqual(pick(b.events));
  });

  it('el evento ShipContact sigue llevando el handle del objeto (par barco-objeto)', async () => {
    const { events } = await hitRock(3.5, 1);
    const contacts = ofType(events, 'ShipContact') as ShipContactEvent[];
    expect(contacts.length).toBeGreaterThan(0);
    expect(typeof contacts[0]!.objectHandle).toBe('number');
  });
});
