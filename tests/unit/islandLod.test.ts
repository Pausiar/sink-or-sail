import { describe, expect, it } from 'vitest';
import { buildIslandField } from '../../src/sim/world/islands';
import { generateWorld } from '../../src/sim/world/worldGen';
import { buildTerrainGeometry, buildTerrainLodGeometry, ISLAND_VIEW, shoreDistanceM } from '../../src/client/render/views/islandView';

// LOD de islas (PLAN.md M5.5): la malla de 17×17 es un submuestreo de la de 65×65.
describe('LOD de islas (M5.5)', () => {
  const spec = generateWorld(1);
  const isl = spec.islands[0]!;
  const field = buildIslandField(isl);
  const full = buildTerrainGeometry(field);
  const lod = buildTerrainLodGeometry(full, field.gridN, ISLAND_VIEW.lodGridN);
  const N = field.gridN;
  const L = ISLAND_VIEW.lodGridN;
  const step = (N - 1) / (L - 1);

  it('la malla de LOD tiene L × L vértices y 2 (L−1)² triángulos', () => {
    expect(lod.getAttribute('position').count).toBe(L * L);
    expect(lod.getIndex()!.count).toBe((L - 1) * (L - 1) * 6);
    expect(Number.isInteger(step)).toBe(true);
  });

  it('cada vértice de LOD coincide con el vértice completo de la misma posición (posición, normal y color)', () => {
    const fp = full.getAttribute('position');
    const fn = full.getAttribute('normal');
    const fc = full.getAttribute('color');
    const lp = lod.getAttribute('position');
    const ln = lod.getAttribute('normal');
    const lc = lod.getAttribute('color');
    for (let a = 0; a < L; a++) {
      for (let b = 0; b < L; b++) {
        const dst = a * L + b;
        const src = a * step * N + b * step;
        for (let c = 0; c < 3; c++) {
          expect(lp.getComponent(dst, c)).toBe(fp.getComponent(src, c));
          expect(ln.getComponent(dst, c)).toBe(fn.getComponent(src, c));
          expect(lc.getComponent(dst, c)).toBe(fc.getComponent(src, c));
        }
      }
    }
  });

  it('la altura de LOD en sus vértices es la del heightfield de la sim (misma función que la física)', () => {
    const lp = lod.getAttribute('position');
    for (let a = 0; a < L; a++) {
      for (let b = 0; b < L; b++) {
        const h = field.heights[a * step * N + b * step]!;
        expect(lp.getY(a * L + b)).toBeCloseTo(h, 5);
      }
    }
  });

  it('distancia a la orilla: 0 dentro del radio y centro − radio fuera', () => {
    const iso = { x: 10, z: -20, r: 50 };
    expect(shoreDistanceM(10, -20, iso)).toBe(0);
    expect(shoreDistanceM(10 + 80, -20, iso)).toBeCloseTo(30, 9);
  });
});
