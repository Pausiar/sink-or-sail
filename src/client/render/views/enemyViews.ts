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
import type { Shark } from '../../../sim/enemies/shark';
import type { Kraken, Tentacle } from '../../../sim/enemies/kraken';
import { hullHalfWidthAt, SHIP_SHAPE } from '../../../sim/ship/shipShape';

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

// ---------------------------------------------------------------------------------------------------------------------
// Amenazas del mar (PLAN.md M10.4): tiburón, kraken (tentáculos, ojo, aviso con burbujas). Solo cliente: toda la
// lógica (estados, tiempos, daños) viene de la sim. Animación procedural con el reloj de render; nada de azar.


/** Hash determinista de un entero a [0, 1): sustituye al azar en el cliente (mismo resultado en cada frame). */
export function hash01(n: number): number {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** Tiburones a la vez (tope de la sim, TUNING.shark.maxActive). */
const SHARK_CAP = TUNING.shark.maxActive;
/** Ventosas por tentáculo y tentáculos. */
const SUCKERS_PER = 8;
const TENTACLE_SEGMENTS = 16;
const BUBBLE_CAP = 120;
/** Radio (m) de la sombra del kraken bajo el agua durante el aviso. */
const SHADOW_R_M = 9;
/** Distancia (m) del barco a la que asoma el ojo del kraken. */
export const EYE_DIST_M = 20;
/** Ángulo (rad) del ojo alrededor del barco, en el marco del mundo. */
export const EYE_ANGLE_RAD = 1.2;
/** Distancia (m) a la que el tiburón empieza a saltar al embestir. */
const JUMP_NEAR_M = 10;

export interface ThreatFrame {
  readonly sharks: readonly Shark[];
  readonly kraken: Kraken | null;
  /** Instante (s) de llegada del kraken durante su aviso, o null. */
  readonly krakenArriveS: number | null;
  readonly ship: { readonly pos: V3; readonly quat: { x: number; y: number; z: number; w: number } } | null;
  readonly waterY: (x: number, z: number) => number;
  readonly renderTimeS: number;
  readonly simTimeS: number;
}

export interface ThreatViewStats {
  readonly sharks: number;
  readonly sharkJumps: number;
  readonly tentaclesUp: number;
  readonly tentaclesDrawn: number;
  readonly eyeVisible: boolean;
  readonly bubbles: number;
}

/** Puntos del tentáculo en coordenadas locales del barco (función pura, probada). null si está oculto. */
export function tentaclePoints(t: Tentacle, timeS: number): V3[] | null {
  if (t.state === 'hidden') return null;
  const half = hullHalfWidthAt(SHIP_SHAPE.deckY, t.z);
  const sea = TUNING.ship.draftM - 0.3;
  const rail = SHIP_SHAPE.deckY + TUNING.deck.railHeightM;
  const side = t.side;
  const wob = Math.sin(timeS * 3.1 + t.id * 1.7) * 0.12;
  if (t.state === 'dead') {
    // Muerto: se hunde en la tinta, sin alzarse.
    return [
      { x: side * (half + 0.3), y: sea - 0.2, z: t.z },
      { x: side * (half + 1.2), y: sea - 0.5, z: t.z + wob },
      { x: side * (half + 2.0), y: sea - 0.9, z: t.z - wob },
    ];
  }
  if (t.state === 'warn') {
    // Aviso: se alza fuera de la borda y la punta se enrosca sobre la barandilla (1,2 s).
    const e = easeOut(clamp01((TUNING.kraken.warnS - t.timerS) / TUNING.kraken.warnS));
    return [
      { x: side * (half + 0.3), y: sea, z: t.z },
      { x: side * (half + 0.9), y: lerp(sea, rail + 0.9, e) * 0.6 + sea * 0.4, z: t.z + wob },
      { x: side * (half + 0.6), y: lerp(sea, rail + 1.0, e), z: t.z - wob },
      { x: side * (half - 0.1), y: lerp(sea, rail + 0.4, e), z: t.z + 0.25 },
    ];
  }
  // retract: tras el golpe, la punta pega contra el casco (0,25 s) y luego baja al agua.
  const since = TUNING.kraken.retractS - t.timerS;
  const slam = since < 0.25;
  if (slam) {
    return [
      { x: side * (half + 0.3), y: sea, z: t.z },
      { x: side * (half + 0.7), y: sea + 0.6, z: t.z + wob },
      { x: side * (half + 0.05), y: sea + 0.5, z: t.z - wob },
      { x: side * (half - 0.05), y: sea + 0.3, z: t.z },
    ];
  }
  const back = clamp01((since - 0.25) / Math.max(0.01, TUNING.kraken.retractS - 0.25));
  return [
    { x: side * (half + 0.3), y: sea, z: t.z },
    { x: side * (half + 0.8), y: lerp(sea + 0.3, sea - 0.2, back), z: t.z + wob },
    { x: side * (half + 0.4), y: lerp(sea + 0.1, sea - 0.4, back), z: t.z - wob },
  ];
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
function easeOut(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

interface SharkSlot {
  readonly group: THREE.Group;
  readonly fin: THREE.Mesh;
  readonly body: THREE.Mesh;
  readonly shadow: THREE.Mesh;
}

/** Vistas de tiburón, kraken (tentáculos, ventosas, ojo) y burbujas del aviso. Pool fijo, sin crear objetos por frame. */
export class ThreatViews {
  private readonly scene: THREE.Scene;
  private readonly shipGroup: THREE.Object3D;
  private readonly sharkSlots: SharkSlot[] = [];
  private readonly tentacleMats: { body: THREE.MeshStandardMaterial; ink: THREE.MeshStandardMaterial };
  private readonly tentacleMeshes: THREE.Mesh[] = [];
  private readonly suckers: THREE.InstancedMesh;
  private readonly suckerMat: THREE.MeshStandardMaterial;
  private readonly eye: THREE.Group;
  private readonly bubbles: THREE.InstancedMesh;
  private readonly shadow: THREE.Mesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private stats: ThreatViewStats = { sharks: 0, sharkJumps: 0, tentaclesUp: 0, tentaclesDrawn: 0, eyeVisible: false, bubbles: 0 };

  constructor(scene: THREE.Scene, shipGroup: THREE.Object3D) {
    this.scene = scene;
    this.shipGroup = shipGroup;
    const finShape = new THREE.Shape();
    finShape.moveTo(-0.15, 0);
    finShape.quadraticCurveTo(0.05, 0.6, 0.0, 0.95);
    finShape.lineTo(0.15, 0);
    finShape.lineTo(-0.15, 0);
    const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.05, bevelEnabled: false });
    const finMat = new THREE.MeshStandardMaterial({ color: 0x2c343c, roughness: 0.6, metalness: 0 });
    const bodyGeo = new THREE.SphereGeometry(1, 12, 8);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3b4650, roughness: 0.6, metalness: 0 });
    const shadowGeo = new THREE.CircleGeometry(1.8, 20);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({ color: 0x001a24, transparent: true, opacity: 0.35, depthWrite: false });
    for (let i = 0; i < SHARK_CAP; i++) {
      const group = new THREE.Group();
      group.visible = false;
      const fin = new THREE.Mesh(finGeo, finMat);
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.scale.set(0.5, 0.45, 2.2);
      body.visible = false;
      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.position.y = 0.02;
      group.add(fin, body, shadow);
      scene.add(group);
      this.sharkSlots.push({ group, fin, body, shadow });
    }
    this.tentacleMats = {
      body: new THREE.MeshStandardMaterial({ color: 0x4b2360, roughness: 0.5, metalness: 0 }),
      ink: new THREE.MeshStandardMaterial({ color: 0x1a1020, roughness: 0.7, metalness: 0 }),
    };
    this.suckerMat = new THREE.MeshStandardMaterial({ color: 0xd9a6c9, roughness: 0.4, metalness: 0 });
    const tentacleCount = TUNING.kraken.tentacles;
    for (let i = 0; i < tentacleCount; i++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.tentacleMats.body);
      mesh.visible = false;
      shipGroup.add(mesh);
      this.tentacleMeshes.push(mesh);
    }
    const suckerGeo = new THREE.SphereGeometry(0.12, 6, 4);
    this.suckers = new THREE.InstancedMesh(suckerGeo, this.suckerMat, tentacleCount * SUCKERS_PER);
    this.suckers.count = 0;
    shipGroup.add(this.suckers);
    // Ojo gigante: esclerótica blanca con pupila que mira al barco.
    this.eye = new THREE.Group();
    const white = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), new THREE.MeshStandardMaterial({ color: 0xf2f0e6, roughness: 0.3 }));
    white.scale.set(1, 0.85, 1);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.8, 12, 8), new THREE.MeshStandardMaterial({ color: 0x0d0d10, roughness: 0.4 }));
    pupil.position.z = 1.9;
    this.eye.add(white, pupil);
    this.eye.visible = false;
    scene.add(this.eye);
    const bubbleGeo = new THREE.SphereGeometry(0.25, 6, 4);
    this.bubbles = new THREE.InstancedMesh(bubbleGeo, new THREE.MeshBasicMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.55, depthWrite: false }), BUBBLE_CAP);
    this.bubbles.count = 0;
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(1, 40),
      new THREE.MeshBasicMaterial({ color: 0x00141c, transparent: true, opacity: 0, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.visible = false;
    scene.add(this.shadow);
    scene.add(this.bubbles);
  }

  update(f: ThreatFrame): void {
    const ship = f.ship;
    let jumps = 0;
    // Tiburones: aleta sobre el agua y sombra; al embestir (cerca y cargando) el cuerpo salta parcialmente.
    for (let i = 0; i < this.sharkSlots.length; i++) {
      const slot = this.sharkSlots[i]!;
      const sh = f.sharks[i];
      if (!sh || sh.state === 'gone') {
        slot.group.visible = false;
        continue;
      }
      const y = f.waterY(sh.x, sh.z);
      let jump = 0;
      let heading = Math.atan2(sh.x - (ship?.pos.x ?? sh.x), sh.z - (ship?.pos.z ?? sh.z));
      if (ship) {
        const d = Math.hypot(ship.pos.x - sh.x, ship.pos.z - sh.z);
        if (sh.state === 'charging' && d < JUMP_NEAR_M) {
          jump = Math.sin(clamp01(1 - d / JUMP_NEAR_M) * Math.PI);
          jumps += jump > 0.05 ? 1 : 0;
        }
        heading = Math.atan2(ship.pos.x - sh.x, ship.pos.z - sh.z);
      }
      slot.group.visible = true;
      slot.group.position.set(sh.x, y, sh.z);
      slot.group.rotation.set(0, heading, 0);
      slot.fin.position.set(0, jump * 0.6 + (sh.state === 'fleeing' ? -0.2 : 0), 0.6);
      slot.fin.visible = true;
      slot.body.visible = jump > 0.05;
      slot.body.position.set(0, y - y + jump * 0.35, 0);
      slot.shadow.visible = jump < 0.5;
    }
    this.stats = { ...this.stats, sharks: f.sharks.filter((s) => s.state !== 'gone').length, sharkJumps: jumps };

    // Kraken: tentáculos en el marco local del barco (hijos de shipGroup).
    let up = 0;
    let drawn = 0;
    let slot = 0;
    const k = f.kraken;
    for (let i = 0; i < this.tentacleMeshes.length; i++) {
      const mesh = this.tentacleMeshes[i]!;
      const t = k?.tentacles[i];
      const pts = t ? tentaclePoints(t, f.renderTimeS) : null;
      if (t && (t.state === 'warn' || t.state === 'retract')) up += 1;
      if (!t || !pts) {
        mesh.visible = false;
        continue;
      }
      drawn += 1;
      mesh.visible = true;
      mesh.material = t.state === 'dead' ? this.tentacleMats.ink : this.tentacleMats.body;
      const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
      const next = new THREE.TubeGeometry(curve, TENTACLE_SEGMENTS, 0.16, 8, false);
      mesh.geometry.dispose();
      mesh.geometry = next;
      if (t.state !== 'dead') {
        for (let j = 0; j < SUCKERS_PER && slot < this.suckers.instanceMatrix.count; j++, slot++) {
          const u = 0.3 + (0.65 * j) / (SUCKERS_PER - 1);
          const pt = curve.getPointAt(u);
          this.p.copy(pt);
          this.s.set(1, 1, 1);
          this.q.identity();
          this.m.compose(this.p, this.q, this.s);
          this.suckers.setMatrixAt(slot, this.m);
        }
      }
    }
    this.suckers.count = slot;
    this.suckers.instanceMatrix.needsUpdate = true;

    // Ojo: asoma a EYE_DIST_M del barco mientras el kraken está en el agua.
    const eyeOn = !!k && !!ship && f.krakenArriveS === null;
    this.eye.visible = eyeOn;
    if (eyeOn && ship) {
      const a = EYE_ANGLE_RAD;
      const x = ship.pos.x + Math.cos(a) * EYE_DIST_M;
      const z = ship.pos.z + Math.sin(a) * EYE_DIST_M;
      this.eye.position.set(x, f.waterY(x, z) + 0.8 + Math.sin(f.renderTimeS * 0.9) * 0.1, z);
      this.eye.lookAt(ship.pos.x, ship.pos.y, ship.pos.z);
    }

    // Aviso (M10.4): sombra oscura que se acerca al barco durante los 20 s previos a la llegada, y burbujas grandes
    // repartidas sobre ella. Solo existe en esa ventana; la sim da krakenArriveS.
    let bubbles = 0;
    const warning = f.krakenArriveS !== null && !!ship;
    this.shadow.visible = warning;
    if (warning && ship && f.krakenArriveS !== null) {
      const start = f.krakenArriveS - TUNING.director.krakenWarnS;
      const p = clamp01((f.simTimeS - start) / TUNING.director.krakenWarnS);
      const d = lerp(36, 14, p);
      const cx = ship.pos.x + Math.cos(EYE_ANGLE_RAD) * d;
      const cz = ship.pos.z + Math.sin(EYE_ANGLE_RAD) * d;
      this.shadow.position.set(cx, f.waterY(cx, cz) + 0.5, cz);
      this.shadow.scale.set(SHADOW_R_M, SHADOW_R_M, 1);
      (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.25 + 0.6 * p;
      for (let i = 0; i < BUBBLE_CAP; i++) {
        const ang = hash01(i * 5) * Math.PI * 2;
        const r = Math.sqrt(hash01(i * 5 + 2)) * SHADOW_R_M;
        const x = cx + Math.cos(ang) * r;
        const z = cz + Math.sin(ang) * r;
        const phase = (f.renderTimeS * 0.4 + hash01(i * 5 + 1)) % 1;
        this.p.set(x, f.waterY(x, z) + phase * 2.5, z);
        this.s.setScalar(0.8 + hash01(i * 5 + 3) * 1.6);
        this.q.identity();
        this.m.compose(this.p, this.q, this.s);
        this.bubbles.setMatrixAt(i, this.m);
        bubbles += 1;
      }
    }
    this.bubbles.count = bubbles;
    this.bubbles.instanceMatrix.needsUpdate = true;

    this.stats = { sharks: this.stats.sharks, sharkJumps: jumps, tentaclesUp: up, tentaclesDrawn: drawn, eyeVisible: eyeOn, bubbles };
  }

  getStats(): ThreatViewStats {
    return this.stats;
  }

  dispose(): void {
    for (const m of this.tentacleMeshes) m.geometry.dispose();
    this.tentacleMats.body.dispose();
    this.tentacleMats.ink.dispose();
    this.suckerMat.dispose();
    for (const s of this.sharkSlots) this.scene.remove(s.group);
    this.scene.remove(this.eye);
    this.scene.remove(this.bubbles);
  }
}
