import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { DT } from '../../src/sim/core/clock';
import { PhysicsWorld, initRapier } from '../../src/sim/physics/physicsWorld';
import { ShipBody } from '../../src/sim/physics/shipBody';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { TUNING } from '../../src/shared/tuning';

const NO_INPUTS = new Map<number, PlayerInputFrame>([[0, emptyInputFrame()]]);

function allFinite(values: readonly number[]): boolean {
  return values.every((v) => Number.isFinite(v));
}

describe('ShipBody', () => {
  it('spawnShip crea el barco con pose finita y la quilla en spawnKeelY', async () => {
    const sim = await Simulation.create(1);
    expect(sim.getState().ship).toBeNull();
    sim.spawnShip();
    const ship = sim.getState().ship;
    expect(ship).not.toBeNull();
    if (!ship) return;
    const values = [
      ship.pos.x, ship.pos.y, ship.pos.z,
      ship.quat.x, ship.quat.y, ship.quat.z, ship.quat.w,
      ship.linvel.x, ship.linvel.y, ship.linvel.z,
      ship.angvel.x, ship.angvel.y, ship.angvel.z,
    ];
    expect(allFinite(values)).toBe(true);
    expect(ship.pos.y).toBeCloseTo(TUNING.ship.spawnKeelY, 6);
    // M5.3: sale de la salida del WorldSpec con la proa hacia el puerto (rumbo = atan2(dx, dz)).
    const { start, port } = sim.getWorldSpec();
    const heading = Math.atan2(port.x - start.x, port.z - start.z);
    expect(ship.pos.x).toBeCloseTo(start.x, 6);
    expect(ship.pos.z).toBeCloseTo(start.z, 6);
    expect(ship.quat.x).toBeCloseTo(0, 6);
    expect(ship.quat.z).toBeCloseTo(0, 6);
    expect(ship.quat.y).toBeCloseTo(Math.sin(heading / 2), 6);
    expect(ship.quat.w).toBeCloseTo(Math.cos(heading / 2), 6);
  });

  it('fuera del agua cae por gravedad: caída tras 60 pasos ≈ ½ g t² (±5 %)', async () => {
    const sim = await Simulation.create(1);
    // Quilla a 10 m: en 1 s no llega a la superficie, así que no actúa la boyancia (M2.3).
    sim.spawnShip({ keelYM: 10 });
    const y0 = sim.getState().ship?.pos.y ?? NaN;
    for (let t = 1; t <= 60; t++) sim.step(NO_INPUTS);
    const ship = sim.getState().ship;
    expect(ship).not.toBeNull();
    if (!ship) return;
    const t = 60 * DT;
    const expectedDrop = 0.5 * -TUNING.gravityY * t * t;
    const drop = y0 - ship.pos.y;
    expect(Math.abs(drop - expectedDrop) / expectedDrop).toBeLessThan(0.05);
    expect(allFinite([ship.pos.y, ship.linvel.y])).toBe(true);
  });

  it('la masa total del cuerpo es massEmptyKg ±1 %', async () => {
    await initRapier();
    const physics = new PhysicsWorld();
    const ship = ShipBody.create(physics);
    physics.step();
    const mass = ship.body.mass();
    expect(Math.abs(mass - TUNING.ship.massEmptyKg) / TUNING.ship.massEmptyKg).toBeLessThan(0.01);
    physics.dispose();
  });

  it('misma semilla y mismos inputs dan el mismo hash con barco tras 600 pasos; sin NaN', async () => {
    const run = async (seed: number): Promise<Simulation> => {
      const sim = await Simulation.create(seed);
      sim.spawnShip();
      for (let t = 1; t <= 600; t++) sim.step(NO_INPUTS);
      return sim;
    };
    const a = await run(42);
    const b = await run(42);
    expect(a.hash()).toBe(b.hash());
    const ship = a.getState().ship;
    expect(ship).not.toBeNull();
    if (!ship) return;
    expect(allFinite([ship.pos.x, ship.pos.y, ship.pos.z, ship.quat.x, ship.quat.y, ship.quat.z, ship.quat.w])).toBe(true);
  });
});
