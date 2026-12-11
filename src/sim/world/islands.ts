// Relieve de cada isla (PLAN.md §2.1 y M5.2): heightfield de 65×65 por isla, muestreo puro
// compartido por sim y cliente, y colisor Rapier construido desde el MISMO array.
// La interpolación replica la triangulación de Rapier (diagonal u+v=1 en cada celda).

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TUNING } from '../../shared/tuning';
import { Rng } from '../core/rng';
import type { IslandSpec } from './worldGen';

const I = TUNING.islands;
const LATTICE_BASE = 4;
const FBM_NORM = 1.875;

/** Isla con su relieve muestreable. `heights` es columna-mayor: índice = ix * gridN + iz. */
export interface IslandField {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly gridN: number;
  readonly heights: Float32Array;
}

/** Construye el heightfield de una isla desde su especificación (pura, determinista). */
export function buildIslandField(spec: Pick<IslandSpec, 'x' | 'z' | 'r' | 'size' | 'noiseSeed'>): IslandField {
  const N = I.gridN;
  const noise = makeFbm(spec.noiseSeed);
  const peak = TUNING.islands.peakM[spec.size];
  const cs = (2 * spec.r) / (N - 1);
  const heights = new Float32Array(N * N);
  for (let ix = 0; ix < N; ix++) {
    for (let iz = 0; iz < N; iz++) {
      const dx = -spec.r + ix * cs;
      const dz = -spec.r + iz * cs;
      const d = Math.hypot(dx, dz);
      const n = noise((dx + spec.r) / (2 * spec.r), (dz + spec.r) / (2 * spec.r));
      heights[ix * N + iz] = reliefAt(d, n, spec.r, peak);
    }
  }
  return { x: spec.x, z: spec.z, r: spec.r, gridN: N, heights };
}

/**
 * Altura del relieve en (x, z) del mundo. Dentro del cuadrado de la isla interpola el
 * heightfield con la misma triangulación que Rapier; fuera usa la forma analítica del fondo.
 */
export function sampleIslandHeight(island: IslandField, x: number, z: number): number {
  const N = island.gridN;
  const cs = (2 * island.r) / (N - 1);
  const u = (x - island.x + island.r) / cs;
  const v = (z - island.z + island.r) / cs;
  if (u < 0 || v < 0 || u > N - 1 || v > N - 1) {
    const d = Math.hypot(x - island.x, z - island.z);
    return shelfAt(d, island.r);
  }
  const a = Math.min(N - 2, Math.floor(u));
  const b = Math.min(N - 2, Math.floor(v));
  const fu = u - a;
  const fv = v - b;
  const h00 = height(island, a, b);
  const h10 = height(island, a + 1, b);
  const h01 = height(island, a, b + 1);
  const h11 = height(island, a + 1, b + 1);
  if (fu + fv <= 1) return h00 + (h10 - h00) * fu + (h01 - h00) * fv;
  return h11 + (h01 - h11) * (1 - fu) + (h10 - h11) * (1 - fv);
}

/**
 * Pendiente del relieve en (x, z) (°), con diferencias centrales de paso `TUNING.loot.slopeEpsM`. Es la misma
 * fórmula que `slopeDeg` de la vista (islandView.ts), para que la colocación y la auditoría midan igual (M7.2).
 */
export function slopeDegAt(island: IslandField, x: number, z: number): number {
  const e = TUNING.loot.slopeEpsM;
  const gx = (sampleIslandHeight(island, x + e, z) - sampleIslandHeight(island, x - e, z)) / (2 * e);
  const gz = (sampleIslandHeight(island, x, z + e) - sampleIslandHeight(island, x, z - e)) / (2 * e);
  return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
}

/** Crea el colisor de heightfield de la isla en el mundo Rapier (cuerpo fijo). No lo integra en Simulation. */
export function createIslandCollider(world: RAPIER.World, island: IslandField): RAPIER.Collider {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(island.x, 0, island.z));
  const size = 2 * island.r;
  const desc = RAPIER.ColliderDesc.heightfield(island.gridN - 1, island.gridN - 1, island.heights, {
    x: size,
    y: 1,
    z: size,
  });
  return world.createCollider(desc, body);
}

/** Altura de un vértice del heightfield (índices de rejilla). */
function height(island: IslandField, ix: number, iz: number): number {
  return island.heights[ix * island.gridN + iz] ?? 0;
}

/** Relieve en un punto a distancia d del centro, con ruido n en [0,1]. */
function reliefAt(d: number, n: number, r: number, peak: number): number {
  if (d >= r) return shelfAt(d, r);
  const ring = I.beachRingM;
  if (d > r - ring) return (I.beachMaxM * (r - d)) / ring;
  const u = d / (r - ring);
  const falloff = 1 - smoothstep(0, 1, u);
  const modulation = I.noiseMinFrac + (1 - I.noiseMinFrac) * n;
  return I.beachMaxM + (peak - I.beachMaxM) * falloff * modulation;
}

/** Fondo fuera del radio: 0 en el borde y bottomM a shelfM de distancia. */
function shelfAt(d: number, r: number): number {
  if (d <= r) return 0;
  return I.bottomM * smoothstep(0, I.shelfM, d - r);
}

/** Suavizado cúbico de t en [0,1] entre a y b. */
function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** fBm de valor, normalizado a [0,1]. Coordenadas (p, q) en [0,1] sobre la isla. */
function makeFbm(seed: number): (p: number, q: number) => number {
  const rng = new Rng(seed);
  const octaves: { cells: number; table: Float64Array }[] = [];
  for (let o = 0; o < I.fbmOctaves; o++) {
    const cells = LATTICE_BASE << o;
    const table = new Float64Array((cells + 1) * (cells + 1));
    for (let k = 0; k < table.length; k++) table[k] = rng.next();
    octaves.push({ cells, table });
  }
  return (p, q) => {
    let sum = 0;
    let amp = 1;
    for (const oct of octaves) {
      sum += amp * valueNoise(oct.table, oct.cells, p, q);
      amp *= 0.5;
    }
    return Math.min(1, Math.max(0, sum / FBM_NORM));
  };
}

/** Ruido de valor con interpolación suave sobre una rejilla de cells × cells. */
function valueNoise(table: Float64Array, cells: number, p: number, q: number): number {
  const X = Math.min(cells - 1e-9, Math.max(0, p * cells));
  const Y = Math.min(cells - 1e-9, Math.max(0, q * cells));
  const i = Math.floor(X);
  const j = Math.floor(Y);
  const fx = X - i;
  const fy = Y - j;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const stride = cells + 1;
  const v00 = table[j * stride + i] ?? 0;
  const v10 = table[j * stride + i + 1] ?? 0;
  const v01 = table[(j + 1) * stride + i] ?? 0;
  const v11 = table[(j + 1) * stride + i + 1] ?? 0;
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}
