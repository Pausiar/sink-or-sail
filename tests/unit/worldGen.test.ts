import { describe, expect, it } from 'vitest';
import { generateWorld, generateWorldDetailed, measureWorld, type WorldSpec } from '../../src/sim/world/worldGen';
import { TUNING } from '../../src/shared/tuning';

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const W = TUNING.world;

/** Distancia en planta. */
function d(a: { x: number; z: number }, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Todas las rocas del mundo (grupos y arrecife). */
function allRocks(spec: WorldSpec): { x: number; z: number; r: number }[] {
  return [...spec.rockGroups.flatMap((g) => g.rocks), ...spec.reef];
}

describe('generateWorld (M5.1)', () => {
  it('200 semillas: 14 islas, tipos 6/5/3, radios en rango', () => {
    for (const seed of SEEDS) {
      const spec = generateWorld(seed);
      expect(spec.islands.length, `seed ${seed}`).toBe(14);
      const sizes = { small: 0, medium: 0, large: 0 };
      for (const isl of spec.islands) {
        sizes[isl.size]++;
        const [lo, hi] = W.islandRadiusM[isl.size];
        expect(isl.r, `seed ${seed}`).toBeGreaterThanOrEqual(lo);
        expect(isl.r, `seed ${seed}`).toBeLessThanOrEqual(hi);
      }
      expect(sizes).toEqual({ small: 6, medium: 5, large: 3 });
    }
  }, 120_000);

  it('200 semillas: separación ≥ 380 m, ninguna isla ni roca a < 250 m de la salida', () => {
    for (const seed of SEEDS) {
      const m = measureWorld(generateWorld(seed));
      expect(m.minIslandSepM, `seed ${seed}`).toBeGreaterThanOrEqual(380);
      expect(m.minIslandEdgeToStartM, `seed ${seed}`).toBeGreaterThanOrEqual(250);
      expect(m.minRockEdgeToStartM, `seed ${seed}`).toBeGreaterThanOrEqual(250);
      expect(m.minIslandCenterToEndsM, `seed ${seed}`).toBeGreaterThanOrEqual(300);
    }
  }, 120_000);

  it('200 semillas: ruta libre con holgura ≥ 15 m (corredor ≥ 30 m) y ≥ 3 islas en el pasillo', () => {
    for (const seed of SEEDS) {
      const m = measureWorld(generateWorld(seed));
      expect(m.routeFound, `seed ${seed}`).toBe(true);
      expect(m.routeClearanceM, `seed ${seed}`).toBeGreaterThanOrEqual(W.route.marginM);
      expect(m.corridorIslandCount, `seed ${seed}`).toBeGreaterThanOrEqual(3);
    }
  }, 120_000);

  it('200 semillas: problemas vacíos (todas las comprobaciones de §2.1 pasan)', () => {
    for (const seed of SEEDS) {
      expect(measureWorld(generateWorld(seed)).problems, `seed ${seed}`).toEqual([]);
    }
  }, 120_000);

  it('salida en (0, -2100), puerto en z = 2100 con |x| ≤ 600, distancia 4200–4243 m', () => {
    for (const seed of SEEDS) {
      const spec = generateWorld(seed);
      expect(spec.start).toEqual({ x: 0, z: -2100 });
      expect(spec.port.z).toBe(2100);
      expect(Math.abs(spec.port.x)).toBeLessThanOrEqual(600);
      const dist = d(spec.start, spec.port);
      expect(dist, `seed ${seed}`).toBeGreaterThanOrEqual(4200);
      expect(dist, `seed ${seed}`).toBeLessThanOrEqual(4243);
    }
  }, 120_000);

  it('arrecife: 6–10 rocas a 300–450 m del puerto y hueco ≥ 60 m', () => {
    for (const seed of SEEDS) {
      const spec = generateWorld(seed);
      const m = measureWorld(spec);
      expect(m.reefRockCount, `seed ${seed}`).toBeGreaterThanOrEqual(6);
      expect(m.reefRockCount, `seed ${seed}`).toBeLessThanOrEqual(10);
      expect(m.reefGapM, `seed ${seed}`).toBeGreaterThanOrEqual(60);
      // La distancia de la banda se mide a lo largo de la recta puerto-salida (las rocas van a los lados).
      const ux = (spec.start.x - spec.port.x) / d(spec.start, spec.port);
      const uz = (spec.start.z - spec.port.z) / d(spec.start, spec.port);
      for (const r of spec.reef) {
        const along = (r.x - spec.port.x) * ux + (r.z - spec.port.z) * uz;
        expect(along, `seed ${seed}`).toBeGreaterThanOrEqual(W.reef.distFromPortM[0] - 1e-6);
        expect(along, `seed ${seed}`).toBeLessThanOrEqual(W.reef.distFromPortM[1] + 1e-6);
      }
    }
  }, 120_000);

  it('rocas: 40 grupos alrededor de islas (anillo r+20..+90) y 30 sueltos', () => {
    for (const seed of SEEDS) {
      const spec = generateWorld(seed);
      const around = spec.rockGroups.filter((g) => g.origin === 'island');
      const open = spec.rockGroups.filter((g) => g.origin === 'openSea');
      expect(around.length, `seed ${seed}`).toBe(W.rocks.groupsAroundIslands);
      expect(open.length, `seed ${seed}`).toBe(W.rocks.groupsOpenSea);
      for (const g of around) {
        const isl = spec.islands[g.islandId ?? -1];
        expect(isl, `seed ${seed}`).toBeDefined();
        if (!isl) continue;
        const c = g.rocks[0];
        if (!c) continue;
        const dd = d(c, isl);
        expect(dd, `seed ${seed}`).toBeGreaterThanOrEqual(isl.r + W.rocks.ringInnerM - W.rocks.groupSpreadM);
        expect(dd, `seed ${seed}`).toBeLessThanOrEqual(isl.r + W.rocks.ringOuterM + W.rocks.groupSpreadM);
      }
      for (const r of allRocks(spec)) {
        expect(r.r, `seed ${seed}`).toBeGreaterThanOrEqual(W.rocks.radiusM[0]);
        expect(r.r, `seed ${seed}`).toBeLessThanOrEqual(W.rocks.radiusM[1]);
      }
    }
  }, 120_000);

  it('desembarco en la playa (anillo exterior) hacia la recta, y spawns/botín en tierra', () => {
    for (const seed of SEEDS) {
      const spec = generateWorld(seed);
      for (const isl of spec.islands) {
        const dl = d(isl.landing, isl);
        expect(dl, `seed ${seed}`).toBeCloseTo(isl.r - TUNING.islands.beachRingM / 2, 6);
        for (const s of isl.spawns) {
          expect(d(s, isl.landing), `seed ${seed}`).toBeGreaterThanOrEqual(W.placement.spawnFromLandingM);
          expect(d(s, isl), `seed ${seed}`).toBeLessThanOrEqual(isl.r * W.placement.outerFrac + 1e-6);
        }
        for (const l of isl.loot) {
          expect(d(l, isl), `seed ${seed}`).toBeLessThanOrEqual(isl.r * W.placement.outerFrac + 1e-6);
        }
      }
    }
  }, 120_000);

  it('población por tipo de isla (§2.6 y §2.8) y ids de botín solo como lootTableId', () => {
    for (const seed of SEEDS) {
      const spec = generateWorld(seed);
      for (const isl of spec.islands) {
        const pop = W.population[isl.size];
        const serpents = isl.spawns.filter((s) => s.kind === 'serpent').length;
        const skeletons = isl.spawns.filter((s) => s.kind === 'skeleton').length;
        expect(serpents, `seed ${seed}`).toBeGreaterThanOrEqual(pop.serpents[0]);
        expect(serpents, `seed ${seed}`).toBeLessThanOrEqual(pop.serpents[1]);
        expect(skeletons, `seed ${seed}`).toBeGreaterThanOrEqual(pop.skeletons[0]);
        expect(skeletons, `seed ${seed}`).toBeLessThanOrEqual(pop.skeletons[1]);
        const loose = isl.loot.filter((l) => l.lootTableId === 'loose').length;
        expect(loose, `seed ${seed}`).toBeGreaterThanOrEqual(pop.looseLoot[0]);
        expect(loose, `seed ${seed}`).toBeLessThanOrEqual(pop.looseLoot[1]);
        const chests = isl.loot.filter((l) => l.lootTableId !== 'loose');
        expect(chests.length, `seed ${seed}`).toBe(pop.chest ? 1 : 0);
        for (const c of chests) {
          expect(c.lootTableId, `seed ${seed}`).toBe(isl.size === 'medium' ? 'chestSmall' : 'chestLarge');
        }
      }
    }
  }, 120_000);

  it('misma semilla → mismo WorldSpec (JSON idéntico) y JSON ida y vuelta sin pérdida', () => {
    for (const seed of SEEDS) {
      const a = JSON.stringify(generateWorld(seed));
      const b = JSON.stringify(generateWorld(seed));
      expect(a, `seed ${seed}`).toBe(b);
      expect(JSON.parse(a) as WorldSpec, `seed ${seed}`).toEqual(generateWorld(seed));
    }
  }, 120_000);

  it('semillas distintas dan mundos distintos', () => {
    expect(JSON.stringify(generateWorld(1))).not.toBe(JSON.stringify(generateWorld(2)));
  });

  it('reintentos deterministas: cuántos intentos hacen falta en 200 semillas', () => {
    const counts: Record<number, number> = {};
    for (const seed of SEEDS) {
      const { attempts } = generateWorldDetailed(seed);
      counts[attempts] = (counts[attempts] ?? 0) + 1;
    }
    // Todas las semillas deben converger dentro del límite interno de intentos.
    expect(Math.max(...Object.keys(counts).map(Number))).toBeLessThanOrEqual(500);
    expect(Object.values(counts).reduce((s, v) => s + v, 0)).toBe(SEEDS.length);
  }, 120_000);
});
