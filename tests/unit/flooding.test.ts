// Inundación de la bodega (PLAN.md M6.2, §2.4). Entrada por agujero (tamaño, bajo o sobre el agua real,
// tormenta, quieto), umbrales, masa del agua con floodMassFactor y hundimiento a 6000 L. Con la sim completa.
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { TUNING } from '../../src/shared/tuning';
import { createHullState, type HullState, type ShipPose } from '../../src/sim/core/state';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { floodLevel, floodMassKg, holeInflowLs, slotWorldPos, stepFlooding } from '../../src/sim/ship/flooding';
import { DT } from '../../src/sim/core/clock';

const TPS = 60;
const F = TUNING.flood;
/** Ranuras bajo la línea de flotación de diseño, en orden de id. */
const BELOW_IDS = SHIP_SHAPE.holeSlots.filter((s) => s.belowWaterline).map((s) => s.id);

/** Pose en reposo en el origen, con rumbo 0. */
function restPose(): ShipPose {
  return {
    pos: { x: 0, y: 0, z: 0 },
    quat: { x: 0, y: 0, z: 0, w: 1 },
    linvel: { x: 0, y: 0, z: 0 },
    angvel: { x: 0, y: 0, z: 0 },
  };
}

/** Casco con un agujero de `size` en la ranura `slotId`. */
function holeHull(slotId: number, size: 'small' | 'medium' | 'large'): HullState {
  const h = createHullState();
  h.holes.push({ slotId, size });
  return h;
}

describe('umbrales y masa del agua (M6.2)', () => {
  it('niveles de agua: seco, tobillos 1500 L, cintura 3600 L, alarma 4800 L', () => {
    expect(floodLevel(0)).toBe('dry');
    expect(floodLevel(F.ankleL - 0.1)).toBe('dry');
    expect(floodLevel(F.ankleL)).toBe('ankle');
    expect(floodLevel(F.waistL)).toBe('waist');
    expect(floodLevel(F.alarmL)).toBe('alarm');
  });

  it('la masa del agua es litros × densidad × floodMassFactor (1000 L → 8200 kg)', () => {
    expect(floodMassKg(0)).toBe(0);
    expect(floodMassKg(1000)).toBeCloseTo(1000 * (TUNING.ship.waterDensityKgM3 / 1000) * TUNING.ship.floodMassFactor, 6);
    expect(floodMassKg(1000)).toBeCloseTo(8200, 6);
  });
});

describe('entrada de agua por agujero (M6.2, §2.4)', () => {
  it('bajo el agua: 5 / 13 / 30 L/s según tamaño', () => {
    expect(holeInflowLs('small', true, true, false)).toBe(5);
    expect(holeInflowLs('medium', true, true, false)).toBe(13);
    expect(holeInflowLs('large', true, false, false)).toBe(30);
  });

  it('sobre el agua: 20 % de la tabla, y 0 si el barco está quieto sin tormenta', () => {
    expect(holeInflowLs('medium', false, false, false)).toBeCloseTo(13 * 0.2, 9);
    expect(holeInflowLs('medium', false, true, false)).toBe(0);
  });

  it('tormenta: ×1,5 también sobre el agua, y entra algo aunque el barco esté quieto', () => {
    expect(holeInflowLs('medium', true, true, true)).toBeCloseTo(13 * 1.5, 9);
    expect(holeInflowLs('medium', false, true, true)).toBeCloseTo(13 * 0.2 * 1.5, 9);
  });

  it('la altura real del agua decide si la ranura está bajo el agua', () => {
    const slotId = BELOW_IDS[0]!;
    const p = slotWorldPos(restPose(), slotId);
    const hull = holeHull(slotId, 'medium');
    // Agua por encima de la ranura: entra la tabla completa (13 L/s).
    stepFlooding(hull, restPose(), () => p.y + 0.1, false, 0, 1);
    expect(hull.floodL).toBeCloseTo(13, 9);
    // Agua por debajo de la ranura y barco quieto: no entra nada.
    const dry = holeHull(slotId, 'medium');
    stepFlooding(dry, restPose(), () => p.y - 0.1, false, 0, 1);
    expect(dry.floodL).toBe(0);
  });

  it('sobre el agua con el barco moviéndose entra la fracción de salpicadura', () => {
    const slotId = BELOW_IDS[0]!;
    const p = slotWorldPos(restPose(), slotId);
    const moving = { ...restPose(), linvel: { x: 0, y: 0, z: 2 } };
    const hull = holeHull(slotId, 'medium');
    stepFlooding(hull, moving, () => p.y - 0.1, false, 0, 1);
    expect(hull.floodL).toBeCloseTo(13 * 0.2, 9);
  });

  it('la posición de la ranura sigue la rotación del barco', () => {
    const slot = SHIP_SHAPE.holeSlots[BELOW_IDS[0]!]!;
    // Rumbo de 90°: la proa local (+z) pasa a +x del mundo.
    const turned: ShipPose = { ...restPose(), quat: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 } };
    const p = slotWorldPos(turned, slot.id);
    expect(p.x).toBeCloseTo(slot.position.z, 6);
    expect(p.z).toBeCloseTo(-slot.position.x, 6);
    expect(p.y).toBeCloseTo(slot.position.y, 6);
  });
});

describe('hundimiento a 6000 L (M6.2)', () => {
  it('al llegar a sinkL marca el hundimiento una sola vez y guarda el instante', () => {
    const slotId = BELOW_IDS[0]!;
    const hull = holeHull(slotId, 'large');
    hull.floodL = F.sinkL - 1;
    const p = slotWorldPos(restPose(), slotId);
    stepFlooding(hull, restPose(), () => p.y + 1, false, 42, 1);
    expect(hull.sinking).toBe(true);
    expect(hull.sinkStartS).toBe(42);
    stepFlooding(hull, restPose(), () => p.y + 1, false, 50, 1);
    expect(hull.sinkStartS).toBe(42);
  });
});

/** Sim con el barco a flote, asentado 20 s sin agujeros. */
async function settledSim(): Promise<Simulation> {
  const sim = await Simulation.create(1);
  sim.spawnShip({});
  const none = new Map();
  for (let i = 0; i < 20 * TPS; i++) sim.step(none);
  return sim;
}

describe('inundación con la sim completa (M6.2)', () => {
  it('1 mediano bajo la flotación durante 60 s entra 780 L ±1 %', async () => {
    const sim = await settledSim();
    sim.getState().hull.holes.push({ slotId: BELOW_IDS[0]!, size: 'medium' });
    for (let i = 0; i < 60 * TPS; i++) sim.step(new Map());
    const liters = sim.getState().hull.floodL;
    expect(liters).toBeGreaterThan(780 * 0.99);
    expect(liters).toBeLessThan(780 * 1.01);
  });

  it('3 medianos bajo la flotación hunden el barco (6000 L) en 2,6 min ±5 %', async () => {
    const sim = await settledSim();
    for (const id of BELOW_IDS.slice(0, 3)) sim.getState().hull.holes.push({ slotId: id, size: 'medium' });
    const limitTicks = 600 * TPS;
    let ticks = 0;
    while (!sim.getState().hull.sinking && ticks < limitTicks) {
      sim.step(new Map());
      ticks++;
    }
    const minutes = ticks * DT / 60;
    expect(sim.getState().hull.sinking).toBe(true);
    expect(sim.getState().hull.floodL).toBeGreaterThanOrEqual(F.sinkL);
    expect(minutes).toBeGreaterThan(2.6 * 0.95);
    expect(minutes).toBeLessThan(2.6 * 1.05);
  });

  it('el agua de la bodega hunde el casco visiblemente (calado medio con y sin agua, 3000 L)', async () => {
    // Dos sims idénticas en paralelo: la de referencia sin agujeros y la de prueba con dos grandes bajo la
    // flotación. Cuando la de prueba llega a 3000 L se compara la altura media del casco en los 10 s siguientes.
    const dry = await settledSim();
    const wet = await settledSim();
    wet.getState().hull.holes.push({ slotId: BELOW_IDS[0]!, size: 'large' });
    wet.getState().hull.holes.push({ slotId: BELOW_IDS[1]!, size: 'large' });
    const none = new Map();
    let guard = 0;
    while (wet.getState().hull.floodL < 3000 && guard++ < 600 * TPS) {
      wet.step(none);
      dry.step(none);
    }
    expect(wet.getState().hull.floodL).toBeGreaterThanOrEqual(3000);
    let sumDry = 0;
    let sumWet = 0;
    const windowTicks = 10 * TPS;
    for (let i = 0; i < windowTicks; i++) {
      wet.step(none);
      dry.step(none);
      sumDry += dry.getState().ship!.pos.y;
      sumWet += wet.getState().ship!.pos.y;
    }
    const sinkM = (sumDry - sumWet) / windowTicks;
    // Medido: ~0,5 m (la altura del casco oscila con el oleaje; la media de 10 s lo filtra).
    expect(sinkM).toBeGreaterThan(0.3);
  });
});
