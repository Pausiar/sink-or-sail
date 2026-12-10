// Chorros de agua por los agujeros bajo la línea de flotación (solo cliente, M6.6).
// Por cada agujero bajo la flotación: un cilindro translúcido que entra en la bodega (fuerza ∝ tamaño y ∝ presión)
// más gotas instanciadas; y espuma en la superficie exterior, justo encima del agujero (el agua entra y salpica).
// Presión = profundidad bajo la superficie exterior (la misma altura de mar que el océano). Coordenadas de MUNDO.
// Los agujeros sobre la flotación no tienen chorro (sí salpicadura al abrirse, ver splash.ts).
import * as THREE from 'three';
import type { HoleState } from '../../../sim/core/state';
import { hullHalfWidthAt, SHIP_SHAPE } from '../../../sim/ship/shipShape';
import { TUNING } from '../../../shared/tuning';
import { clientHash01, HOLE_LOOK, holeRadiusM, slotWorldOutward, slotWorldPoint } from '../views/holeView';

/** Constantes visuales de los chorros (no son números de juego). */
export const JET_LOOK = {
  /** Gotas simultáneas como máximo (un InstancedMesh). */
  maxDrops: 240,
  /** Profundidad mínima bajo el mar para que entre agua (m). */
  minDepthM: 0.05,
  /** Longitud máxima del cilindro de entrada (m) y longitud por velocidad (s). */
  maxLenM: 1.4,
  lenPerSpeedS: 0.22,
  /** Radio del cilindro respecto al radio circular del agujero. */
  radiusFactor: 0.7,
  /** Gotas por segundo = dropsPerAreaSpeed · área (m²) · velocidad (m/s); espuma igual con su constante. */
  dropsPerAreaSpeed: 70,
  foamPerAreaSpeed: 90,
  /** Vida de las gotas de entrada y de la espuma (s). */
  inflowLifeS: 0.2,
  foamLifeS: 0.7,
  /** Separación de la espuma respecto al costado, hacia fuera (m). */
  foamOffsetM: 0.2,
  /** Tamaño de cada gota de entrada y de cada mota de espuma (m), y paso máximo de integración (s). */
  dropSizeM: 0.03,
  foamSizeM: 0.06,
  maxStepS: 0.1,
  /** Velocidad de entrada respecto a la de caída libre con la profundidad. */
  speedScale: 1,
  tubeColor: '#9fd8e6',
  tubeOpacity: 0.35,
  dropColor: '#e4f6fc',
} as const;

const GRAVITY_MS2 = -TUNING.gravityY;
const UP = new THREE.Vector3(0, 1, 0);

/** Entrada del frame: grupo del barco (pose interpolada), agujeros, reloj de render y altura del mar. */
export interface JetFrame {
  readonly group: THREE.Object3D;
  readonly holes: readonly HoleState[];
  readonly nowS: number;
  /** Altura del mar (m) en (x, z) del mundo, con el mismo tiempo y viento que el océano. */
  readonly waterY: (x: number, z: number) => number;
}

/** Tipo de gota: de entrada (se pierde en la bodega) o de espuma (cae al mar). */
const KIND_INFLOW = 0;
const KIND_FOAM = 1;

/** Chorros y espuma de los agujeros bajo la flotación. El grupo va en la escena (coordenadas de mundo). */
export class WaterJets {
  readonly group: THREE.Group;
  private readonly tubes = new Map<number, THREE.Mesh>();
  private readonly tubeGeo: THREE.CylinderGeometry;
  private readonly tubeMat: THREE.MeshStandardMaterial;
  private readonly drops: THREE.InstancedMesh;
  private readonly px = new Float32Array(JET_LOOK.maxDrops);
  private readonly py = new Float32Array(JET_LOOK.maxDrops);
  private readonly pz = new Float32Array(JET_LOOK.maxDrops);
  private readonly vx = new Float32Array(JET_LOOK.maxDrops);
  private readonly vy = new Float32Array(JET_LOOK.maxDrops);
  private readonly vz = new Float32Array(JET_LOOK.maxDrops);
  private readonly age = new Float32Array(JET_LOOK.maxDrops);
  private readonly life = new Float32Array(JET_LOOK.maxDrops);
  private readonly kind = new Uint8Array(JET_LOOK.maxDrops);
  private readonly alive = new Uint8Array(JET_LOOK.maxDrops);
  private cursor = 0;
  private spawned = 0;
  /** Acumulador de gotas por agujero y tipo (clave = slotId·2 + tipo). */
  private readonly acc = new Map<number, number>();
  private lastNow: number | null = null;
  private readonly tmpP = new THREE.Vector3();
  private readonly tmpN = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpS = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpSide = new THREE.Vector3();
  private readonly zeroScale = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'waterJets';
    this.tubeGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    this.tubeMat = new THREE.MeshStandardMaterial({
      color: JET_LOOK.tubeColor,
      transparent: true,
      opacity: JET_LOOK.tubeOpacity,
      roughness: 0.15,
      metalness: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const dropGeo = new THREE.BoxGeometry(1, 1, 1);
    const dropMat = new THREE.MeshBasicMaterial({ color: JET_LOOK.dropColor });
    this.drops = new THREE.InstancedMesh(dropGeo, dropMat, JET_LOOK.maxDrops);
    this.drops.name = 'waterDrops';
    this.drops.frustumCulled = false;
    this.drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < JET_LOOK.maxDrops; i++) this.drops.setMatrixAt(i, this.zeroScale);
    this.group.add(this.drops);
  }

  /** Avanza las gotas y actualiza los cilindros de entrada. Llamar una vez por frame, tras la pose del barco. */
  update(f: JetFrame): void {
    const dt = this.lastNow === null ? 0 : Math.min(JET_LOOK.maxStepS, Math.max(0, f.nowS - this.lastNow));
    this.lastNow = f.nowS;
    this.integrate(dt, f.waterY);
    const seen = new Set<number>();
    for (const h of f.holes) {
      const slot = SHIP_SHAPE.holeSlots[h.slotId];
      if (!slot || !slot.belowWaterline) continue;
      seen.add(h.slotId);
      this.emitFromHole(h, slot, f, dt);
    }
    for (const [id, tube] of this.tubes) {
      if (!seen.has(id)) tube.visible = false;
    }
    this.flushDrops();
  }

  private emitFromHole(h: HoleState, slot: (typeof SHIP_SHAPE.holeSlots)[number], f: JetFrame, dt: number): void {
    const P = slotWorldPoint(slot, f.group, this.tmpP);
    const Nout = slotWorldOutward(slot, f.group, this.tmpN);
    const depth = f.waterY(P.x, P.z) - P.y;
    const tube = this.tubeFor(h.slotId);
    if (depth < JET_LOOK.minDepthM) {
      tube.visible = false;
      this.acc.delete(h.slotId * 2);
      this.acc.delete(h.slotId * 2 + 1);
      return;
    }
    // Presión ∝ profundidad: velocidad de caída libre desde esa altura (v = √(2·g·d)).
    const v = Math.sqrt(2 * GRAVITY_MS2 * depth) * JET_LOOK.speedScale;
    const area = HOLE_LOOK.areaM2[h.size];
    const In = this.tmpDir.copy(Nout).negate();

    // Cilindro de entrada: radio ∝ tamaño, longitud ∝ velocidad (presión). Va hacia dentro del casco.
    const radius = holeRadiusM(h.size) * JET_LOOK.radiusFactor;
    const length = Math.min(JET_LOOK.maxLenM, v * JET_LOOK.lenPerSpeedS);
    // Posición, orientación y escala por propiedades (no por `matrix`: con matrixAutoUpdate desactivado la matriz de mundo no se recalcula).
    this.tmpQ.setFromUnitVectors(UP, In);
    tube.position.copy(P).addScaledVector(In, length / 2);
    tube.quaternion.copy(this.tmpQ);
    tube.scale.set(radius, length, radius);
    tube.visible = true;

    // Gotas de entrada (desde el agujero hacia dentro) y espuma (sobre la superficie exterior).
    const inflowRate = JET_LOOK.dropsPerAreaSpeed * area * v;
    const foamRate = JET_LOOK.foamPerAreaSpeed * area * v;
    const kIn = h.slotId * 2;
    const kFoam = h.slotId * 2 + 1;
    const nIn = this.takeCount(kIn, inflowRate * dt);
    for (let i = 0; i < nIn; i++) {
      const s = this.spawned++;
      const j = (k: number): number => (clientHash01(s, k) - 0.5) * 0.6;
      this.spawn(
        P.x + In.x * 0.02,
        P.y + In.y * 0.02,
        P.z + In.z * 0.02,
        In.x * v * 0.8 + j(1),
        In.y * v * 0.8 + j(2),
        In.z * v * 0.8 + j(3),
        JET_LOOK.inflowLifeS * (0.7 + 0.6 * clientHash01(s, 4)),
        KIND_INFLOW,
      );
    }
    // Espuma: en la línea de flotación del costado, a la altura en z del agujero. La superficie justo encima del
    // agujero cae dentro de la silueta del casco y no se vería desde fuera.
    const side = Math.sign(slot.position.x) || 1;
    const A = this.tmpA.set(side * (hullHalfWidthAt(SHIP_SHAPE.draftM, slot.position.z) + JET_LOOK.foamOffsetM), SHIP_SHAPE.draftM, slot.position.z);
    A.applyQuaternion(f.group.quaternion).add(f.group.position);
    const surfY = f.waterY(A.x, A.z);
    const sideDir = this.tmpSide.set(side, 0, 0).applyQuaternion(f.group.quaternion);
    const nFoam = this.takeCount(kFoam, foamRate * dt);
    for (let i = 0; i < nFoam; i++) {
      const s = this.spawned++;
      const j = (k: number): number => (clientHash01(s, k) - 0.5) * 1.2;
      const r = 0.6 + 0.8 * clientHash01(s, 5);
      this.spawn(
        A.x,
        surfY + 0.02,
        A.z,
        sideDir.x * r + j(1),
        1.2 + 1.2 * clientHash01(s, 6),
        sideDir.z * r + j(3),
        JET_LOOK.foamLifeS * (0.7 + 0.6 * clientHash01(s, 7)),
        KIND_FOAM,
      );
    }
  }

  /** Cuenta de gotas a emitir este frame: se acumula la fracción sobrante por agujero y tipo. */
  private takeCount(key: number, amount: number): number {
    const total = (this.acc.get(key) ?? 0) + amount;
    const n = Math.floor(total);
    this.acc.set(key, total - n);
    return n;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, kind: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % JET_LOOK.maxDrops;
    this.px[i] = x;
    this.py[i] = y;
    this.pz[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    this.age[i] = 0;
    this.life[i] = life;
    this.kind[i] = kind;
    this.alive[i] = 1;
  }

  /** Mueve las gotas vivas. Las de espuma mueren al volver a la superficie; todas al cumplir su vida. */
  private integrate(dt: number, waterY: (x: number, z: number) => number): void {
    if (dt <= 0) return;
    for (let i = 0; i < JET_LOOK.maxDrops; i++) {
      if (!this.alive[i]) continue;
      this.age[i]! += dt;
      if (this.age[i]! >= this.life[i]!) {
        this.alive[i] = 0;
        continue;
      }
      this.vy[i] = this.vy[i]! - GRAVITY_MS2 * dt;
      this.px[i] = this.px[i]! + this.vx[i]! * dt;
      this.py[i] = this.py[i]! + this.vy[i]! * dt;
      this.pz[i] = this.pz[i]! + this.vz[i]! * dt;
      if (this.kind[i] === KIND_FOAM && this.py[i]! < waterY(this.px[i]!, this.pz[i]!)) this.alive[i] = 0;
    }
  }

  /** Escribe las matrices de las gotas (las muertas se escalan a cero). */
  private flushDrops(): void {
    for (let i = 0; i < JET_LOOK.maxDrops; i++) {
      if (this.alive[i]) {
        const size = this.kind[i] === KIND_FOAM ? JET_LOOK.foamSizeM : JET_LOOK.dropSizeM;
        this.tmpM.makeScale(size, size, size);
        this.tmpM.setPosition(this.px[i]!, this.py[i]!, this.pz[i]!);
        this.drops.setMatrixAt(i, this.tmpM);
      } else {
        this.drops.setMatrixAt(i, this.zeroScale);
      }
    }
    this.drops.instanceMatrix.needsUpdate = true;
  }

  private tubeFor(slotId: number): THREE.Mesh {
    let tube = this.tubes.get(slotId);
    if (!tube) {
      tube = new THREE.Mesh(this.tubeGeo, this.tubeMat);
      tube.name = `jet-${slotId}`;
      tube.frustumCulled = false;
      this.tubes.set(slotId, tube);
      this.group.add(tube);
    }
    return tube;
  }

  dispose(): void {
    this.tubeGeo.dispose();
    this.tubeMat.dispose();
    this.drops.geometry.dispose();
    (this.drops.material as THREE.Material).dispose();
    this.drops.dispose();
  }
}
