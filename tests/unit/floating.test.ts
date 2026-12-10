import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { DT } from '../../src/sim/core/clock';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { WAVE_SCALE, waterHeightAt } from '../../src/shared/waves';
import { TUNING } from '../../src/shared/tuning';

// Pruebas numéricas de flotación (PLAN.md M2.4). Agua en (y = 0 + ola). Calado = -y del origen (quilla).
const NO_INPUTS = new Map<number, PlayerInputFrame>([[0, emptyInputFrame()]]);
const DRAFT_DESIGN = TUNING.ship.draftM;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

/** Avanza `seconds` de simulación. Devuelve el número de ticks. */
function runFor(sim: Simulation, seconds: number): number {
  const ticks = Math.round(seconds / DT);
  for (let i = 0; i < ticks; i++) sim.step(NO_INPUTS);
  return ticks;
}

/** Ángulo de escora (grados) entre el eje vertical del barco y el vertical del mundo. */
function heelDeg(sim: Simulation): number {
  const q = sim.getState().ship?.quat;
  if (!q) return NaN;
  // Eje vertical local (0,1,0) rotado por el cuaternión: su componente y es cos(escora).
  const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
  return Math.acos(Math.max(-1, Math.min(1, upY))) * RAD_TO_DEG;
}

/** Calado (m) del origen respecto al agua plana en y = 0. */
function draftFlat(sim: Simulation): number {
  return -(sim.getState().ship?.pos.y ?? NaN);
}

describe('flotación (M2.4)', () => {
  it('(a) agua plana: cae desde 3 m y en 20 s se estabiliza con la flotación a 1,6 m ±0,15 m', async () => {
    const sim = await Simulation.create(7);
    sim.setWeather(0, 0);
    sim.spawnShip({ keelYM: 3 });
    runFor(sim, 20);
    const ship = sim.getState().ship;
    expect(ship).not.toBeNull();
    if (!ship) return;
    const draft = draftFlat(sim);
    expect(Math.abs(draft - DRAFT_DESIGN)).toBeLessThan(0.15);
    expect(Math.abs(ship.linvel.y)).toBeLessThan(0.05);
  });

  it('(b) escorado 25° y soltado: vuelve a menos de 3° en 15 s', async () => {
    const sim = await Simulation.create(7);
    sim.setWeather(0, 0);
    sim.spawnShip({ keelYM: -DRAFT_DESIGN, rollRad: 25 * DEG_TO_RAD });
    expect(heelDeg(sim)).toBeCloseTo(25, 3);
    runFor(sim, 15);
    expect(heelDeg(sim)).toBeLessThan(3);
  });

  it('(c) olas de tormenta 120 s: no vuelca, no hay NaN y el centro queda en [-2, +3] m sobre el agua', async () => {
    const sim = await Simulation.create(7);
    const windDir = 0.3;
    sim.setWeather(WAVE_SCALE.storm, windDir);
    sim.spawnShip({ keelYM: -DRAFT_DESIGN });
    const steps = Math.round(120 / DT);
    let maxHeel = 0;
    let minRel = Infinity;
    let maxRel = -Infinity;
    let finite = true;
    for (let i = 0; i < steps; i++) {
      sim.step(NO_INPUTS);
      const ship = sim.getState().ship;
      if (!ship) throw new Error('el barco desapareció');
      const t = sim.getState().timeS;
      const vals = [ship.pos.x, ship.pos.y, ship.pos.z, ship.quat.x, ship.quat.y, ship.quat.z, ship.quat.w];
      if (!vals.every((v) => Number.isFinite(v))) finite = false;
      maxHeel = Math.max(maxHeel, heelDeg(sim));
      // "Centro" del casco = el punto de la flotación de diseño sobre la quilla (el origen está en la quilla).
      const rel = ship.pos.y + DRAFT_DESIGN - waterHeightAt(ship.pos.x, ship.pos.z, t, WAVE_SCALE.storm, windDir);
      minRel = Math.min(minRel, rel);
      maxRel = Math.max(maxRel, rel);
    }
    expect(finite).toBe(true);
    expect(maxHeel).toBeLessThan(50);
    expect(minRel).toBeGreaterThanOrEqual(-2);
    expect(maxRel).toBeLessThanOrEqual(3);
  });

  // Erratum M2.4(d): el plan pedía 0,4-0,9 m, imposible con la física real de un casco de 14 m y 12 t
  // (línea de flotación ~52 m2: 3 m3 hunden ~0,06 m). Rango físico: 0,03-0,12 m. El hundimiento visible
  // por inundación se resuelve en M6 con TUNING.ship.floodMassFactor (ver PLAN.md, Erratas).
  it('(d) 3000 kg de carga: el barco se hunde lo que dicta su línea de flotación (0,03-0,12 m)', async () => {
    const sim = await Simulation.create(7);
    sim.setWeather(0, 0);
    sim.spawnShip({ keelYM: -DRAFT_DESIGN });
    runFor(sim, 20);
    const before = draftFlat(sim);
    sim.addMassKg(3000);
    runFor(sim, 20);
    const sink = draftFlat(sim) - before;
    expect(sink).toBeGreaterThanOrEqual(0.03);
    expect(sink).toBeLessThanOrEqual(0.12);
  });
});
