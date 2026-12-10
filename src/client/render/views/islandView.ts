// Vista de las islas (PLAN.md M5.4): malla del heightfield de la sim, palmeras y arbustos instanciados.
// Usa buildIslandField y sampleIslandHeight de src/sim/world/islands.ts: misma altura que la física.
// Todo procedural y determinista (RNG de la sim con sub-semilla por isla). Solo lectura de la sim.

import * as THREE from 'three';
import { hash32, Rng } from '../../../sim/core/rng';
import { buildIslandField, type IslandField, sampleIslandHeight } from '../../../sim/world/islands';
import type { IslandSpec, WorldSpec } from '../../../sim/world/worldGen';

/**
 * Constantes visuales (no son números de juego: no van a tuning.ts). Las reglas de vegetación
 * (pendiente y altura) son las de M5.4; si cambian, cambian aquí y en la nota de NOTES.md.
 */
export const ISLAND_VIEW = {
  sandColor: '#d9c79a',
  grassColor: '#5f8f3e',
  rockColor: '#6d6a63',
  /** Arena por debajo de sandFullM; se funde con hierba hasta sandEndM (m). */
  sandFullM: 0.6,
  sandEndM: 1.8,
  /** La roca sustituye a la hierba entre rockFromDeg y rockFullDeg de pendiente (°). */
  rockFromDeg: 28,
  rockFullDeg: 38,
  /** Variación de brillo por vértice (fracción), determinista por índice. */
  shadeJitter: 0.04,
  /** Palmeras: pendiente < palmSlopeMaxDeg y altura en [palmHeightMinM, palmHeightMaxM] (m). */
  palmSlopeMaxDeg: 20,
  palmHeightMinM: 1.5,
  palmHeightMaxM: 8,
  palmMinSepM: 6,
  palmsPerIsland: { small: 3, medium: 6, large: 10 } as Record<IslandSpec['size'], number>,
  palmTrunkHeightM: 6.5,
  /** Arbustos: pendiente < bushSlopeMaxDeg y altura en [bushHeightMinM, bushHeightMaxM] (m). */
  bushSlopeMaxDeg: 30,
  bushHeightMinM: 0.6,
  bushHeightMaxM: 6,
  bushMinSepM: 4,
  bushesPerIsland: { small: 4, medium: 8, large: 12 } as Record<IslandSpec['size'], number>,
  /** Distancia de cálculo de la pendiente por diferencias finitas (m). */
  slopeEpsM: 1,
  /** Distancia máxima (m) de una isla a la cámara para entrar en la lista de orilla del océano. */
  shoreRangeM: 2600,
  /** Colores de la vegetación. */
  trunkColor: '#7b5a3c',
  frondColor: '#3d7a34',
  bushColor: '#4f7f38',
  /**
   * LOD (M5.5): malla de lodGridN × lodGridN vértices. Debe cumplir (gridN − 1) % (lodGridN − 1) = 0 (65 → 17 da paso de 4 celdas):
   * los vértices de la malla de LOD son vértices de la malla completa (misma posición, normal y color).
   */
  lodGridN: 17,
  /** Distancia desde la orilla de la isla (m) a partir de la cual se usa la malla de LOD y se quita la vegetación. */
  lodNearM: 1200,
  /** Distancia desde la orilla (m) a partir de la cual la isla entera se oculta (la niebla ya la cubre). */
  hideFarM: 2200,
} as const;

/** Círculo de isla (m). */
export interface ShoreCircle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

/** Planta de vegetación: base en el heightfield (coordenadas del mundo de la sim) y orientación. */
export interface Plant {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly tilt: number;
  readonly scale: number;
}

/** Pendiente en grados en (x, z) con diferencias finitas sobre sampleIslandHeight. */
export function slopeDeg(field: IslandField, x: number, z: number): number {
  const e = ISLAND_VIEW.slopeEpsM;
  const gx = (sampleIslandHeight(field, x + e, z) - sampleIslandHeight(field, x - e, z)) / (2 * e);
  const gz = (sampleIslandHeight(field, x, z + e) - sampleIslandHeight(field, x, z - e)) / (2 * e);
  return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
}

/** Reparte candidatos aleatorios dentro del 80 % del radio que cumplan altura y pendiente. */
function scatter(
  field: IslandField,
  rng: Rng,
  count: number,
  limits: { slopeMaxDeg: number; hMin: number; hMax: number; minSep: number },
  avoid: readonly Plant[],
): Plant[] {
  const out: Plant[] = [];
  for (let tries = 0; tries < 400 && out.length < count; tries++) {
    const a = rng.range(0, 2 * Math.PI);
    const rr = field.r * 0.8 * Math.sqrt(rng.next());
    const x = field.x + Math.cos(a) * rr;
    const z = field.z + Math.sin(a) * rr;
    const y = sampleIslandHeight(field, x, z);
    if (y < limits.hMin || y > limits.hMax) continue;
    if (slopeDeg(field, x, z) >= limits.slopeMaxDeg) continue;
    const near = (p: Plant): boolean => Math.hypot(p.x - x, p.z - z) < limits.minSep;
    if (out.some(near) || avoid.some(near)) continue;
    out.push({
      x,
      y,
      z,
      yaw: rng.range(0, 2 * Math.PI),
      tilt: rng.range(-0.12, 0.12),
      scale: rng.range(0.85, 1.2),
    });
  }
  return out;
}

/** Palmeras de una isla: reglas de ISLAND_VIEW (pendiente < 20°, altura 1,5–8 m). Determinista por la semilla de relieve. */
export function placePalms(field: IslandField, spec: IslandSpec): Plant[] {
  const rng = new Rng((spec.noiseSeed ^ hash32('palm')) >>> 0);
  return scatter(
    field,
    rng,
    ISLAND_VIEW.palmsPerIsland[spec.size],
    {
      slopeMaxDeg: ISLAND_VIEW.palmSlopeMaxDeg,
      hMin: ISLAND_VIEW.palmHeightMinM,
      hMax: ISLAND_VIEW.palmHeightMaxM,
      minSep: ISLAND_VIEW.palmMinSepM,
    },
    [],
  );
}

/** Arbustos de una isla: pendiente < 30° y altura 0,6–6 m, separados de las palmeras. */
export function placeBushes(field: IslandField, spec: IslandSpec, palms: readonly Plant[]): Plant[] {
  const rng = new Rng((spec.noiseSeed ^ hash32('bush')) >>> 0);
  return scatter(
    field,
    rng,
    ISLAND_VIEW.bushesPerIsland[spec.size],
    {
      slopeMaxDeg: ISLAND_VIEW.bushSlopeMaxDeg,
      hMin: ISLAND_VIEW.bushHeightMinM,
      hMax: ISLAND_VIEW.bushHeightMaxM,
      minSep: ISLAND_VIEW.bushMinSepM,
    },
    palms,
  );
}

/** Hash entero de tres coordenadas enteras (ruido de valor determinista). Solo render. */
function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 2147483647) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Ruido de valor 3D en [0,1], trilineal con suavizado. Solo render. */
export function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const fz = smooth(z - iz);
  const c = (dx: number, dy: number, dz: number): number => hash3(ix + dx, iy + dy, iz + dz, seed);
  const x00 = lerp(c(0, 0, 0), c(1, 0, 0), fx);
  const x10 = lerp(c(0, 1, 0), c(1, 1, 0), fx);
  const x01 = lerp(c(0, 0, 1), c(1, 0, 1), fx);
  const x11 = lerp(c(0, 1, 1), c(1, 1, 1), fx);
  return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz);
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Desplaza los vértices de una geometría unitaria hacia fuera según ruido de posición (sin grietas: mismo punto, mismo ruido). */
export function deformUnitGeometry(geo: THREE.BufferGeometry, seed: number, amp: number, freq: number): void {
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n = valueNoise3(v.x * freq + 10, v.y * freq + 10, v.z * freq + 10, seed);
    const r = 1 + amp * (2 * n - 1);
    pos.setXYZ(i, v.x * r, v.y * r, v.z * r);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/** Malla del heightfield con los mismos triángulos que la sim (diagonal u+v=1) y color por altura/pendiente. */
export function buildTerrainGeometry(field: IslandField): THREE.BufferGeometry {
  const N = field.gridN;
  const r = field.r;
  const cs = (2 * r) / (N - 1);
  const positions = new Float32Array(N * N * 3);
  for (let ix = 0; ix < N; ix++) {
    for (let iz = 0; iz < N; iz++) {
      const k = ix * N + iz;
      positions[3 * k] = -r + ix * cs;
      positions[3 * k + 1] = field.heights[k] ?? 0;
      positions[3 * k + 2] = -r + iz * cs;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(gridTriangleIndices(N), 1));
  geo.computeVertexNormals();
  geo.setAttribute('color', new THREE.BufferAttribute(terrainColors(field, geo), 3));
  return geo;
}

/** Triángulos de una rejilla N × N (índice = ix * N + iz), con la diagonal de sampleIslandHeight. Normales hacia +Y. */
function gridTriangleIndices(N: number): Uint32Array {
  const indices = new Uint32Array((N - 1) * (N - 1) * 6);
  let o = 0;
  for (let a = 0; a < N - 1; a++) {
    for (let b = 0; b < N - 1; b++) {
      const i00 = a * N + b;
      const i10 = (a + 1) * N + b;
      const i01 = a * N + b + 1;
      const i11 = (a + 1) * N + b + 1;
      // Mismos triángulos que sampleIslandHeight: (00,01,10) si fu+fv<=1 y (11,10,01) si no.
      indices[o++] = i00;
      indices[o++] = i01;
      indices[o++] = i10;
      indices[o++] = i11;
      indices[o++] = i10;
      indices[o++] = i01;
    }
  }
  return indices;
}

/**
 * Malla de LOD (M5.5): submuestreo de la malla completa a lodN × lodN vértices. Cada vértice de LOD copia
 * posición, normal y color del vértice completo que ocupa la misma posición, así que el color y la luz no
 * saltan al cambiar de malla; solo cambia la triangulación. Sin vegetación (la quita IslandsView).
 */
export function buildTerrainLodGeometry(full: THREE.BufferGeometry, gridN: number, lodN: number): THREE.BufferGeometry {
  if ((gridN - 1) % (lodN - 1) !== 0) {
    throw new Error(`LOD: (${gridN} − 1) no es múltiplo de (${lodN} − 1)`);
  }
  const step = (gridN - 1) / (lodN - 1);
  const fullPos = full.getAttribute('position');
  const fullNrm = full.getAttribute('normal');
  const fullCol = full.getAttribute('color');
  const positions = new Float32Array(lodN * lodN * 3);
  const normals = new Float32Array(lodN * lodN * 3);
  const colors = new Float32Array(lodN * lodN * 3);
  for (let a = 0; a < lodN; a++) {
    for (let b = 0; b < lodN; b++) {
      const src = a * step * gridN + b * step;
      const dst = a * lodN + b;
      for (let c = 0; c < 3; c++) {
        positions[3 * dst + c] = fullPos.getComponent(src, c);
        normals[3 * dst + c] = fullNrm.getComponent(src, c);
        colors[3 * dst + c] = fullCol.getComponent(src, c);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(gridTriangleIndices(lodN), 1));
  return geo;
}

/** Distancia (m) desde un punto horizontal a la orilla de una isla (0 dentro del radio). */
export function shoreDistanceM(px: number, pz: number, isl: { x: number; z: number; r: number }): number {
  return Math.max(0, Math.hypot(px - isl.x, pz - isl.z) - isl.r);
}

/** Color por vértice: arena bajo la playa, hierba, roca en pendiente. Fundidos suaves (sin costuras). */
function terrainColors(field: IslandField, geo: THREE.BufferGeometry): Float32Array {
  const N = field.gridN;
  const normal = geo.getAttribute('normal');
  const sand = new THREE.Color(ISLAND_VIEW.sandColor);
  const grass = new THREE.Color(ISLAND_VIEW.grassColor);
  const rock = new THREE.Color(ISLAND_VIEW.rockColor);
  const out = new Float32Array(N * N * 3);
  const c = new THREE.Color();
  for (let k = 0; k < N * N; k++) {
    const h = field.heights[k] ?? 0;
    const slope = (Math.acos(THREE.MathUtils.clamp(normal.getY(k), -1, 1)) * 180) / Math.PI;
    const sandW = 1 - smoothstepf(ISLAND_VIEW.sandFullM, ISLAND_VIEW.sandEndM, h);
    const rockW = smoothstepf(ISLAND_VIEW.rockFromDeg, ISLAND_VIEW.rockFullDeg, slope);
    c.copy(grass).lerp(sand, sandW).lerp(rock, rockW);
    const ix = Math.floor(k / N);
    const iz = k % N;
    const jitter = 1 + ISLAND_VIEW.shadeJitter * (2 * hash3(ix, iz, 7, field.gridN) - 1);
    out[3 * k] = c.r * jitter;
    out[3 * k + 1] = c.g * jitter;
    out[3 * k + 2] = c.b * jitter;
  }
  return out;
}

function smoothstepf(a: number, b: number, x: number): number {
  return smooth(THREE.MathUtils.clamp((x - a) / (b - a), 0, 1));
}

/** Tronco de palmera: tubo curvo unitario (altura ISLAND_VIEW.palmTrunkHeightM). El tope se devuelve aparte. */
export function palmTrunkGeometry(): { geometry: THREE.BufferGeometry; top: THREE.Vector3 } {
  const H = ISLAND_VIEW.palmTrunkHeightM;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.25, H * 0.35, 0.05),
    new THREE.Vector3(0.5, H * 0.7, 0.1),
    new THREE.Vector3(0.6, H, 0.12),
  ]);
  return { geometry: new THREE.TubeGeometry(curve, 12, 0.17, 6, false), top: curve.getPoint(1) };
}

/** Copa de palmera: siete hojas planas que se curvan hacia abajo, en una sola geometría. */
export function palmFrondGeometry(): THREE.BufferGeometry {
  const LEAVES = 7;
  const SEG = 6;
  const LEAF_LEN = 3.2;
  const LEAF_W = 0.7;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let k = 0; k < LEAVES; k++) {
    const phi = (k / LEAVES) * 2 * Math.PI + (k % 2) * 0.2;
    const dx = Math.cos(phi);
    const dz = Math.sin(phi);
    const px = -dz;
    const pz = dx;
    const base = positions.length / 3;
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG;
      const along = LEAF_LEN * t;
      const cx = dx * along;
      const cy = 0.6 * t - 1.4 * t * t;
      const cz = dz * along;
      const w = (LEAF_W * (1 - t) * Math.min(1, t * 4)) / 2;
      positions.push(cx + px * w, cy, cz + pz * w, cx - px * w, cy, cz - pz * w);
    }
    for (let s = 0; s < SEG; s++) {
      const l0 = base + 2 * s;
      const r0 = l0 + 1;
      const l1 = l0 + 2;
      const r1 = l0 + 3;
      indices.push(l0, r0, l1, r0, r1, l1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Arbusto: icosaedro unitario deformado por ruido, aplastado. */
export function bushGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  deformUnitGeometry(geo, 31, 0.22, 1.7);
  geo.scale(1, 0.7, 1);
  geo.computeVertexNormals();
  return geo;
}

/** Matriz de una planta: base en el suelo, yaw, inclinación y escala. */
export function plantMatrix(p: Plant, out: THREE.Matrix4, offset = new THREE.Vector3()): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.tilt, p.yaw, 0, 'YXZ'));
  return out.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.scale, p.scale, p.scale)).multiply(
    new THREE.Matrix4().makeTranslation(offset.x, offset.y, offset.z),
  );
}

/** Entrada de una isla: sus dos mallas de terreno, su vegetación y su grupo. */
interface IslandEntry {
  readonly spec: IslandSpec;
  readonly group: THREE.Group;
  readonly mesh: THREE.Mesh;
  readonly fullGeo: THREE.BufferGeometry;
  readonly lodGeo: THREE.BufferGeometry;
  readonly vegetation: THREE.Object3D[];
  /** Malla de LOD aplicada ahora (null hasta la primera actualización). */
  lodActive: boolean | null;
}

/**
 * Islas del mundo: terreno, palmeras y arbustos, en coordenadas de la sim (sin desplazamiento de vista).
 * LOD (M5.5): a > lodNearM de la orilla, malla de LOD y sin vegetación; a > hideFarM, la isla entera oculta.
 * Solo cambia la vista: los colisores de la sim no se tocan.
 */
export class IslandsView {
  readonly group = new THREE.Group();
  /** Heightfields de la sim, uno por isla (misma función que la física). */
  readonly fields: IslandField[];
  /** Número de palmeras y arbustos colocados (para pruebas y capturas). */
  readonly counts: { palms: number; bushes: number };
  private readonly entries: IslandEntry[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly islands: readonly IslandSpec[];

  constructor(spec: WorldSpec) {
    this.islands = spec.islands;
    this.fields = spec.islands.map((s) => buildIslandField(s));

    // Materiales y geometrías de vegetación compartidos por todas las islas.
    const terrainMat = this.track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
    const trunkMat = this.track(new THREE.MeshStandardMaterial({ color: ISLAND_VIEW.trunkColor, roughness: 0.9 }));
    const frondMat = this.track(
      new THREE.MeshStandardMaterial({ color: ISLAND_VIEW.frondColor, roughness: 0.8, side: THREE.DoubleSide }),
    );
    const bushMat = this.track(
      new THREE.MeshStandardMaterial({ color: ISLAND_VIEW.bushColor, roughness: 0.9, flatShading: true }),
    );
    const trunk = palmTrunkGeometry();
    const frond = palmFrondGeometry();
    const bush = bushGeometry();
    this.geometries.push(trunk.geometry, frond, bush);

    let palmTotal = 0;
    let bushTotal = 0;
    spec.islands.forEach((isl, i) => {
      const field = this.fields[i]!;
      const fullGeo = buildTerrainGeometry(field);
      const lodGeo = buildTerrainLodGeometry(fullGeo, field.gridN, ISLAND_VIEW.lodGridN);
      this.geometries.push(fullGeo, lodGeo);
      const mesh = new THREE.Mesh(fullGeo, terrainMat);
      mesh.position.set(isl.x, 0, isl.z);
      mesh.receiveShadow = true;

      const palms = placePalms(field, isl);
      const bushes = placeBushes(field, isl, palms);
      palmTotal += palms.length;
      bushTotal += bushes.length;

      const island = new THREE.Group();
      island.add(mesh);
      const vegetation: THREE.Object3D[] = [];
      if (palms.length > 0) {
        const m = new THREE.Matrix4();
        const trunkMesh = new THREE.InstancedMesh(trunk.geometry, trunkMat, palms.length);
        const frondMesh = new THREE.InstancedMesh(frond, frondMat, palms.length);
        palms.forEach((p, k) => {
          trunkMesh.setMatrixAt(k, plantMatrix(p, m));
          frondMesh.setMatrixAt(k, plantMatrix(p, m, trunk.top));
        });
        trunkMesh.instanceMatrix.needsUpdate = true;
        frondMesh.instanceMatrix.needsUpdate = true;
        vegetation.push(trunkMesh, frondMesh);
      }
      if (bushes.length > 0) {
        const m = new THREE.Matrix4();
        const bushMesh = new THREE.InstancedMesh(bush, bushMat, bushes.length);
        bushes.forEach((p, k) => {
          // Medio arbusto enterrado: la base queda dentro del terreno.
          bushMesh.setMatrixAt(k, plantMatrix({ ...p, y: p.y - 0.2 * p.scale }, m));
        });
        bushMesh.instanceMatrix.needsUpdate = true;
        vegetation.push(bushMesh);
      }
      island.add(...vegetation);
      this.group.add(island);
      this.entries.push({ spec: isl, group: island, mesh, fullGeo, lodGeo, vegetation, lodActive: null });
    });
    this.counts = { palms: palmTotal, bushes: bushTotal };
  }

  /** Registra un material para liberarlo después. */
  private track<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  /**
   * Aplica el LOD según la distancia de `viewer` (coordenadas de la sim) a la orilla de cada isla.
   * Llamar por frame; no toca colisiones ni la sim.
   */
  update(viewer: { x: number; z: number }): void {
    for (const e of this.entries) {
      const d = shoreDistanceM(viewer.x, viewer.z, e.spec);
      e.group.visible = d <= ISLAND_VIEW.hideFarM;
      const lod = d > ISLAND_VIEW.lodNearM;
      if (lod === e.lodActive) continue;
      e.lodActive = lod;
      e.mesh.geometry = lod ? e.lodGeo : e.fullGeo;
      for (const v of e.vegetation) v.visible = !lod;
    }
  }

  /**
   * Círculos de las islas más cercanas a la cámara, para la espuma de orilla del océano (coordenadas de sim = vista).
   * El heightfield cruza el nivel del mar en el radio de la isla (la playa baja linealmente hasta 0 m en r).
   */
  shoreCircles(camera: THREE.Vector3, max: number): ShoreCircle[] {
    const list = this.islands.map((isl) => ({ x: isl.x, z: isl.z, r: isl.r, d: Math.hypot(isl.x - camera.x, isl.z - camera.z) }));
    list.sort((a, b) => a.d - b.d);
    return list
      .filter((c) => c.d < ISLAND_VIEW.shoreRangeM)
      .slice(0, max)
      .map(({ x, z, r }) => ({ x, z, r }));
  }

  /** Libera geometrías y materiales. */
  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
