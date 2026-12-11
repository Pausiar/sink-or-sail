import { describe, expect, it } from 'vitest';
import { slopeDeg } from '../../src/client/render/views/islandView';
import { Simulation } from '../../src/sim/simulation';
import { itemDef } from '../../src/sim/items/itemDefs';
import { buildIslandField, sampleIslandHeight, slopeDegAt } from '../../src/sim/world/islands';
import { generateWorld, type IslandSpec, type Point2 } from '../../src/sim/world/worldGen';
import { TUNING } from '../../src/shared/tuning';
import { Rng } from '../../src/sim/core/rng';

// Botín de isla: colocación en suelo llano, cofres en la parte alta o detrás de enemigos, y objetos de la sim
// posados en el heightfield (PLAN.md M7.2). La auditoría de escena cubre el resto con rayos de Rapier.

const L = TUNING.loot;
const SEEDS = 40;

function d(a: Point2, b: Point2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

describe('colocación del botín (M7.2)', () => {
  it('cada punto de botín está sobre tierra y en pendiente < slopeMaxDeg; los cofres cumplen la regla de altura o enemigo', () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const spec = generateWorld(seed);
      for (const isl of spec.islands) {
        const field = buildIslandField(isl);
        const maxH = Math.max(...field.heights);
        for (const l of isl.loot) {
          const ground = sampleIslandHeight(field, l.x, l.z);
          expect(ground, `seed ${seed} isla ${isl.id}`).toBeGreaterThanOrEqual(L.minGroundM);
          expect(slopeDegAt(field, l.x, l.z), `seed ${seed} isla ${isl.id}`).toBeLessThan(L.slopeMaxDeg);
          if (l.lootTableId === 'loose') continue;
          const high = ground >= L.chestHighFrac * maxH;
          const behind = isl.spawns.some((s) => d(s, l) <= L.chestBehindEnemyM && d(l, isl.landing) > d(s, isl.landing));
          expect(high || behind, `seed ${seed} isla ${isl.id}: cofre sin altura ni enemigo`).toBe(true);
        }
        expectChestsApart(isl, seed);
      }
    }
  }, 120_000);

  it('la pendiente de la colocación es la misma que la de la vista (islandView.slopeDeg)', () => {
    const rng = new Rng(20260101);
    for (const seed of [1, 2, 3]) {
      const spec = generateWorld(seed);
      for (const isl of spec.islands) {
        const field = buildIslandField(isl);
        for (let k = 0; k < 50; k++) {
          const x = isl.x + rng.range(-isl.r, isl.r);
          const z = isl.z + rng.range(-isl.r, isl.r);
          expect(slopeDegAt(field, x, z)).toBeCloseTo(slopeDeg(field, x, z), 9);
        }
      }
    }
  });
});

function expectChestsApart(isl: IslandSpec, seed: number): void {
  const chests = isl.loot.filter((l) => l.lootTableId !== 'loose');
  for (let i = 0; i < chests.length; i++) {
    for (let j = i + 1; j < chests.length; j++) {
      expect(d(chests[i]!, chests[j]!), `seed ${seed}`).toBeGreaterThanOrEqual(L.chestMinSepM);
    }
  }
}

describe('objetos y cofres en la sim (M7.2)', () => {
  it('la sim crea un objeto por tirada del botín suelto y un cofre por punto de cofre, posados en el relieve', async () => {
    const seed = 3;
    const sim = await Simulation.create(seed);
    try {
      const s = sim.getState();
      const spec = sim.getWorldSpec();
      const looseSpec = spec.islands.reduce((n, isl) => n + isl.loot.filter((l) => l.lootTableId === 'loose').length, 0);
      const chestSpec = spec.islands.reduce((n, isl) => n + isl.loot.filter((l) => l.lootTableId !== 'loose').length, 0);
      expect(s.chests).toHaveLength(chestSpec);
      expect(s.worldObjects.length).toBeGreaterThanOrEqual(looseSpec);
      for (const c of s.chests) {
        expect(c.contents.length).toBeGreaterThanOrEqual(2);
        expect(c.opened).toBe(false);
      }
      // Cada objeto de isla: centro = suelo exacto + medio alto del objeto (error < 1e-9 m).
      for (const o of s.worldObjects) {
        const isl = spec.islands.find((i) => Math.hypot(o.pos.x - i.x, o.pos.z - i.z) <= i.r);
        expect(isl, 'objeto fuera de isla').toBeDefined();
        const ground = sampleIslandHeight(buildIslandField(isl!), o.pos.x, o.pos.z);
        expect(Math.abs(o.pos.y - (ground + itemDef(o.item.defId).heightM / 2))).toBeLessThan(1e-9);
        expect(o.mode).toBe('rest');
      }
    } finally {
      sim.dispose();
    }
  }, 60_000);

  it('misma semilla, mismo botín: el hash del estado coincide al empezar', async () => {
    const a = await Simulation.create(5);
    const b = await Simulation.create(5);
    try {
      expect(a.hash()).toBe(b.hash());
    } finally {
      a.dispose();
      b.dispose();
    }
  }, 60_000);
});
