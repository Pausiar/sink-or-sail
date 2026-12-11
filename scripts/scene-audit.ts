/**
 * Auditoría de escena (PLAN.md M5.6). Sin navegador: comprueba con datos la geometría de cada semilla.
 *
 *   npx tsx scripts/scene-audit.ts [--seeds N] [--plant-defect palm-float|spawn-water|rock-near-start|view-palm|view-rock|view-dock|loot-float]
 *
 * Botín de isla (M7.2, comprobación `botin`): cada objeto y cofre con la base en el suelo del colisor (±0,1 m), sobre
 * tierra, con pendiente bajo loot.slopeMaxDeg y cofres a ≥ loot.chestMinSepM. `loot-float` sube el primer objeto 0,5 m.
 *
 * Para cada semilla 1..N: palmeras flotando, vegetación en el agua, rocas a menos de 250 m de la salida,
 * spawns y desembarcos sobre tierra y con pendiente < 30°, puerto alcanzable, colisor de Rapier frente a la
 * altura usada para colocar la vegetación, y vista (instancias, rocas, muelle y escollera) frente a los
 * colisores. Imprime una tabla por semilla y sale con código 1 si hay algún defecto.
 *
 * `--plant-defect` añade un defecto conocido para probar que la comprobación lo ve:
 * palm-float (palmera a +2 m en los datos), spawn-water (spawn en el mar), rock-near-start (roca a 150 m de la
 * salida), view-palm (instancia de palmera de la vista movida 2 m), view-rock (instancia de roca movida 1 m) o
 * view-dock (tablero del muelle de la vista movido 0,5 m). Los de datos no tocan la vista ni el colisor; los de
 * vista se aplican a la vista ya construida. Un defecto de colisor se prueba en tests/unit/sceneAudit.test.ts.
 */
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import * as RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { hash32, Rng, RngStreams } from '../src/sim/core/rng';
import { initRapier, PhysicsWorld } from '../src/sim/physics/physicsWorld';
import { createIslandLoot } from '../src/sim/items/pickups';
import { itemDef } from '../src/sim/items/itemDefs';
import { buildIslandField, sampleIslandHeight, type IslandField } from '../src/sim/world/islands';
import {
  generateWorld,
  measureWorld,
  type IslandSpec,
  type Point2,
  type RockSpec,
  type SpawnSpec,
  type WorldSpec,
} from '../src/sim/world/worldGen';
import { WorldColliders } from '../src/sim/world/worldPhysics';
import { TUNING } from '../src/shared/tuning';
import {
  IslandsView,
  palmTrunkGeometry,
  placeBushes,
  placePalms,
  plantMatrix,
  slopeDeg,
  type Plant,
} from '../src/client/render/views/islandView';
import { allRocks, RocksView } from '../src/client/render/views/rockView';
import { PortView } from '../src/client/render/views/portView';

/** Umbrales de M5.6 (PLAN.md). Son los de la auditoría, no números de juego. */
export const AUDIT = {
  /** Base de un árbol dentro de ±plantFloatM de la altura del heightfield (m). */
  plantFloatM: 0.3,
  /** Un punto de tierra tiene altura > landMinM (m). */
  landMinM: 0.3,
  /** Pendiente máxima de spawns y desembarco (°). */
  standSlopeMaxDeg: 30,
  /** Distancia mínima de cualquier roca al borde de la salida (m). */
  rockFromStartM: 250,
  /** Tolerancia de colisor frente a vista: altura del heightfield y de la vegetación (m). */
  colliderToleranceM: 0.05,
  /** Roca: el radio visual no supera r en más de esta fracción (el colisor es una esfera de radio r). */
  rockRadiusTolRel: 1e-3,
  /** Roca: la cima visual queda al menos a esta fracción de r sobre el nivel del mar. */
  rockTopMinOverR: 0.9,
  /** Puntos de muestreo aleatorios por isla para el rayo de Rapier. */
  rayPointsPerIsland: 200,
  /** Altura desde la que se lanzan los rayos verticales (m); más alta que cualquier isla. */
  rayOriginYM: 50,
  rayMaxToiM: 100,
  /** Botín (M7.2): la base de cada objeto y de cada cofre coincide con el suelo ±lootBaseTolM (m). */
  lootBaseTolM: 0.1,
} as const;

/** Comprobaciones auditadas, en el orden de la tabla. */
export const CHECK_IDS = [
  'flota',
  'agua',
  'rocaSalida',
  'spawn',
  'desembarco',
  'puerto',
  'colision',
  'vistaVeg',
  'vistaRoca',
  'vistaPuerto',
  'botin',
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

/** Defectos que se pueden plantar para probar la auditoría. */
export const PLANTABLE = [
  'palm-float',
  'spawn-water',
  'rock-near-start',
  'view-palm',
  'view-rock',
  'view-dock',
  'loot-float',
] as const;
export type PlantedDefect = (typeof PLANTABLE)[number];

/** Hallazgo de una comprobación. `message` nombra la isla o el objeto afectado. */
export interface Finding {
  readonly check: CheckId;
  readonly message: string;
}

/** Defecto de una semilla concreta. */
export interface Defect extends Finding {
  readonly seed: number;
}

/** Resultado de auditar una semilla. */
export interface SeedReport {
  readonly seed: number;
  readonly islands: number;
  readonly palms: number;
  readonly bushes: number;
  readonly rocks: number;
  /** Número de defectos por comprobación. */
  readonly counts: Record<CheckId, number>;
  readonly defects: Defect[];
  /** Mayor diferencia entre el colisor de Rapier y la altura de la vegetación (m). */
  readonly maxColliderErrM: number;
  /** Medidas para el informe (no son umbrales). */
  readonly metrics: SeedMetrics;
  readonly ms: number;
}

/** Medidas de una semilla: márgenes frente a los umbrales y forma visual de las rocas. */
export interface SeedMetrics {
  /** Mínimo borde-a-salida de las rocas (m); umbral rockFromStartM. */
  readonly minRockEdgeToStartM: number;
  /** Mínima altura de spawns y desembarcos (m); umbral landMinM. */
  readonly minStandHeightM: number;
  /** Máxima pendiente de spawns y desembarcos (°); umbral standSlopeMaxDeg. */
  readonly maxStandSlopeDeg: number;
  /** Margen de la ruta al puerto (m); umbral TUNING.world.route.marginM. */
  readonly routeClearanceM: number;
  /** Forma visual de las rocas en unidades de r (el colisor es 1 y 1): cima mínima sobre el mar y radio máximo. */
  readonly rockVisualTopMinOverR: number;
  readonly rockVisualRadiusMaxOverR: number;
  /** Botín de isla (M7.2): objetos, cofres y márgenes. */
  readonly loot: LootMeasure;
}

/** Punto a comprobar: posición y etiqueta para el mensaje. */
interface Probe extends Point2 {
  readonly label: string;
}

// ---------------------------------------------------------------------------------------------
// Comprobaciones de datos (puras: reciben datos ya generados).
// ---------------------------------------------------------------------------------------------

/** Árboles (palmeras) cuya base no está dentro de ±plantFloatM del heightfield. */
export function checkPalmsFloat(isl: IslandSpec, field: IslandField, palms: readonly Plant[]): Finding[] {
  const out: Finding[] = [];
  palms.forEach((p, i) => {
    const ground = sampleIslandHeight(field, p.x, p.z);
    if (Math.abs(p.y - ground) > AUDIT.plantFloatM) {
      out.push({
        check: 'flota',
        message: `isla ${isl.id} (${isl.size}): palmera ${i} en (${fmt(p.x)}, ${fmt(p.z)}) flota: base ${fmt(p.y)} m, suelo ${fmt(ground)} m`,
      });
    }
  });
  return out;
}

/** Vegetación (palmeras y arbustos) con la altura base ≤ 0 m, es decir, en el agua. */
export function checkPlantsInWater(isl: IslandSpec, plants: readonly Plant[], kind: 'palmera' | 'arbusto'): Finding[] {
  const out: Finding[] = [];
  plants.forEach((p, i) => {
    if (p.y <= 0) {
      out.push({
        check: 'agua',
        message: `isla ${isl.id} (${isl.size}): ${kind} ${i} en (${fmt(p.x)}, ${fmt(p.z)}) en el agua: base ${fmt(p.y)} m`,
      });
    }
  });
  return out;
}

/** Rocas cuyo borde queda a menos de rockFromStartM de la salida. */
export function checkRocksFromStart(start: Point2, rocks: readonly RockSpec[]): Finding[] {
  const out: Finding[] = [];
  rocks.forEach((r, i) => {
    const edge = Math.hypot(r.x - start.x, r.z - start.z) - r.r;
    if (edge < AUDIT.rockFromStartM) {
      out.push({
        check: 'rocaSalida',
        message: `roca ${i} en (${fmt(r.x)}, ${fmt(r.z)}) r ${fmt(r.r)} m: borde a ${fmt(edge)} m de la salida (mínimo ${AUDIT.rockFromStartM} m)`,
      });
    }
  });
  return out;
}

/** Puntos de pie (spawn o desembarco) sobre tierra (> landMinM) y con pendiente < standSlopeMaxDeg. */
export function checkStandPoints(
  check: 'spawn' | 'desembarco',
  isl: IslandSpec,
  field: IslandField,
  points: readonly Probe[],
): Finding[] {
  const out: Finding[] = [];
  for (const p of points) {
    const h = sampleIslandHeight(field, p.x, p.z);
    if (h <= AUDIT.landMinM) {
      out.push({
        check,
        message: `isla ${isl.id} (${isl.size}): ${p.label} en (${fmt(p.x)}, ${fmt(p.z)}) no está sobre tierra: altura ${fmt(h)} m`,
      });
      continue;
    }
    const slope = slopeDeg(field, p.x, p.z);
    if (slope >= AUDIT.standSlopeMaxDeg) {
      out.push({
        check,
        message: `isla ${isl.id} (${isl.size}): ${p.label} en (${fmt(p.x)}, ${fmt(p.z)}) con pendiente ${fmt(slope)}° (máximo ${AUDIT.standSlopeMaxDeg}°)`,
      });
    }
  }
  return out;
}

/** Punto de botín a auditar: posición horizontal y base del objeto (centro menos medio alto) o del cofre (m). */
export interface LootProbe {
  readonly x: number;
  readonly z: number;
  readonly baseY: number;
  readonly label: string;
  readonly chest: boolean;
}

/** Medidas de botín de una semilla para el informe. */
export interface LootMeasure {
  readonly objects: number;
  readonly chests: number;
  readonly minGroundM: number;
  readonly maxSlopeDeg: number;
  readonly minChestSepM: number;
  readonly maxBaseErrM: number;
}

/**
 * Botín de isla (PLAN.md M7.2). Cada punto se mide con un rayo vertical contra el colisor de su isla: la base debe
 * estar en el suelo (±lootBaseTolM), el suelo sobre tierra (> landMinM), la pendiente bajo loot.slopeMaxDeg (medida
 * con la vista) y dos cofres separados al menos loot.chestMinSepM.
 */
export function checkLoot(
  world: RAPIER.World,
  islands: readonly { spec: IslandSpec; field: IslandField }[],
  points: readonly LootProbe[],
): { findings: Finding[]; measure: LootMeasure } {
  const findings: Finding[] = [];
  let minGround = Number.POSITIVE_INFINITY;
  let maxSlope = 0;
  let maxErr = 0;
  for (const p of points) {
    const host = islands.find(({ field }) => Math.hypot(p.x - field.x, p.z - field.z) <= field.r);
    if (!host) {
      findings.push({ check: 'botin', message: `${p.label} en (${fmt(p.x)}, ${fmt(p.z)}) fuera de cualquier isla` });
      continue;
    }
    const field = host.field;
    // Como en checkIslandCollider: solo cuenta el colisor de esta isla (tolerancia de 1 mm por float32).
    const onIsland = (c: RAPIER.Collider): boolean => {
      const t = c.translation();
      return Math.abs(t.x - field.x) < 1e-3 && Math.abs(t.z - field.z) < 1e-3 && Math.abs(t.y) < 1e-3;
    };
    const ray = new RAPIER.Ray({ x: p.x, y: AUDIT.rayOriginYM, z: p.z }, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, AUDIT.rayMaxToiM, true, undefined, undefined, undefined, undefined, onIsland);
    if (!hit) {
      findings.push({ check: 'botin', message: `${p.label} en (${fmt(p.x)}, ${fmt(p.z)}) sin suelo bajo él` });
      continue;
    }
    const ground = AUDIT.rayOriginYM - hit.timeOfImpact;
    minGround = Math.min(minGround, ground);
    const err = Math.abs(p.baseY - ground);
    maxErr = Math.max(maxErr, err);
    if (err > AUDIT.lootBaseTolM) {
      const verbo = p.baseY > ground ? 'flota' : 'está enterrado';
      findings.push({
        check: 'botin',
        message: `${p.label} en (${fmt(p.x)}, ${fmt(p.z)}) ${verbo}: base ${fmt(p.baseY)} m, suelo ${fmt(ground)} m (tolerancia ${AUDIT.lootBaseTolM} m)`,
      });
    }
    if (ground <= AUDIT.landMinM) {
      findings.push({ check: 'botin', message: `${p.label} en (${fmt(p.x)}, ${fmt(p.z)}) no está sobre tierra: suelo ${fmt(ground)} m` });
    }
    const slope = slopeDeg(field, p.x, p.z);
    maxSlope = Math.max(maxSlope, slope);
    if (slope >= TUNING.loot.slopeMaxDeg) {
      findings.push({
        check: 'botin',
        message: `${p.label} en (${fmt(p.x)}, ${fmt(p.z)}) con pendiente ${fmt(slope)}° (máximo ${TUNING.loot.slopeMaxDeg}°)`,
      });
    }
  }
  const chests = points.filter((p) => p.chest);
  let minSep = Number.POSITIVE_INFINITY;
  for (let i = 0; i < chests.length; i++) {
    for (let j = i + 1; j < chests.length; j++) {
      const a = chests[i]!;
      const b = chests[j]!;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      minSep = Math.min(minSep, d);
      if (d < TUNING.loot.chestMinSepM) {
        findings.push({
          check: 'botin',
          message: `${a.label} y ${b.label} a ${fmt(d)} m (mínimo ${TUNING.loot.chestMinSepM} m)`,
        });
      }
    }
  }
  return {
    findings,
    measure: {
      objects: points.length - chests.length,
      chests: chests.length,
      minGroundM: minGround,
      maxSlopeDeg: maxSlope,
      minChestSepM: minSep,
      maxBaseErrM: maxErr,
    },
  };
}

/** Puerto alcanzable: la ruta del WorldSpec (A* de worldGen) existe y deja el margen de ruta. */
export function checkPortRoute(spec: WorldSpec): Finding[] {
  const m = measureWorld(spec);
  if (!m.routeFound) return [{ check: 'puerto', message: `puerto (${fmt(spec.port.x)}, ${fmt(spec.port.z)}) sin ruta libre desde la salida` }];
  if (m.routeClearanceM < TUNING.world.route.marginM) {
    return [
      {
        check: 'puerto',
        message: `ruta al puerto a ${fmt(m.routeClearanceM)} m de un obstáculo (mínimo ${TUNING.world.route.marginM} m)`,
      },
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Comprobaciones contra la física y las vistas (necesitan Rapier y los objetos de vista).
// ---------------------------------------------------------------------------------------------

/**
 * Altura del colisor de Rapier (rayo vertical desde arriba, solo colisores del propio heightfield de la isla)
 * frente a sampleIslandHeight, que es la altura con la que se colocó la vegetación.
 */
export function checkIslandCollider(
  world: RAPIER.World,
  isl: IslandSpec,
  field: IslandField,
  points: readonly Probe[],
): { findings: Finding[]; maxErrM: number } {
  let maxErr = 0;
  let bad = 0;
  let worst: { p: Probe; hit: number; want: number } | null = null;
  // Rapier guarda las posiciones de los colisores en float32: tolerancia de 1 mm para reconocer el de la isla.
  const onIsland = (c: RAPIER.Collider): boolean => {
    const t = c.translation();
    return Math.abs(t.x - field.x) < 1e-3 && Math.abs(t.z - field.z) < 1e-3 && Math.abs(t.y) < 1e-3;
  };
  for (const p of points) {
    const ray = new RAPIER.Ray({ x: p.x, y: AUDIT.rayOriginYM, z: p.z }, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, AUDIT.rayMaxToiM, true, undefined, undefined, undefined, undefined, onIsland);
    const want = sampleIslandHeight(field, p.x, p.z);
    const got = hit ? AUDIT.rayOriginYM - hit.timeOfImpact : Number.NaN;
    const err = Number.isNaN(got) ? Number.POSITIVE_INFINITY : Math.abs(got - want);
    if (err > maxErr) maxErr = err;
    if (err > AUDIT.colliderToleranceM) {
      bad++;
      if (!worst || err > Math.abs(worst.hit - worst.want)) worst = { p, hit: got, want };
    }
  }
  const findings: Finding[] = [];
  if (bad > 0 && worst) {
    findings.push({
      check: 'colision',
      message:
        `isla ${isl.id} (${isl.size}): colisor y vegetación difieren en ${bad} de ${points.length} puntos; ` +
        `peor en ${worst.p.label} (${fmt(worst.p.x)}, ${fmt(worst.p.z)}): colisor ${fmt(worst.hit)} m, vista ${fmt(worst.want)} m`,
    });
  }
  return { findings, maxErrM: maxErr };
}

/**
 * Vegetación dibujada frente a la colocación. Independiente de cómo agrupa IslandsView sus mallas: se recorren
 * todas las instancias de la vista y cada una debe corresponder a una matriz esperada, y viceversa.
 * La matriz esperada es la que compone IslandsView con plantMatrix: tronco en la base, copa en la punta
 * del tronco y arbusto enterrado 0,2 × escala. Comparación elemento a elemento (float32: 1e-3).
 */
export function checkIslandsView(view: IslandsView, palms: readonly Plant[], bushes: readonly Plant[]): Finding[] {
  const trunkGeo = palmTrunkGeometry();
  const top = trunkGeo.top;
  trunkGeo.geometry.dispose();
  const expected: { m: THREE.Matrix4; label: string }[] = [];
  for (const p of palms) {
    expected.push({ m: plantMatrix(p, new THREE.Matrix4()), label: 'palmera (tronco)' });
    expected.push({ m: plantMatrix(p, new THREE.Matrix4(), top), label: 'palmera (copa)' });
  }
  for (const b of bushes) {
    expected.push({ m: plantMatrix({ ...b, y: b.y - 0.2 * b.scale }, new THREE.Matrix4()), label: 'arbusto' });
  }
  const used = expected.map(() => false);
  const instances: THREE.InstancedMesh[] = [];
  view.group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) instances.push(o);
  });
  const got = new THREE.Matrix4();
  const sameMatrix = (a: THREE.Matrix4, b: THREE.Matrix4): boolean => a.elements.every((v, k) => Math.abs(v - (b.elements[k] ?? 0)) <= 1e-3);
  let extra = 0;
  let firstExtra = '';
  for (const mesh of instances) {
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, got);
      const k = expected.findIndex((e, j) => !used[j] && sameMatrix(got, e.m));
      if (k >= 0) used[k] = true;
      else {
        if (extra === 0) firstExtra = `(${fmtV(got)})`;
        extra++;
      }
    }
  }
  const out: Finding[] = [];
  if (extra > 0) {
    out.push({ check: 'vistaVeg', message: `${extra} instancias de vegetación dibujadas no coinciden con la colocación; la primera en ${firstExtra}` });
  }
  const missing = expected.map((e, k) => (used[k] ? null : e)).filter((e): e is (typeof expected)[number] => e !== null);
  if (missing.length > 0) {
    const first = missing[0]!;
    out.push({
      check: 'vistaVeg',
      message: `${missing.length} plantas colocadas no se dibujan; la primera es ${first.label} en (${fmtV(first.m)})`,
    });
  }
  return out;
}

/**
 * Rocas: el colisor es una esfera de radio r centrada en rockCenterYM (la mitad emergida), y la vista debe
 * dibujar cada roca con el mismo centro y radio, con la silueta dentro de la esfera (radio ≤ r) y la cima a ≥ 0,9 r
 * sobre el mar. Devuelve también la cima mínima y el radio máximo en unidades de r, para el informe.
 */
export function checkRocks(
  world: RAPIER.World,
  rocks: readonly RockSpec[],
  view: RocksView,
): { findings: Finding[]; visualTopMinOverR: number; visualRadiusMaxOverR: number } {
  const out: Finding[] = [];
  const centerY = TUNING.worldPhysics.rockCenterYM;
  // Cada instancia con los extremos de su geometría unitaria (en unidades de r; la escala de la instancia es r).
  const visuals: { x: number; y: number; z: number; r: number; radiusOverR: number; topOverR: number }[] = [];
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (const child of view.group.children) {
    if (!(child instanceof THREE.InstancedMesh)) continue;
    const p = (child.geometry as THREE.BufferGeometry).getAttribute('position');
    let radiusOverR = 0;
    let topOverR = Number.NEGATIVE_INFINITY;
    for (let v = 0; v < p.count; v++) {
      radiusOverR = Math.max(radiusOverR, Math.hypot(p.getX(v), p.getY(v), p.getZ(v)));
      topOverR = Math.max(topOverR, p.getY(v));
    }
    for (let i = 0; i < child.count; i++) {
      child.getMatrixAt(i, m);
      m.decompose(pos, q, scl);
      visuals.push({ x: pos.x, y: pos.y, z: pos.z, r: scl.x, radiusOverR, topOverR });
    }
  }
  let visualTopMinOverR = Number.POSITIVE_INFINITY;
  let visualRadiusMaxOverR = 0;
  if (visuals.length !== rocks.length) {
    out.push({ check: 'vistaRoca', message: `la vista dibuja ${visuals.length} rocas; el mundo tiene ${rocks.length}` });
  }
  rocks.forEach((rock, i) => {
    // Colisor: rayo vertical sobre el centro de la roca; la cima debe quedar en centro + r.
    const ray = new RAPIER.Ray({ x: rock.x, y: AUDIT.rayOriginYM, z: rock.z }, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, AUDIT.rayMaxToiM, true);
    const top = hit ? AUDIT.rayOriginYM - hit.timeOfImpact : Number.NaN;
    if (!(Math.abs(top - (centerY + rock.r)) <= AUDIT.colliderToleranceM)) {
      out.push({
        check: 'vistaRoca',
        message: `roca ${i} en (${fmt(rock.x)}, ${fmt(rock.z)}): cima del colisor ${fmt(top)} m, esperada ${fmt(centerY + rock.r)} m`,
      });
    }
    // Vista: instancia más cercana en planta con el mismo centro y radio.
    let best: (typeof visuals)[number] | undefined;
    let bestD = Number.POSITIVE_INFINITY;
    for (const v of visuals) {
      const d = Math.hypot(v.x - rock.x, v.z - rock.z);
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    if (!best || bestD > 1e-3) {
      out.push({ check: 'vistaRoca', message: `roca ${i} en (${fmt(rock.x)}, ${fmt(rock.z)}) no aparece en la vista` });
      return;
    }
    if (Math.abs(best.y - centerY) > AUDIT.colliderToleranceM || Math.abs(best.r - rock.r) > AUDIT.colliderToleranceM) {
      out.push({
        check: 'vistaRoca',
        message: `roca ${i} en (${fmt(rock.x)}, ${fmt(rock.z)}): vista con centro ${fmt(best.y)} m y radio ${fmt(best.r)} m; colisor ${fmt(centerY)} m y ${fmt(rock.r)} m`,
      });
    }
    // La silueta visible debe caber en la esfera del colisor (radio ≤ r) y llegar casi a su cima (≥ 0,9 r sobre el mar).
    const radiusM = best.radiusOverR * best.r;
    const topM = best.y + best.topOverR * best.r;
    if (radiusM > rock.r * (1 + AUDIT.rockRadiusTolRel)) {
      out.push({
        check: 'vistaRoca',
        message: `roca ${i} en (${fmt(rock.x)}, ${fmt(rock.z)}): radio visual ${fmt(radiusM)} m supera el colisor ${fmt(rock.r)} m`,
      });
    }
    if (topM < AUDIT.rockTopMinOverR * rock.r) {
      out.push({
        check: 'vistaRoca',
        message: `roca ${i} en (${fmt(rock.x)}, ${fmt(rock.z)}): cima visual ${fmt(topM)} m sobre el mar, por debajo de ${AUDIT.rockTopMinOverR} r (${fmt(AUDIT.rockTopMinOverR * rock.r)} m)`,
      });
    }
    visualTopMinOverR = Math.min(visualTopMinOverR, topM / rock.r);
    visualRadiusMaxOverR = Math.max(visualRadiusMaxOverR, radiusM / rock.r);
  });
  return { findings: out, visualTopMinOverR, visualRadiusMaxOverR };
}

/**
 * Muelle y escollera: la vista debe tener una caja con la misma cara superior y huella que el colisor de Rapier
 * (rayo vertical sobre el centro de cada una). La vista sale de PortView; el colisor, de WorldColliders.
 */
export function checkPortView(world: RAPIER.World, spec: WorldSpec, view: THREE.Object3D): Finding[] {
  const out: Finding[] = [];
  const dock = TUNING.worldPhysics.dock;
  const bw = TUNING.worldPhysics.breakwater;
  const boxes: { x: number; y: number; z: number; w: number; h: number; d: number }[] = [];
  view.traverse((o) => {
    if (o instanceof THREE.Mesh && o.geometry instanceof THREE.BoxGeometry) {
      const p = o.geometry.parameters;
      boxes.push({ x: o.position.x, y: o.position.y, z: o.position.z, w: p.width, h: p.height, d: p.depth });
    }
  });
  const topOf = (x: number, z: number): number => {
    const ray = new RAPIER.Ray({ x, y: AUDIT.rayOriginYM, z }, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, AUDIT.rayMaxToiM, true);
    return hit ? AUDIT.rayOriginYM - hit.timeOfImpact : Number.NaN;
  };
  const tol = AUDIT.colliderToleranceM;

  // Muelle: la cara superior de la vista (centro + alto/2) es la del colisor; la huella coincide con halfLength × halfWidth.
  const deck = boxes.find(
    (b) =>
      Math.abs(b.x - spec.port.x) < 1e-6 &&
      Math.abs(b.z - spec.port.z) < 1e-6 &&
      Math.abs(b.w - 2 * dock.halfLengthM) < 1e-6 &&
      Math.abs(b.d - 2 * dock.halfWidthM) < 1e-6,
  );
  if (!deck) {
    out.push({ check: 'vistaPuerto', message: 'muelle: la vista no tiene el tablero del puerto con la huella de TUNING.worldPhysics.dock' });
  } else {
    const viewTop = deck.y + deck.h / 2;
    const colTop = topOf(spec.port.x, spec.port.z);
    // Negado con <= para que un NaN (rayo sin impacto) cuente como defecto.
    if (!(Math.abs(viewTop - colTop) <= tol) || !(Math.abs(viewTop - dock.topYM) <= 1e-6)) {
      out.push({
        check: 'vistaPuerto',
        message: `muelle de ${spec.port.x.toFixed(1)}, ${spec.port.z.toFixed(1)}: cara superior vista ${fmt(viewTop)} m, colisor ${fmt(colTop)} m, TUNING ${fmt(dock.topYM)} m`,
      });
    }
  }

  // Escollera: caja completa, igual que el cuboide del colisor (centro, medios anchos y cara superior).
  const bx = spec.port.x + bw.offsetXM;
  const wall = boxes.find(
    (b) =>
      Math.abs(b.x - bx) < 1e-6 &&
      Math.abs(b.z - spec.port.z) < 1e-6 &&
      Math.abs(b.w - 2 * bw.halfThicknessM) < 1e-6 &&
      Math.abs(b.d - 2 * bw.halfLengthM) < 1e-6,
  );
  if (!wall) {
    out.push({ check: 'vistaPuerto', message: 'escollera: la vista no tiene el muro con la huella de TUNING.worldPhysics.breakwater' });
  } else {
    const viewTop = wall.y + wall.h / 2;
    const colTop = topOf(bx, spec.port.z);
    if (!(Math.abs(viewTop - colTop) <= tol) || !(Math.abs(viewTop - bw.topYM) <= 1e-6)) {
      out.push({
        check: 'vistaPuerto',
        message: `escollera al este del puerto: cara superior vista ${fmt(viewTop)} m, colisor ${fmt(colTop)} m, TUNING ${fmt(bw.topYM)} m`,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Auditoría de una semilla y del conjunto.
// ---------------------------------------------------------------------------------------------

/** Datos de una isla que audita la comprobación de datos (pueden llevar un defecto plantado). */
interface IslandData {
  readonly spec: IslandSpec;
  readonly field: IslandField;
  /** Vegetación tal como la coloca la vista (sin defectos plantados): la usan la vista y el colisor. */
  readonly palmsGeo: Plant[];
  readonly bushesGeo: Plant[];
  /** Copias que audita la comprobación de datos. */
  readonly palmsData: Plant[];
  readonly spawnsData: SpawnSpec[];
}

/** Aplica un defecto plantado a las copias de datos. Vista, colisor y datos de la vista quedan intactos. */
function plantInData(plant: PlantedDefect, spec: WorldSpec, islands: IslandData[], rocksData: RockSpec[]): void {
  if (plant === 'palm-float') {
    // Palmera a +2 m sobre el suelo: la primera palmera de la primera isla que tenga palmeras.
    const host = islands.find((d) => d.palmsData.length > 0);
    const palm = host?.palmsData[0];
    if (host && palm) host.palmsData[0] = { ...palm, y: palm.y + 2 };
  } else if (plant === 'spawn-water') {
    // Spawn en el mar, 60 m fuera del borde de la primera isla que tenga spawns.
    const host = islands.find((d) => d.spawnsData.length > 0);
    const spawn = host?.spawnsData[0];
    if (host && spawn) {
      host.spawnsData[0] = { ...spawn, x: host.spec.x + host.spec.r + 60, z: host.spec.z };
    }
  } else if (plant === 'rock-near-start') {
    // Roca a 150 m de la salida (borde).
    const r0 = rocksData[0];
    if (r0) rocksData[0] = { ...r0, x: spec.start.x, z: spec.start.z + 150 + r0.r };
  }
}

/** Mueve una instancia o el tablero del muelle de la vista (defectos plantados de vista). */
function plantInView(plant: PlantedDefect, islandsView: IslandsView, rocksView: RocksView, portView: PortView): void {
  if (plant === 'view-dock') {
    // El tablero del muelle es la primera caja de PortView (se añade primero en el constructor).
    let deck: THREE.Mesh | undefined;
    portView.group.traverse((o) => {
      if (!deck && o instanceof THREE.Mesh && o.geometry instanceof THREE.BoxGeometry) deck = o;
    });
    if (deck) deck.position.y += 0.5;
    return;
  }
  if (plant !== 'view-palm' && plant !== 'view-rock') return;
  const target = plant === 'view-palm' ? islandsView.group : rocksView.group;
  let mesh: THREE.InstancedMesh | undefined;
  target.traverse((o) => {
    if (!mesh && o instanceof THREE.InstancedMesh) mesh = o;
  });
  if (!mesh) return;
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(0, m);
  m.elements[13] = (m.elements[13] ?? 0) + (plant === 'view-palm' ? 2 : 1);
  mesh.setMatrixAt(0, m);
}

/** Puntos de muestreo de una isla: vegetación colocada más puntos aleatorios sobre el cuadrado de la isla. */
function probesOf(isl: IslandSpec, field: IslandField, palms: Plant[], bushes: Plant[], seed: number): Probe[] {
  const rng = new Rng(hash32(`scene-audit:${seed}:${isl.id}`));
  const pts: Probe[] = [
    ...palms.map((p, i) => ({ x: p.x, z: p.z, label: `palmera ${i}` })),
    ...bushes.map((b, i) => ({ x: b.x, z: b.z, label: `arbusto ${i}` })),
  ];
  for (let k = 0; k < AUDIT.rayPointsPerIsland; k++) {
    pts.push({ x: field.x + rng.range(-field.r, field.r), z: field.z + rng.range(-field.r, field.r), label: `muestra ${k}` });
  }
  return pts;
}

/** Audita una semilla y devuelve sus defectos y medidas. `plant` añade un defecto conocido a los datos. */
export async function auditSeed(seed: number, plant?: PlantedDefect): Promise<SeedReport> {
  await initRapier();
  const t0 = performance.now();
  const spec = generateWorld(seed);

  // Colisores como en Simulation: mismo constructor, sobre un PhysicsWorld propio.
  const physics = new PhysicsWorld();
  new WorldColliders(physics, spec);
  const world = physics.world;
  // Rapier solo actualiza el índice de consultas en un paso: sin él los rayos no ven los colisores.
  physics.step();

  // Vista como en main.ts (sin navegador): IslandsView, RocksView y PortView, con DOM mínimo para la textura del faro.
  installHeadlessDom();
  const islandsView = new IslandsView(spec);
  const rocksView = new RocksView(spec);
  const portView = new PortView(spec);

  // Vegetación y puntos de pie con las mismas funciones que usa IslandsView.
  const islands: IslandData[] = spec.islands.map((isl) => {
    const field = buildIslandField(isl);
    const palmsGeo = placePalms(field, isl);
    const bushesGeo = placeBushes(field, isl, palmsGeo);
    return { spec: isl, field, palmsGeo, bushesGeo, palmsData: [...palmsGeo], spawnsData: [...isl.spawns] };
  });
  const rocksGeo = allRocks(spec);
  const rocksData = [...rocksGeo];
  if (plant) plantInData(plant, spec, islands, rocksData);
  if (plant) plantInView(plant, islandsView, rocksView, portView);

  const findings: Finding[] = [];
  let maxColliderErrM = 0;
  for (const d of islands) {
    const { spec: isl, field } = d;
    findings.push(...checkPalmsFloat(isl, field, d.palmsData));
    findings.push(...checkPlantsInWater(isl, d.palmsData, 'palmera'));
    findings.push(...checkPlantsInWater(isl, d.bushesGeo, 'arbusto'));
    findings.push(...checkStandPoints('desembarco', isl, field, [{ ...isl.landing, label: 'desembarco' }]));
    const spawnProbes: Probe[] = d.spawnsData.map((s, i) => ({ x: s.x, z: s.z, label: `spawn ${i} (${s.kind})` }));
    findings.push(...checkStandPoints('spawn', isl, field, spawnProbes));
    const col = checkIslandCollider(world, isl, field, probesOf(isl, field, d.palmsGeo, d.bushesGeo, seed));
    findings.push(...col.findings);
    maxColliderErrM = Math.max(maxColliderErrM, col.maxErrM);
  }
  // La vista concatena las palmeras y arbustos de todas las islas en el orden de la lista de islas.
  findings.push(
    ...checkIslandsView(
      islandsView,
      islands.flatMap((d) => d.palmsGeo),
      islands.flatMap((d) => d.bushesGeo),
    ),
  );
  findings.push(...checkRocksFromStart(spec.start, rocksData));
  findings.push(...checkPortRoute(spec));
  const standPoints = islands.flatMap((d) => [
    { x: d.spec.landing.x, z: d.spec.landing.z },
    ...d.spawnsData.map((s) => ({ x: s.x, z: s.z })),
  ]);
  const standHeights = standPoints.map((p, i) => ({ h: 0, i, p }));
  for (const sh of standHeights) {
    const island = islands.find((d) => Math.hypot(sh.p.x - d.spec.x, sh.p.z - d.spec.z) <= d.spec.r + 1e-6);
    sh.h = island ? sampleIslandHeight(island.field, sh.p.x, sh.p.z) : Number.NaN;
  }
  const rockRes = checkRocks(world, rocksGeo, rocksView);
  findings.push(...rockRes.findings);
  findings.push(...checkPortView(world, spec, portView.group));
  // Botín (M7.2): el mismo código que usa Simulation, con el stream 'loot' de la semilla y el relieve de cada isla.
  let nextId = 1;
  const loot = createIslandLoot(
    spec,
    islands.map((d) => d.field),
    new RngStreams(seed).stream('loot'),
    () => nextId++,
  );
  if (plant === 'loot-float') {
    // Defecto plantado: el primer objeto suelto a +0,5 m sobre el suelo.
    const first = loot.objects[0];
    if (first) first.pos.y += 0.5;
  }
  const lootProbes: LootProbe[] = [
    ...loot.objects.map((o, i) => ({
      x: o.pos.x,
      z: o.pos.z,
      baseY: o.pos.y - itemDef(o.item.defId).heightM / 2,
      label: `objeto ${i} (${o.item.defId})`,
      chest: false,
    })),
    ...loot.chests.map((c, i) => ({ x: c.pos.x, z: c.pos.z, baseY: c.pos.y, label: `cofre ${i} (${c.tier})`, chest: true })),
  ];
  const lootRes = checkLoot(
    world,
    islands.map((d) => ({ spec: d.spec, field: d.field })),
    lootProbes,
  );
  findings.push(...lootRes.findings);
  physics.dispose();

  const counts = Object.fromEntries(CHECK_IDS.map((c) => [c, 0])) as Record<CheckId, number>;
  const defects: Defect[] = findings.map((f) => ({ ...f, seed }));
  for (const f of findings) counts[f.check]++;
  const metrics: SeedMetrics = {
    minRockEdgeToStartM: Math.min(...rocksData.map((r) => Math.hypot(r.x - spec.start.x, r.z - spec.start.z) - r.r)),
    minStandHeightM: Math.min(...standHeights.map((s) => s.h)),
    maxStandSlopeDeg: Math.max(
      ...islands.flatMap((d) => [
        slopeDeg(d.field, d.spec.landing.x, d.spec.landing.z),
        ...d.spawnsData.map((s) => slopeDeg(d.field, s.x, s.z)),
      ]),
    ),
    routeClearanceM: measureWorld(spec).routeClearanceM,
    rockVisualTopMinOverR: rockRes.visualTopMinOverR,
    rockVisualRadiusMaxOverR: rockRes.visualRadiusMaxOverR,
    loot: lootRes.measure,
  };
  return {
    seed,
    islands: spec.islands.length,
    palms: islands.reduce((n, d) => n + d.palmsGeo.length, 0),
    bushes: islands.reduce((n, d) => n + d.bushesGeo.length, 0),
    rocks: rocksGeo.length,
    counts,
    defects,
    maxColliderErrM,
    metrics,
    ms: performance.now() - t0,
  };
}

/** Define `document` con un lienzo nulo si no existe (PortView crea una textura de halo con canvas 2D). */
function installHeadlessDom(): void {
  if (typeof (globalThis as { document?: unknown }).document !== 'undefined') return;
  const ctx2d = {
    fillStyle: '',
    createRadialGradient: () => ({ addColorStop: (): void => undefined }),
    fillRect: (): void => undefined,
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx2d };
  Object.assign(globalThis, { document: { createElement: () => canvas } });
}

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : String(n);
}

/** Posición (x, y, z) de una matriz de instancia, para los mensajes. */
function fmtV(m: THREE.Matrix4): string {
  const e = m.elements;
  return `${fmt(e[12] ?? NaN)}, ${fmt(e[13] ?? NaN)}, ${fmt(e[14] ?? NaN)}`;
}

// ---------------------------------------------------------------------------------------------
// Línea de órdenes.
// ---------------------------------------------------------------------------------------------

interface Args {
  seeds: number;
  plant?: PlantedDefect;
}

/** Lee `--seeds N` y `--plant-defect nombre`. Lanza un error claro si algo no es válido. */
export function parseArgs(argv: string[]): Args {
  const args: Args = { seeds: 20 };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const raw = argv[i + 1];
    if (flag !== '--seeds' && flag !== '--plant-defect') throw new Error(`argumento desconocido "${flag}"`);
    if (raw === undefined || raw.startsWith('--')) throw new Error(`falta el valor de ${flag}`);
    if (flag === '--seeds') {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1) throw new Error(`--seeds debe ser un entero >= 1: "${raw}"`);
      args.seeds = n;
    } else {
      if (!(PLANTABLE as readonly string[]).includes(raw)) throw new Error(`--plant-defect desconocido "${raw}" (${PLANTABLE.join(', ')})`);
      args.plant = raw as PlantedDefect;
    }
    i++;
  }
  return args;
}

/** Imprime la tabla por semilla y el total; devuelve el número de defectos. */
function printReport(reports: SeedReport[], plant?: PlantedDefect): number {
  const head = ['seed', 'islas', 'palm', 'arb', 'rocas', 'flota', 'agua', 'roca<250', 'spawn', 'desemb', 'puerto', 'colis', 'vVeg', 'vRoca', 'vPuerto', 'botin', 'err(m)', 'ms', 'def'];
  const rows = reports.map((r) => [
    r.seed,
    r.islands,
    r.palms,
    r.bushes,
    r.rocks,
    r.counts.flota,
    r.counts.agua,
    r.counts.rocaSalida,
    r.counts.spawn,
    r.counts.desembarco,
    r.counts.puerto,
    r.counts.colision,
    r.counts.vistaVeg,
    r.counts.vistaRoca,
    r.counts.vistaPuerto,
    r.counts.botin,
    r.maxColliderErrM.toFixed(4),
    Math.round(r.ms),
    r.defects.length,
  ]);
  const widths = head.map((h, c) => Math.max(h.length, ...rows.map((row) => String(row[c]).length)));
  const line = (cells: (string | number)[]): string => cells.map((v, c) => String(v).padStart(widths[c] ?? 0)).join('  ');
  console.log(plant ? `Auditoría de escena (M5.6) con defecto plantado: ${plant}` : 'Auditoría de escena (M5.6)');
  console.log(line(head));
  for (const row of rows) console.log(line(row));
  const total = reports.reduce((n, r) => n + r.defects.length, 0);
  const totalsByCheck = CHECK_IDS.map((c) => `${c}=${reports.reduce((n, r) => n + r.counts[c], 0)}`).join(' ');
  console.log(`total defectos: ${total} (${totalsByCheck})`);
  const mins = (f: (m: SeedMetrics) => number): number => Math.min(...reports.map((r) => f(r.metrics)));
  const maxs = (f: (m: SeedMetrics) => number): number => Math.max(...reports.map((r) => f(r.metrics)));
  console.log(
    `márgenes (mín/máx en ${reports.length} semillas): roca a salida mín ${fmt(mins((m) => m.minRockEdgeToStartM))} m (umbral ${AUDIT.rockFromStartM}); ` +
      `altura de pie mín ${fmt(mins((m) => m.minStandHeightM))} m (umbral ${AUDIT.landMinM}); ` +
      `pendiente de pie máx ${fmt(maxs((m) => m.maxStandSlopeDeg))}° (umbral ${AUDIT.standSlopeMaxDeg}°); ` +
      `ruta a obstáculo mín ${fmt(mins((m) => m.routeClearanceM))} m (umbral ${TUNING.world.route.marginM} m)`,
  );
  console.log(
    `roca visual (en r, colisor 1): cima mín ${fmt(mins((m) => m.rockVisualTopMinOverR))} (umbral ${AUDIT.rockTopMinOverR}); ` +
      `radio máx ${fmt(maxs((m) => m.rockVisualRadiusMaxOverR))} (umbral ${1 + AUDIT.rockRadiusTolRel}); ` +
      `rockCenterYM ${TUNING.worldPhysics.rockCenterYM} m`,
  );
  const lootMin = (f: (m: LootMeasure) => number): number => Math.min(...reports.map((r) => f(r.metrics.loot)));
  const lootMax = (f: (m: LootMeasure) => number): number => Math.max(...reports.map((r) => f(r.metrics.loot)));
  console.log(
    `botín: objetos ${lootMin((m) => m.objects)}–${lootMax((m) => m.objects)} y cofres ${lootMin((m) => m.chests)}–${lootMax((m) => m.chests)} por semilla; ` +
      `suelo bajo botín mín ${fmt(lootMin((m) => m.minGroundM))} m (umbral ${AUDIT.landMinM}); ` +
      `pendiente máx ${fmt(lootMax((m) => m.maxSlopeDeg))}° (umbral ${TUNING.loot.slopeMaxDeg}°); ` +
      `error base máx ${fmt(lootMax((m) => m.maxBaseErrM))} m (tolerancia ${AUDIT.lootBaseTolM} m); ` +
      `separación de cofres mín ${fmt(lootMin((m) => m.minChestSepM))} m (mínimo ${TUNING.loot.chestMinSepM} m)`,
  );
  for (const r of reports) for (const d of r.defects) console.log(`DEFECTO seed ${d.seed} [${d.check}] ${d.message}`);
  return total;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const t0 = performance.now();
  const reports: SeedReport[] = [];
  for (let seed = 1; seed <= args.seeds; seed++) reports.push(await auditSeed(seed, args.plant));
  const total = printReport(reports, args.plant);
  console.log(`tiempo total: ${((performance.now() - t0) / 1000).toFixed(2)} s`);
  return total > 0 ? 1 : 0;
}

// Solo corre al ejecutarse como script (no al importarlo desde los tests).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? (err.stack ?? err.message) : err);
      process.exit(1);
    },
  );
}
