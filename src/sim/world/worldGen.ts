// Generador del mundo por semilla (PLAN.md §2.1, M5.1). Solo datos, JSON puro:
// salida, puerto, islas (con desembarco, spawns y botín), rocas y arrecife del puerto.
// Usa el stream 'world'. Si un intento no cumple las condiciones se reintenta con una
// sub-semilla derivada del mismo stream (determinista).

import { TUNING } from '../../shared/tuning';
import { Rng, RngStreams } from '../core/rng';
import { buildIslandField, sampleIslandHeight, slopeDegAt, type IslandField } from './islands';

/** Tamaño de isla según §2.1. */
export type IslandSize = 'small' | 'medium' | 'large';
/** Tipo de enemigo de isla (§2.6). */
export type EnemyKind = 'serpent' | 'skeleton';
/** Id de tabla de botín (§2.8). Los ids de objetos concretos se resuelven más tarde. */
export type LootTableId = 'loose' | 'chestSmall' | 'chestLarge';

/** Punto en el plano (x, z), en metros. */
export interface Point2 {
  readonly x: number;
  readonly z: number;
}

/** Punto de aparición de un enemigo. */
export interface SpawnSpec extends Point2 {
  readonly kind: EnemyKind;
}

/** Punto de botín: objeto suelto o cofre. */
export interface LootSpec extends Point2 {
  readonly lootTableId: LootTableId;
}

/** Roca (círculo en planta). */
export interface RockSpec extends Point2 {
  readonly r: number;
}

/** Grupo de rocas: alrededor de una isla o suelto en mar abierto. */
export interface RockGroupSpec {
  readonly origin: 'island' | 'openSea';
  readonly islandId: number | null;
  readonly rocks: readonly RockSpec[];
}

/** Isla del mundo. La altura se genera después con islands.ts desde `noiseSeed`. */
export interface IslandSpec extends Point2 {
  readonly id: number;
  readonly size: IslandSize;
  /** Radio de la isla en planta (m). */
  readonly r: number;
  /** Semilla del relieve de esta isla (fBm). */
  readonly noiseSeed: number;
  /** Punto de desembarco: playa más cercana a la recta salida-puerto. */
  readonly landing: Point2;
  readonly spawns: readonly SpawnSpec[];
  readonly loot: readonly LootSpec[];
}

/** Mundo completo, serializable a JSON. */
export interface WorldSpec {
  readonly seed: number;
  readonly start: Point2;
  readonly port: Point2;
  readonly islands: readonly IslandSpec[];
  readonly rockGroups: readonly RockGroupSpec[];
  /** Banda de rocas del arrecife del puerto. */
  readonly reef: readonly RockSpec[];
}

/**
 * Rumbo directo de la salida al puerto en el convenio de `dirRad` del viento: (cos, sin) sobre (x, z).
 * Es el origen único de `courseToPortRad` para `Weather` (sim y barco).
 */
export function courseToPortRad(spec: Pick<WorldSpec, 'start' | 'port'>): number {
  return Math.atan2(spec.port.z - spec.start.z, spec.port.x - spec.start.x);
}

/** Magnitudes medidas sobre un mundo, para comprobar §2.1 con números. */
export interface WorldMetrics {
  islandCount: number;
  /** Mínima distancia entre centros de islas (m). */
  minIslandSepM: number;
  /** Mínima distancia del borde de una isla a la salida (m). */
  minIslandEdgeToStartM: number;
  /** Mínima distancia del borde de una roca a la salida (m). */
  minRockEdgeToStartM: number;
  /** Mínima distancia del centro de una isla a la salida o al puerto (m). */
  minIslandCenterToEndsM: number;
  /** Islas con el centro a <= corridorTestDistM de la recta salida-puerto. */
  corridorIslandCount: number;
  reefRockCount: number;
  /** Hueco navegable entre las rocas más interiores del arrecife (m). */
  reefGapM: number;
  routeFound: boolean;
  /** Longitud del camino A* (m). */
  routeLengthM: number;
  /** Mínima distancia borde a borde del camino a cualquier isla o roca (m). Corredor = 2 × esto. */
  routeClearanceM: number;
  /** Causas por las que el mundo no cumple. Vacío = válido. */
  problems: string[];
}

const W = TUNING.world;
const I = TUNING.islands;
const SIZES: readonly IslandSize[] = ['small', 'medium', 'large'];
const MAX_ATTEMPTS = 500;
const SEED_MAX = 0x7fffffff;
const TWO_PI = 2 * Math.PI;

/** Círculo de obstáculo (isla o roca). */
interface Disc {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

/** Isla en construcción, antes de añadir spawns y botín. */
interface PlacedIsland extends Disc {
  readonly size: IslandSize;
}

/** Estado de colocación de rocas dentro de un intento. */
interface RockCtx {
  readonly islands: readonly PlacedIsland[];
  readonly start: Point2;
  readonly rocks: RockSpec[];
}

/** Genera el mundo de una semilla. Misma semilla, mismo resultado. */
export function generateWorld(seed: number): WorldSpec {
  return generateWorldDetailed(seed).spec;
}

/** Igual que generateWorld, y además cuántos intentos hicieron falta (1 = sin reintentos). */
export function generateWorldDetailed(seed: number): { spec: WorldSpec; attempts: number } {
  const master = new RngStreams(seed).stream('world');
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const rng = new Rng(master.int(0, SEED_MAX));
    const spec = tryGenerate(seed, rng);
    if (spec && measureWorld(spec).problems.length === 0) return { spec, attempts: attempt };
  }
  throw new Error(`generateWorld: semilla ${seed} sin mundo válido tras ${MAX_ATTEMPTS} intentos`);
}

/** Mide un mundo y lista los incumplimientos de §2.1 / M5.1. */
export function measureWorld(spec: WorldSpec): WorldMetrics {
  const islands = spec.islands;
  const rocks = spec.rockGroups.flatMap((g) => g.rocks).concat(spec.reef);
  const { start, port } = spec;

  let minSep = Infinity;
  let minEdgeStart = Infinity;
  let minCenterEnds = Infinity;
  let corridor = 0;
  for (let i = 0; i < islands.length; i++) {
    const a = islands[i];
    if (!a) continue;
    minEdgeStart = Math.min(minEdgeStart, dist(a, start) - a.r);
    minCenterEnds = Math.min(minCenterEnds, dist(a, start), dist(a, port));
    if (distToSegment(a, start, port) <= W.corridorTestDistM) corridor++;
    for (let j = i + 1; j < islands.length; j++) {
      const b = islands[j];
      if (b) minSep = Math.min(minSep, dist(a, b));
    }
  }
  let minRockEdgeStart = Infinity;
  for (const r of rocks) minRockEdgeStart = Math.min(minRockEdgeStart, dist(r, start) - r.r);

  const reefGap = reefGapOf(spec.reef, start, port);
  const obstacles: Disc[] = [...islands, ...rocks];
  const route = findRoute(start, port, obstacles);

  const m: WorldMetrics = {
    islandCount: islands.length,
    minIslandSepM: minSep,
    minIslandEdgeToStartM: minEdgeStart,
    minRockEdgeToStartM: minRockEdgeStart,
    minIslandCenterToEndsM: minCenterEnds,
    corridorIslandCount: corridor,
    reefRockCount: spec.reef.length,
    reefGapM: reefGap,
    routeFound: route.found,
    routeLengthM: route.lengthM,
    routeClearanceM: route.clearanceM,
    problems: [],
  };
  const p = m.problems;
  const expected = TUNING.world.islandCount.small + TUNING.world.islandCount.medium + TUNING.world.islandCount.large;
  if (m.islandCount !== expected) p.push(`islas ${m.islandCount} != ${expected}`);
  if (m.minIslandSepM < W.islandMinSepM) p.push(`separación ${m.minIslandSepM.toFixed(1)} < ${W.islandMinSepM}`);
  if (m.minIslandEdgeToStartM < W.startClearM) p.push(`isla a ${m.minIslandEdgeToStartM.toFixed(1)} m de la salida`);
  if (m.minRockEdgeToStartM < W.startClearM) p.push(`roca a ${m.minRockEdgeToStartM.toFixed(1)} m de la salida`);
  if (m.minIslandCenterToEndsM < W.islandMinFromEndsM) p.push(`isla a ${m.minIslandCenterToEndsM.toFixed(1)} m de un extremo`);
  if (m.corridorIslandCount < W.corridorIslands) p.push(`pasillo con ${m.corridorIslandCount} islas`);
  if (m.reefRockCount < W.reef.rocksMin || m.reefRockCount > W.reef.rocksMax) p.push(`arrecife con ${m.reefRockCount} rocas`);
  if (m.reefGapM < W.reef.gapMinM) p.push(`hueco del arrecife ${m.reefGapM.toFixed(1)} m`);
  if (!m.routeFound) p.push('sin ruta libre');
  else if (m.routeClearanceM < W.route.marginM) p.push(`ruta a ${m.routeClearanceM.toFixed(1)} m de un obstáculo`);
  return m;
}

/** Un intento de generación. Devuelve null si no encuentra sitio para algún elemento. */
function tryGenerate(seed: number, rng: Rng): WorldSpec | null {
  const start: Point2 = { x: 0, z: W.startZM };
  const sign = rng.chance(0.5) ? 1 : -1;
  const port: Point2 = { x: sign * rng.range(0, W.portLateralMaxM), z: W.portZM };

  // Tipos de isla en orden aleatorio. Las tres primeras son las del pasillo.
  const types: IslandSize[] = [];
  for (const size of SIZES) for (let k = 0; k < W.islandCount[size]; k++) types.push(size);
  const order = shuffled(types, rng);

  const placed: PlacedIsland[] = [];
  const noiseSeeds: number[] = [];
  for (let i = 0; i < order.length; i++) {
    const size = order[i] as IslandSize;
    const [lo, hi] = W.islandRadiusM[size];
    const r = rng.range(lo, hi);
    const c = placeIsland(rng, i < W.corridorIslands, r, placed, start, port);
    if (!c) return null;
    placed.push({ x: c.x, z: c.z, r, size });
    noiseSeeds.push(rng.int(1, SEED_MAX));
  }

  const ctx: RockCtx = { islands: placed, start, rocks: [] };
  const rockGroups: RockGroupSpec[] = [];
  for (let g = 0; g < W.rocks.groupsAroundIslands; g++) {
    const id = g % placed.length;
    const isl = placed[id];
    if (!isl) return null;
    const rocks = placeRockGroup(rng, ctx, () => {
      const a = rng.range(0, TWO_PI);
      const d = isl.r + rng.range(W.rocks.ringInnerM, W.rocks.ringOuterM);
      return { x: isl.x + d * Math.cos(a), z: isl.z + d * Math.sin(a) };
    });
    if (!rocks) return null;
    rockGroups.push({ origin: 'island', islandId: id, rocks });
  }
  for (let g = 0; g < W.rocks.groupsOpenSea; g++) {
    const rocks = placeRockGroup(rng, ctx, () => uniformInDisc(rng, W.rocks.maxAbsM));
    if (!rocks) return null;
    rockGroups.push({ origin: 'openSea', islandId: null, rocks });
  }

  const reef = placeReef(rng, ctx, port);
  if (!reef) return null;

  const islands: IslandSpec[] = [];
  for (let i = 0; i < placed.length; i++) {
    const p = placed[i];
    const noiseSeed = noiseSeeds[i];
    if (!p || noiseSeed === undefined) return null;
    const landing = landingFor(p, start, port);
    const pop = populate(rng, p, landing, noiseSeed);
    if (!pop) return null;
    islands.push({
      id: i,
      size: p.size,
      x: p.x,
      z: p.z,
      r: p.r,
      noiseSeed,
      landing,
      spawns: pop.spawns,
      loot: pop.loot,
    });
  }
  return { seed, start, port, islands, rockGroups, reef };
}

/** Busca centro para una isla que cumple separaciones. */
function placeIsland(
  rng: Rng,
  corridor: boolean,
  r: number,
  placed: readonly PlacedIsland[],
  start: Point2,
  port: Point2,
): Point2 | null {
  const dx = port.x - start.x;
  const dz = port.z - start.z;
  const len = Math.hypot(dx, dz);
  for (let t = 0; t < 2000; t++) {
    let c: Point2;
    if (corridor) {
      const f = rng.range(0.1, 0.9);
      const lat = rng.range(-W.corridorPlaceHalfWidthM, W.corridorPlaceHalfWidthM);
      c = {
        x: start.x + dx * f + (-dz / len) * lat,
        z: start.z + dz * f + (dx / len) * lat,
      };
    } else {
      c = uniformInDisc(rng, W.islandMaxAbsM - r);
    }
    if (islandSpotOk(c, r, placed, start, port)) return c;
  }
  return null;
}

/** Comprueba separación entre islas, distancia a salida y puerto. */
function islandSpotOk(
  c: Point2,
  r: number,
  placed: readonly PlacedIsland[],
  start: Point2,
  port: Point2,
): boolean {
  if (dist(c, start) < Math.max(W.islandMinFromEndsM, r + W.startClearM)) return false;
  if (dist(c, port) < W.islandMinFromEndsM) return false;
  for (const p of placed) if (dist(c, p) < W.islandMinSepM) return false;
  return true;
}

/** Coloca un grupo de rocas alrededor de un centro muestreado. Null si no encuentra sitio. */
function placeRockGroup(rng: Rng, ctx: RockCtx, sampleCenter: () => Point2): RockSpec[] | null {
  for (let t = 0; t < 100; t++) {
    const center = sampleCenter();
    const n = rng.int(W.rocks.groupSize[0], W.rocks.groupSize[1]);
    const group: RockSpec[] = [];
    let ok = true;
    for (let k = 0; k < n && ok; k++) {
      const a = rng.range(0, TWO_PI);
      const rad = W.rocks.groupSpreadM * Math.sqrt(rng.next());
      const r = rng.range(W.rocks.radiusM[0], W.rocks.radiusM[1]);
      const p = { x: center.x + rad * Math.cos(a), z: center.z + rad * Math.sin(a), r };
      if (rockFits(p, [...ctx.rocks, ...group], ctx)) group.push(p);
      else ok = false;
    }
    if (ok) {
      ctx.rocks.push(...group);
      return group;
    }
  }
  return null;
}

/** Una roca cabe si no toca islas, no está junto a la salida, no choca con otras rocas. */
function rockFits(p: RockSpec, others: readonly RockSpec[], ctx: RockCtx): boolean {
  if (dist(p, ctx.start) - p.r < W.startClearM) return false;
  if (Math.hypot(p.x, p.z) + p.r > W.rocks.maxAbsM) return false;
  for (const isl of ctx.islands) {
    if (dist(p, isl) < isl.r + p.r + W.rocks.islandMarginM) return false;
  }
  for (const o of others) {
    if (dist(p, o) < o.r + p.r + 2) return false;
  }
  return true;
}

/** Banda de rocas a 300–450 m del puerto, con un hueco central de al menos gapMinM. */
function placeReef(rng: Rng, ctx: RockCtx, port: Point2): RockSpec[] | null {
  const ux = ctx.start.x - port.x;
  const uz = ctx.start.z - port.z;
  const ul = Math.hypot(ux, uz);
  const dirX = ux / ul;
  const dirZ = uz / ul;
  const nX = -dirZ;
  const nZ = dirX;
  const d = rng.range(W.reef.distFromPortM[0], W.reef.distFromPortM[1]);
  const cx = port.x + dirX * d;
  const cz = port.z + dirZ * d;
  const total = rng.int(W.reef.rocksMin, W.reef.rocksMax);
  const left = Math.ceil(total / 2);
  const reef: RockSpec[] = [];
  for (const [count, side] of [
    [left, 1],
    [total - left, -1],
  ] as const) {
    let lat = 0;
    let prevR = 0;
    for (let k = 0; k < count; k++) {
      const r = rng.range(W.rocks.radiusM[0], W.rocks.radiusM[1]);
      lat = k === 0 ? W.reef.gapMinM / 2 + 2 + r : lat + prevR + r + rng.range(W.reef.spacingM[0], W.reef.spacingM[1]);
      const p = { x: cx + nX * side * lat, z: cz + nZ * side * lat, r };
      if (!rockFits(p, [...ctx.rocks, ...reef], ctx)) return null;
      reef.push(p);
      prevR = r;
    }
  }
  ctx.rocks.push(...reef);
  return reef;
}

/** Punto de desembarco: en la playa (anillo exterior) de la isla, hacia la recta salida-puerto. */
function landingFor(isl: PlacedIsland, start: Point2, port: Point2): Point2 {
  const q = closestOnSegment(isl, start, port);
  let dx = q.x - isl.x;
  let dz = q.z - isl.z;
  let len = Math.hypot(dx, dz);
  if (len < 1e-6) {
    // La recta pasa por el centro: se usa la normal de la recta.
    dx = -(port.z - start.z);
    dz = port.x - start.x;
    len = Math.hypot(dx, dz);
  }
  const rr = isl.r - I.beachRingM / 2;
  return { x: isl.x + (dx / len) * rr, z: isl.z + (dz / len) * rr };
}

/** Enemigos y botín de una isla (§2.6 y §2.8). Null si no hay sitio. El botín se posa en suelo llano (M7.2). */
function populate(
  rng: Rng,
  isl: PlacedIsland,
  landing: Point2,
  noiseSeed: number,
): { spawns: SpawnSpec[]; loot: LootSpec[] } | null {
  const pop = W.population[isl.size];
  const field = buildIslandField({ x: isl.x, z: isl.z, r: isl.r, size: isl.size, noiseSeed });
  const taken: Point2[] = [];
  const chests: Point2[] = [];
  const spawns: SpawnSpec[] = [];
  const loot: LootSpec[] = [];

  const enemyCount = (kind: EnemyKind): number =>
    kind === 'serpent' ? rng.int(pop.serpents[0], pop.serpents[1]) : rng.int(pop.skeletons[0], pop.skeletons[1]);
  for (const kind of ['serpent', 'skeleton'] as const) {
    for (let k = 0; k < enemyCount(kind); k++) {
      const p = inlandPoint(rng, isl, taken, landing, W.placement.spawnFromLandingM);
      if (!p) return null;
      taken.push(p);
      spawns.push({ kind, x: p.x, z: p.z });
    }
  }

  const chestId: LootTableId = isl.size === 'medium' ? 'chestSmall' : 'chestLarge';
  const lootIds: LootTableId[] = [];
  for (let k = 0; k < rng.int(pop.looseLoot[0], pop.looseLoot[1]); k++) lootIds.push('loose');
  if (pop.chest) lootIds.push(chestId);
  for (const lootTableId of lootIds) {
    const isChest = lootTableId !== 'loose';
    const p = lootPoint(rng, isl, field, taken, chests, spawns, landing, isChest);
    if (!p) return null;
    taken.push(p);
    if (isChest) chests.push(p);
    loot.push({ lootTableId, x: p.x, z: p.z });
  }
  return { spawns, loot };
}

/**
 * Punto de botín tierra adentro (M7.2): suelo a ≥ loot.minGroundM y pendiente < loot.slopeMaxDeg. Un cofre además va
 * en la parte alta de la isla (suelo ≥ chestHighFrac de la cima) o a menos de chestBehindEnemyM de un enemigo y más
 * lejos del desembarco que él; y a ≥ chestMinSepM de otro cofre. Null si no hay sitio en `maxTries` intentos.
 */
function lootPoint(
  rng: Rng,
  isl: PlacedIsland,
  field: IslandField,
  taken: readonly Point2[],
  chests: readonly Point2[],
  spawns: readonly SpawnSpec[],
  landing: Point2,
  isChest: boolean,
): Point2 | null {
  const L = TUNING.loot;
  const pl = W.placement;
  let maxH = Number.NEGATIVE_INFINITY;
  for (const h of field.heights) maxH = Math.max(maxH, h);
  for (let t = 0; t < L.maxTries; t++) {
    const a = rng.range(0, TWO_PI);
    const d = isl.r * rng.range(pl.innerFrac, pl.outerFrac);
    const p = { x: isl.x + d * Math.cos(a), z: isl.z + d * Math.sin(a) };
    if (taken.some((q) => dist(p, q) < pl.minSpacingM)) continue;
    const ground = sampleIslandHeight(field, p.x, p.z);
    if (ground < L.minGroundM) continue;
    if (slopeDegAt(field, p.x, p.z) >= L.slopeMaxDeg) continue;
    if (isChest) {
      if (chests.some((q) => dist(p, q) < L.chestMinSepM)) continue;
      const high = ground >= L.chestHighFrac * maxH;
      const behind = spawns.some((s) => dist(p, s) <= L.chestBehindEnemyM && dist(p, landing) > dist(s, landing));
      if (!high && !behind) continue;
    }
    return p;
  }
  return null;
}

/** Punto tierra adentro de la isla, lejos del desembarco y de otros puntos. */
function inlandPoint(rng: Rng, isl: PlacedIsland, taken: readonly Point2[], landing: Point2, minLandingM: number): Point2 | null {
  const pl = W.placement;
  for (let t = 0; t < pl.maxTries; t++) {
    const a = rng.range(0, TWO_PI);
    const d = isl.r * rng.range(pl.innerFrac, pl.outerFrac);
    const p = { x: isl.x + d * Math.cos(a), z: isl.z + d * Math.sin(a) };
    if (minLandingM > 0 && dist(p, landing) < minLandingM) continue;
    if (taken.some((q) => dist(p, q) < pl.minSpacingM)) continue;
    return p;
  }
  return null;
}

/** Resultado de la búsqueda de ruta en grilla. */
interface RouteResult {
  found: boolean;
  lengthM: number;
  clearanceM: number;
}

/** A* en grilla de `route.cellM` con obstáculos inflados por `route.marginM`. Mide la holgura del camino. */
function findRoute(start: Point2, port: Point2, obstacles: readonly Disc[]): RouteResult {
  const cell = W.route.cellM;
  const half = W.radiusM;
  const n = Math.round((2 * half) / cell);
  const margin = W.route.marginM;
  const blocked = new Uint8Array(n * n);
  const toIdx = (v: number): number => Math.min(n - 1, Math.max(0, Math.floor((v + half) / cell)));
  for (const o of obstacles) {
    const R = o.r + margin;
    const i0 = toIdx(o.x - R);
    const i1 = toIdx(o.x + R);
    const j0 = toIdx(o.z - R);
    const j1 = toIdx(o.z + R);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cx = -half + (i + 0.5) * cell;
        const cz = -half + (j + 0.5) * cell;
        if (Math.hypot(cx - o.x, cz - o.z) < R) blocked[j * n + i] = 1;
      }
    }
  }
  const s = toIdx(start.x) + toIdx(start.z) * n;
  const g = toIdx(port.x) + toIdx(port.z) * n;
  const none: RouteResult = { found: false, lengthM: 0, clearanceM: 0 };
  if (blocked[s] || blocked[g]) return none;

  const cellPath = astar(n, blocked, s, g);
  if (!cellPath) return none;

  const pts: Point2[] = [start];
  for (const idx of cellPath) {
    const i = idx % n;
    const j = Math.floor(idx / n);
    pts.push({ x: -half + (i + 0.5) * cell, z: -half + (j + 0.5) * cell });
  }
  pts.push(port);

  let lengthM = 0;
  let clearanceM = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    if (!a || !b) continue;
    const L = dist(a, b);
    lengthM += L;
    const steps = Math.max(1, Math.ceil(L / 2));
    for (let s2 = 0; s2 <= steps; s2++) {
      const f = s2 / steps;
      const p = { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
      for (const o of obstacles) clearanceM = Math.min(clearanceM, Math.hypot(p.x - o.x, p.z - o.z) - o.r);
    }
  }
  return { found: true, lengthM, clearanceM };
}

/** A* de 8 vecinos sin cortar esquinas. Devuelve índices de celda desde (excl. origen) hasta el destino. */
function astar(n: number, blocked: Uint8Array, s: number, g: number): number[] | null {
  const gx = g % n;
  const gy = Math.floor(g / n);
  const cost = new Float64Array(n * n).fill(Infinity);
  const came = new Int32Array(n * n).fill(-1);
  const closed = new Uint8Array(n * n);
  const heap = new MinHeap();
  cost[s] = 0;
  heap.push(0, s);
  const DIAG = Math.SQRT2;
  while (heap.size > 0) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    if (cur === g) {
      const out: number[] = [];
      for (let at = g; at !== s; at = came[at] ?? s) out.push(at);
      return out.reverse();
    }
    closed[cur] = 1;
    const ci = cur % n;
    const cj = Math.floor(cur / n);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue;
        const ni = ci + di;
        const nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const nIdx = nj * n + ni;
        if (blocked[nIdx] || closed[nIdx]) continue;
        const diag = di !== 0 && dj !== 0;
        if (diag && (blocked[cj * n + ni] || blocked[nj * n + ci])) continue;
        const step = diag ? DIAG : 1;
        const cand = (cost[cur] ?? 0) + step;
        if (cand < (cost[nIdx] ?? Infinity)) {
          cost[nIdx] = cand;
          came[nIdx] = cur;
          const h = Math.hypot(ni - gx, nj - gy);
          heap.push(cand + h, nIdx);
        }
      }
    }
  }
  return null;
}

/** Cola de prioridad mínima (f, índice) para A*. */
class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, val: number): void {
    this.keys.push(key);
    this.vals.push(val);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((this.keys[p] ?? 0) <= (this.keys[i] ?? 0)) break;
      this.swap(i, p);
      i = p;
    }
  }

  pop(): number {
    const top = this.vals[0] ?? 0;
    const lastK = this.keys.pop() ?? 0;
    const lastV = this.vals.pop() ?? 0;
    if (this.keys.length > 0) {
      this.keys[0] = lastK;
      this.vals[0] = lastV;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.keys.length && (this.keys[l] ?? 0) < (this.keys[m] ?? 0)) m = l;
        if (r < this.keys.length && (this.keys[r] ?? 0) < (this.keys[m] ?? 0)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    const k = this.keys[a] ?? 0;
    this.keys[a] = this.keys[b] ?? 0;
    this.keys[b] = k;
    const v = this.vals[a] ?? 0;
    this.vals[a] = this.vals[b] ?? 0;
    this.vals[b] = v;
  }
}

/** Hueco entre las rocas más interiores del arrecife, medido sobre la recta puerto-salida. */
function reefGapOf(reef: readonly RockSpec[], start: Point2, port: Point2): number {
  const ux = start.x - port.x;
  const uz = start.z - port.z;
  const ul = Math.hypot(ux, uz);
  const nX = -uz / ul;
  const nZ = ux / ul;
  let innerPos = Infinity;
  let innerNeg = Infinity;
  for (const r of reef) {
    const lat = (r.x - port.x) * nX + (r.z - port.z) * nZ;
    if (lat > 0) innerPos = Math.min(innerPos, lat - r.r);
    else innerNeg = Math.min(innerNeg, -lat - r.r);
  }
  return innerPos + innerNeg;
}

/** Mezcla determinista (Fisher-Yates con el stream dado). */
function shuffled<T>(arr: readonly T[], rng: Rng): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/** Punto uniforme en un disco de radio maxR centrado en el origen. */
function uniformInDisc(rng: Rng, maxR: number): Point2 {
  const rr = maxR * Math.sqrt(rng.next());
  const a = rng.range(0, TWO_PI);
  return { x: rr * Math.cos(a), z: rr * Math.sin(a) };
}

/** Punto más cercano de un segmento a un punto. */
function closestOnSegment(p: Point2, a: Point2, b: Point2): Point2 {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
  return { x: a.x + dx * t, z: a.z + dz * t };
}

/** Distancia de un punto a un segmento. */
function distToSegment(p: Point2, a: Point2, b: Point2): number {
  return dist(p, closestOnSegment(p, a, b));
}

/** Distancia en planta entre dos puntos. */
function dist(a: Point2, b: Point2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
