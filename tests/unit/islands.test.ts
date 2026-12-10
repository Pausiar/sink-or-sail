import * as RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { generateWorld } from '../../src/sim/world/worldGen';
import { buildIslandField, createIslandCollider, sampleIslandHeight, type IslandField } from '../../src/sim/world/islands';
import { initRapier } from '../../src/sim/physics/physicsWorld';
import { Rng } from '../../src/sim/core/rng';
import { TUNING } from '../../src/shared/tuning';

const SEED = 1;
const RAY_POINTS = 200;
const RAY_ORIGIN_Y = 100;
const RAY_MAX_TOI = 300;

/** Islas de la semilla de prueba con su relieve. */
function fieldsOf(seed: number): IslandField[] {
  return generateWorld(seed).islands.map((isl) => buildIslandField(isl));
}

/** Altura del primer impacto de un rayo vertical en (x, z) contra un heightfield aislado. */
function rayHeight(world: RAPIER.World, x: number, z: number): number | null {
  const ray = new RAPIER.Ray({ x, y: RAY_ORIGIN_Y, z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, RAY_MAX_TOI, true);
  return hit ? RAY_ORIGIN_Y - hit.timeOfImpact : null;
}

describe('islands (M5.2)', () => {
  beforeAll(async () => {
    await initRapier();
  });

  it('altura en el centro > 3 m y a r+10 m fuera < -1 m, en las 14 islas', () => {
    for (const f of fieldsOf(SEED)) {
      expect(sampleIslandHeight(f, f.x, f.z)).toBeGreaterThan(3);
      expect(sampleIslandHeight(f, f.x + f.r + 10, f.z)).toBeLessThan(-1);
      expect(sampleIslandHeight(f, f.x, f.z - f.r - 10)).toBeLessThan(-1);
    }
  });

  it('cima máxima por tipo (6, 12, 22 m), playa 0–1,2 m en el anillo exterior de 15 m, fondo -4 m', () => {
    const peaks = TUNING.islands.peakM;
    for (const spec of generateWorld(SEED).islands) {
      const f = buildIslandField(spec);
      const size = spec.size;
      let max = -Infinity;
      for (let k = 0; k < f.gridN * f.gridN; k++) max = Math.max(max, f.heights[k] ?? -Infinity);
      expect(max).toBeLessThanOrEqual(peaks[size] + 1e-4);
      expect(max).toBeGreaterThan(peaks[size] * 0.5);

      for (let a = 0; a < 64; a++) {
        const ang = (a / 64) * 2 * Math.PI;
        const ring = f.r - TUNING.islands.beachRingM * 0.5;
        const h = sampleIslandHeight(f, f.x + ring * Math.cos(ang), f.z + ring * Math.sin(ang));
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThanOrEqual(TUNING.islands.beachMaxM + 1e-6);
      }
      expect(sampleIslandHeight(f, f.x + f.r + 30, f.z)).toBe(TUNING.islands.bottomM);
    }
  });

  it('mismo spec → mismo heightfield (determinista)', () => {
    const spec = generateWorld(SEED).islands[0];
    if (!spec) throw new Error('sin islas');
    const a = buildIslandField(spec).heights;
    const b = buildIslandField(spec).heights;
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('rayo de Rapier a (x, z) da la misma altura que la función de muestreo ±0,05 m en 200 puntos por isla', () => {
    const rng = new Rng(2024);
    let worst = 0;
    let misses = 0;
    for (const f of fieldsOf(SEED)) {
      const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
      createIslandCollider(world, f);
      world.step();
      for (let k = 0; k < RAY_POINTS; k++) {
        const x = f.x + rng.range(-f.r, f.r) * 0.999;
        const z = f.z + rng.range(-f.r, f.r) * 0.999;
        const hitY = rayHeight(world, x, z);
        if (hitY === null) {
          misses++;
          continue;
        }
        worst = Math.max(worst, Math.abs(hitY - sampleIslandHeight(f, x, z)));
      }
      world.free();
    }
    console.log(`islands: error máximo rayo vs muestreo = ${worst.toExponential(3)} m, rayos sin impacto = ${misses}`);
    expect(misses).toBe(0);
    expect(worst).toBeLessThanOrEqual(0.05);
  });
});
