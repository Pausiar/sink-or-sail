// Vistas de los enemigos de isla (PLAN.md M9.5, solo cliente). Primitivas: esqueleto con cráneo (esfera), costillas
// (toros) y huesos (cilindros); serpiente con TubeGeometry de 12 segmentos. Esqueletos, huesos y astillas se dibujan
// con InstancedMesh (pocos draw calls con 40 activos). Solo se dibujan los enemigos despiertos (los dormidos no):
// el mismo criterio que la sim (`awakeEnemies`). La animación es procedural y solo usa el reloj de render y la pose
// que da la sim (fase, aviso, salto); nada de azar.
import * as THREE from 'three';
import type { Enemy } from '../../../sim/enemies/enemyCommon';
import type { DebrisState } from '../../../sim/core/state';
import { awakeEnemies } from '../../../sim/enemies/spawner';
import { TUNING } from '../../../shared/tuning';

/** Capacidad de instancias: esqueletos despiertos a la vez (presupuesto de la sim), serpientes visibles y restos. */
export const SKELETON_CAP = TUNING.enemies.maxActive;
/** Serpientes: mismo tope que los despiertos de la sim, para no dejar ninguna sin dibujar. */
export const SERPENT_CAP = TUNING.enemies.maxActive;
const DEBRIS_CAP = TUNING.combat.debrisMax;
/** Longitud de la serpiente (m) y segmentos de la TubeGeometry. */
const SERPENT_LEN_M = 1.8;
const SERPENT_SEGMENTS = 12;
/** Pasos por metro de la zancada del esqueleto (m) y altura del cráneo (m). */
const STRIDE_M = 0.9;

type V3 = { x: number; y: number; z: number };

/** Posición de un punto del esqueleto: `side`, `up` y `fwd` en metros desde la base, con la orientación `yaw`. */
function local(base: V3, yaw: number, side: number, up: number, fwd: number): V3 {
  const sx = Math.cos(yaw);
  const sz = -Math.sin(yaw);
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return { x: base.x + sx * side + fx * fwd, y: base.y + up, z: base.z + sz * side + fz * fwd };
}

/** Un segmento de hueso entre dos articulaciones. */
export interface Limb {
  readonly a: V3;
  readonly b: V3;
}

/** Pose del esqueleto en un instante: segmentos (brazos, piernas, columna), cráneo y centro de las costillas. */
export interface SkeletonPose {
  readonly limbs: Limb[];
  readonly skull: V3;
  readonly ribs: V3[];
}

/** Ángulo de la zancada según la fase (rad) y del brazo según el estado (rad, desde la vertical hacia abajo). */
export interface SkeletonGait {
  readonly phase: number;
  readonly moving: boolean;
  readonly windupProgress: number | null;
  readonly strike: boolean;
  readonly timeS: number;
}

/**
 * Pose del esqueleto (función pura, probada). `base` = suelo bajo los pies, `yaw` = mirada. Las piernas van en
 * contrafase con su zancada; el brazo levantado (θ ≈ 2,8 rad) en el aviso; el golpe baja el brazo; quieto cuelga.
 */
export function skeletonPose(base: V3, yaw: number, g: SkeletonGait): SkeletonPose {
  const HIP = 0.95;
  const SHOULDER = 1.4;
  const armLen = 0.3;
  const forearm = 0.28;
  const legLen = 0.45;
  const legSwing = g.moving ? 0.45 * Math.sin(g.phase) : 0.05;
  const armSwing = g.moving ? 0.35 * Math.sin(g.phase + Math.PI) : 0.12;
  // Traqueteo del aviso: vibración rápida y pequeña (determinista, del reloj de render).
  const rattle = g.windupProgress !== null ? 0.05 * Math.sin(g.timeS * 60) : 0;
  let armTheta = 0.15 + armSwing;
  if (g.windupProgress !== null) armTheta = 0.3 + 2.5 * g.windupProgress + rattle;
  if (g.strike) armTheta = 0.9;
  const shake = g.windupProgress !== null ? { side: 0.012 * Math.sin(g.timeS * 70), up: 0, fwd: 0 } : { side: 0, up: 0, fwd: 0 };
  const root = local(base, yaw, shake.side, shake.up, shake.fwd);
  const limbs: Limb[] = [];
  const hipOf = (side: number): V3 => local(root, yaw, side * 0.1, HIP, 0);
  const shoulderOf = (side: number): V3 => local(root, yaw, side * 0.2, SHOULDER, 0);
  for (const side of [-1, 1]) {
    const hip = hipOf(side);
    const a = side === 1 ? legSwing : -legSwing;
    const knee = { x: hip.x + Math.sin(yaw) * legLen * Math.sin(a), y: hip.y - legLen * Math.cos(a), z: hip.z + Math.cos(yaw) * legLen * Math.sin(a) };
    const a2 = a - 0.2;
    const foot = { x: knee.x + Math.sin(yaw) * legLen * Math.sin(a2), y: knee.y - legLen * Math.cos(a2), z: knee.z + Math.cos(yaw) * legLen * Math.sin(a2) };
    limbs.push({ a: hip, b: knee }, { a: knee, b: foot });
  }
  for (const side of [-1, 1]) {
    const sh = shoulderOf(side);
    const th = side === 1 ? armTheta : armTheta * 0.9;
    const el = { x: sh.x + Math.sin(yaw) * armLen * Math.sin(th), y: sh.y - armLen * Math.cos(th), z: sh.z + Math.cos(yaw) * armLen * Math.sin(th) };
    const th2 = th - 0.25;
    const hand = { x: el.x + Math.sin(yaw) * forearm * Math.sin(th2), y: el.y - forearm * Math.cos(th2), z: el.z + Math.cos(yaw) * forearm * Math.sin(th2) };
    limbs.push({ a: sh, b: el }, { a: el, b: hand });
  }
  const spineA = local(root, yaw, 0, HIP, 0);
  const spineB = local(root, yaw, 0, SHOULDER, 0);
  const skull = local(root, yaw, 0, 1.6, 0.02);
  limbs.push({ a: spineA, b: spineB }, { a: spineB, b: skull });
  const ribs = [1.12, 1.25, 1.38].map((y) => local(root, yaw, 0, y, 0));
  return { limbs, skull, ribs };
}

/**
 * Puntos de la serpiente (12 muestras, de la cola a la cabeza): ondula de lado; el salto (`lunge`) estira el cuerpo
 * hacia delante y levanta la cabeza; la cabeza erguida en el ataque; aturdida, casi plana.
 */
export function serpentPoints(base: V3, yaw: number, state: { phase: string; lunge: boolean; timeS: number }): V3[] {
  const out: V3[] = [];
  const wig = state.phase === 'stunned' ? 0.02 : 0.13;
  for (let i = 0; i < SERPENT_SEGMENTS; i++) {
    const s = i / (SERPENT_SEGMENTS - 1);
    const fwd = -SERPENT_LEN_M / 2 + SERPENT_LEN_M * s;
    const side = wig * Math.sin(state.timeS * 6 + s * Math.PI * 3) * (0.3 + s);
    let up = 0.07;
    if (state.lunge) up += 0.7 * s ** 4;
    else if (state.phase === 'attack') up += 0.45 * s ** 3;
    out.push(local(base, yaw, side, up, fwd));
  }
  return out;
}

/** Estado visual por enemigo: fase de la zancada, mirada y posición anterior para medir el avance. */
interface Track {
  phase: number;
  yaw: number;
  x: number;
  z: number;
}

/** Entrada de la vista: enemigos, jugadores del mundo, restos y reloj de render. */
export interface EnemyViewFrame {
  readonly enemies: readonly Enemy[];
  readonly players: readonly { x: number; z: number }[];
  readonly debris: readonly DebrisState[];
  readonly renderTimeS: number;
}

/** Cantidades visibles (diagnóstico y pruebas). */
export interface EnemyViewStats {
  readonly skeletons: number;
  readonly serpents: number;
  readonly debris: number;
  /** Enemigos despiertos (no muertos) en este frame y los que no cupieron en su ranura (debe ser 0). */
  readonly awake: number;
  readonly skipped: number;
}

/** Conjunto de vistas de enemigos y restos. Se crea una vez y se actualiza cada frame. */
export class EnemyViews {
  readonly group = new THREE.Group();
  private readonly tracks = new Map<number, Track>();
  private readonly skull: THREE.InstancedMesh;
  private readonly ribs: THREE.InstancedMesh;
  private readonly limb: THREE.InstancedMesh;
  private readonly serpents: { mesh: THREE.Mesh; id: number | null }[] = [];
  /** Huesos de restos por tipo (0 cráneo, 1 costilla, 2 hueso largo) y lado (mar o cubierta). Solo visual. */
  private readonly boneMeshes: { world: THREE.InstancedMesh[]; deck: THREE.InstancedMesh[] };
  private readonly splinters: THREE.InstancedMesh;
  private readonly splinterDeck: THREE.InstancedMesh;
  private readonly serpentMat: THREE.MeshStandardMaterial;
  private readonly boneMat: THREE.MeshStandardMaterial;
  private readonly geos: THREE.BufferGeometry[] = [];
  private stats: EnemyViewStats = { skeletons: 0, serpents: 0, debris: 0, awake: 0, skipped: 0 };

  /** Los restos del mar van a `worldParent`; los de cubierta, a `deckParent` (coordenadas del barco). */
  constructor(worldParent: THREE.Object3D, deckParent: THREE.Object3D) {
    this.boneMat = new THREE.MeshStandardMaterial({ color: 0xe6dcc0, roughness: 0.8, metalness: 0 });
    this.serpentMat = new THREE.MeshStandardMaterial({ color: 0x3d6b2e, roughness: 0.6, metalness: 0 });
    const skullGeo = new THREE.SphereGeometry(0.11, 10, 8);
    const ribGeo = new THREE.TorusGeometry(0.13, 0.018, 6, 12);
    ribGeo.rotateX(Math.PI / 2);
    const limbGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 6);
    // Restos (visual, 2 a 2,5 veces el tamaño anterior): cráneo, media costilla y hueso largo.
    const debrisSkull = new THREE.SphereGeometry(0.25, 8, 6);
    const debrisRib = new THREE.TorusGeometry(0.2, 0.05, 6, 12, Math.PI);
    const debrisLong = new THREE.CylinderGeometry(0.05, 0.05, 0.5, 6);
    const splinterGeo = new THREE.BoxGeometry(0.03, 0.01, 0.1);
    this.geos.push(skullGeo, ribGeo, limbGeo, debrisSkull, debrisRib, debrisLong, splinterGeo);
    this.skull = new THREE.InstancedMesh(skullGeo, this.boneMat, SKELETON_CAP);
    this.ribs = new THREE.InstancedMesh(ribGeo, this.boneMat, SKELETON_CAP * 3);
    this.limb = new THREE.InstancedMesh(limbGeo, this.boneMat, SKELETON_CAP * 5);
    this.splinters = new THREE.InstancedMesh(splinterGeo, this.boneMat, DEBRIS_CAP);
    const boneGeos = [debrisSkull, debrisRib, debrisLong];
    const mk = (g: THREE.BufferGeometry, parent: THREE.Object3D): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(g, this.boneMat, DEBRIS_CAP);
      m.count = 0;
      m.frustumCulled = false;
      parent.add(m);
      return m;
    };
    this.boneMeshes = {
      world: boneGeos.map((g) => mk(g, this.group)),
      deck: boneGeos.map((g) => mk(g, deckParent)),
    };
    this.splinterDeck = new THREE.InstancedMesh(splinterGeo, this.boneMat, DEBRIS_CAP);
    for (const m of [this.skull, this.ribs, this.limb, this.splinters]) {
      m.count = 0;
      m.frustumCulled = false;
      this.group.add(m);
    }
    for (const m of [this.splinterDeck]) {
      m.count = 0;
      m.frustumCulled = false;
      deckParent.add(m);
    }
    worldParent.add(this.group);
    for (let i = 0; i < SERPENT_CAP; i++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.serpentMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.serpents.push({ mesh, id: null });
    }
  }

  /** Actualiza la vista: solo enemigos despiertos y restos. */
  update(frame: EnemyViewFrame): void {
    const awake = awakeEnemies(frame.enemies, frame.players);
    const seen = new Set<number>();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const scale = new THREE.Vector3();
    const pos = new THREE.Vector3();
    let nSkel = 0;
    let nRib = 0;
    let nLimb = 0;
    let nSerp = 0;
    let nAwake = 0;
    let skipped = 0;
    for (const e of awake) {
      if (e.phase === 'dead') continue;
      nAwake += 1;
      seen.add(e.id);
      const t = this.track(e);
      if (e.kind === 'skeleton' && nSkel < SKELETON_CAP) {
        const gait = {
          phase: t.phase,
          moving: e.phase === 'aggro' && e.cooldownS < 1.2 - 0.3,
          windupProgress: e.phase === 'windup' ? Math.min(1, e.phaseS / TUNING.enemies.skeleton.windupS) : null,
          strike: e.phase !== 'windup' && e.cooldownS > 0.9,
          timeS: frame.renderTimeS,
        };
        const pose = skeletonPose(e.pos, t.yaw, gait);
        m.compose(pos.set(pose.skull.x, pose.skull.y, pose.skull.z), q.identity(), scale.set(1, 1, 1));
        this.skull.setMatrixAt(nSkel, m);
        for (const rib of pose.ribs) {
          if (nRib >= SKELETON_CAP * 3) break;
          m.compose(pos.set(rib.x, rib.y, rib.z), q.identity(), scale.set(1, 1, 1));
          this.ribs.setMatrixAt(nRib++, m);
        }
        for (const l of pose.limbs) {
          if (nLimb >= SKELETON_CAP * 5) break;
          setSegment(m, q, pos, scale, up, l.a, l.b);
          this.limb.setMatrixAt(nLimb++, m);
        }
        nSkel += 1;
      } else if (e.kind === 'serpent') {
        const slot = this.serpents[nSerp];
        if (!slot || nSerp >= SERPENT_CAP) {
          skipped += 1;
          continue;
        }
        const pts = serpentPoints(e.pos, t.yaw, { phase: e.phase, lunge: e.lungeS > 0, timeS: frame.renderTimeS });
        const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
        const next = new THREE.TubeGeometry(curve, SERPENT_SEGMENTS, 0.07, 6, false);
        slot.mesh.geometry.dispose();
        slot.mesh.geometry = next;
        slot.mesh.visible = true;
        slot.id = e.id;
        nSerp += 1;
      } else {
        skipped += 1;
      }
    }
    for (let i = nSerp; i < this.serpents.length; i++) {
      const slot = this.serpents[i]!;
      slot.mesh.visible = false;
      slot.id = null;
    }
    // Serpientes que dejaron de estar despiertas: ocultar la malla de su ranura.
    for (const slot of this.serpents) if (slot.id !== null && !seen.has(slot.id)) slot.mesh.visible = false;
    this.skull.count = nSkel;
    this.ribs.count = nRib;
    this.limb.count = nLimb;
    for (const id of [...this.tracks.keys()]) if (!seen.has(id)) this.tracks.delete(id);
    this.skull.instanceMatrix.needsUpdate = true;
    this.ribs.instanceMatrix.needsUpdate = true;
    this.limb.instanceMatrix.needsUpdate = true;
    this.stats = { skeletons: nSkel, serpents: nSerp, debris: 0, awake: nAwake, skipped };
    this.updateDebris(frame.debris, m, q, up, pos, scale);
  }

  /** Restos: huesos (por tipo y lado) y astillas. Cada resto se dibuja en su marco (mar o cubierta). */
  private updateDebris(debris: readonly DebrisState[], m: THREE.Matrix4, q: THREE.Quaternion, up: THREE.Vector3, pos: THREE.Vector3, scale: THREE.Vector3): void {
    const boneCount = { world: [0, 0, 0], deck: [0, 0, 0] };
    let ns = 0;
    let ds = 0;
    for (const d of debris) {
      const deck = d.frame === 'deck';
      const side = deck ? 'deck' : 'world';
      const isBone = d.kind === 'bone';
      let target: THREE.InstancedMesh;
      let idx: number;
      if (isBone) {
        // Tipo por id (determinista, solo visual): los huesos de un esqueleto salen repartidos en tres formas.
        const type = d.id % 3;
        target = this.boneMeshes[side][type]!;
        idx = boneCount[side][type]!;
        if (idx >= DEBRIS_CAP) continue;
        boneCount[side][type] = idx + 1;
      } else {
        target = deck ? this.splinterDeck : this.splinters;
        idx = deck ? ds : ns;
        if (idx >= DEBRIS_CAP) continue;
        if (deck) ds += 1;
        else ns += 1;
      }
      const spin = d.ageS * 6;
      q.setFromAxisAngle(up, spin);
      m.compose(pos.set(d.pos.x, d.pos.y, d.pos.z), q, scale.set(1, 1, 1));
      target.setMatrixAt(idx, m);
    }
    for (const side of ['world', 'deck'] as const) {
      this.boneMeshes[side].forEach((mesh, i) => {
        mesh.count = boneCount[side][i]!;
        mesh.instanceMatrix.needsUpdate = true;
      });
    }
    this.splinters.count = ns;
    this.splinterDeck.count = ds;
    this.splinters.instanceMatrix.needsUpdate = true;
    this.splinterDeck.instanceMatrix.needsUpdate = true;
    const bones = boneCount.world.reduce((x, y) => x + y, 0) + boneCount.deck.reduce((x, y) => x + y, 0);
    this.stats = { ...this.stats, debris: bones + ns + ds };
  }

  /** Estado de la vista del enemigo: avanza su zancada por la distancia recorrida (su propia cadencia). */
  private track(e: Enemy): Track {
    let t = this.tracks.get(e.id);
    if (!t) {
      t = { phase: 0, yaw: 0, x: e.pos.x, z: e.pos.z };
      this.tracks.set(e.id, t);
    }
    const dx = e.pos.x - t.x;
    const dz = e.pos.z - t.z;
    const moved = Math.hypot(dx, dz);
    if (moved > 1e-4) {
      t.yaw = Math.atan2(dx, dz);
      t.phase += (2 * Math.PI * moved) / STRIDE_M;
    }
    t.x = e.pos.x;
    t.z = e.pos.z;
    return t;
  }

  /** Diagnóstico: cuántos esqueletos, serpientes y restos se dibujaron en el último `update`. */
  getStats(): EnemyViewStats {
    return this.stats;
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const s of this.serpents) s.mesh.geometry.dispose();
    this.boneMat.dispose();
    this.serpentMat.dispose();
  }
}

/** Matriz de un segmento de hueso entre `a` y `b` (el cilindro unitario se estira a la longitud del segmento). */
function setSegment(m: THREE.Matrix4, q: THREE.Quaternion, pos: THREE.Vector3, scale: THREE.Vector3, up: THREE.Vector3, a: V3, b: V3): void {
  const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const len = Math.max(dir.length(), 1e-6);
  dir.divideScalar(len);
  q.setFromUnitVectors(up, dir);
  pos.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  scale.set(1, len, 1);
  m.compose(pos, q, scale);
}
