import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildIslandField, sampleIslandHeight } from '../../src/sim/world/islands';
import { generateWorld } from '../../src/sim/world/worldGen';
import {
  buildTerrainGeometry,
  ISLAND_VIEW,
  placeBushes,
  placePalms,
  slopeDeg,
} from '../../src/client/render/views/islandView';

// Reglas de la vista de islas (M5.4): palmeras y arbustos sobre el heightfield de la sim.
describe('vista de islas (M5.4)', () => {
  const seeds = [1, 2, 3, 4, 5];

  it('la salida está en x = 0 y al sur del puerto (la vista usa coordenadas de la sim)', () => {
    for (const seed of seeds) {
      const spec = generateWorld(seed);
      expect(spec.start.x).toBeCloseTo(0, 9);
      expect(spec.start.z).toBeLessThan(0);
      expect(spec.port.z).toBeGreaterThan(0);
    }
  });

  it('palmeras: pendiente < 20°, altura 1,5–8 m y base sobre el heightfield (±0,3 m)', () => {
    let total = 0;
    for (const seed of seeds) {
      const spec = generateWorld(seed);
      for (const isl of spec.islands) {
        const field = buildIslandField(isl);
        for (const p of placePalms(field, isl)) {
          total++;
          expect(slopeDeg(field, p.x, p.z), `seed ${seed} isla ${isl.id}`).toBeLessThan(ISLAND_VIEW.palmSlopeMaxDeg);
          const h = sampleIslandHeight(field, p.x, p.z);
          expect(h).toBeGreaterThanOrEqual(ISLAND_VIEW.palmHeightMinM);
          expect(h).toBeLessThanOrEqual(ISLAND_VIEW.palmHeightMaxM);
          expect(Math.abs(p.y - h)).toBeLessThanOrEqual(0.3);
        }
      }
    }
    expect(total).toBeGreaterThan(0);
  });

  it('arbustos: pendiente < 30° y dentro del rango de altura', () => {
    for (const seed of seeds) {
      const spec = generateWorld(seed);
      for (const isl of spec.islands) {
        const field = buildIslandField(isl);
        const palms = placePalms(field, isl);
        for (const b of placeBushes(field, isl, palms)) {
          expect(slopeDeg(field, b.x, b.z)).toBeLessThan(ISLAND_VIEW.bushSlopeMaxDeg);
          const h = sampleIslandHeight(field, b.x, b.z);
          expect(h).toBeGreaterThanOrEqual(ISLAND_VIEW.bushHeightMinM);
          expect(h).toBeLessThanOrEqual(ISLAND_VIEW.bushHeightMaxM);
        }
      }
    }
  });

  it('la colocación es determinista por semilla', () => {
    const spec = generateWorld(3);
    const isl = spec.islands[0]!;
    const field = buildIslandField(isl);
    expect(placePalms(field, isl)).toEqual(placePalms(buildIslandField(isl), isl));
  });

  it('la malla del terreno tiene normales hacia arriba y los triángulos de la sim', () => {
    const spec = generateWorld(1);
    const field = buildIslandField(spec.islands[0]!);
    const geo = buildTerrainGeometry(field);
    const N = field.gridN;
    expect(geo.getIndex()!.count).toBe((N - 1) * (N - 1) * 6);
    const normal = geo.getAttribute('normal');
    for (let i = 0; i < normal.count; i++) {
      expect(normal.getY(i)).toBeGreaterThan(0);
    }
    // Los vértices de la malla son los del heightfield de la sim (misma altura en cada índice).
    const pos = geo.getAttribute('position');
    const cs = (2 * field.r) / (N - 1);
    const v = new THREE.Vector3().fromBufferAttribute(pos, 2 * N + 5);
    // Float32 en la malla: tolerancia de 1e-4 m.
    expect(v.y).toBeCloseTo(field.heights[2 * N + 5]!, 4);
    expect(v.x).toBeCloseTo(-field.r + 2 * cs, 4);
  });
});
