// Salpicaduras al chocar y al abrirse un agujero (solo cliente, M6.6). Gotas y anillos instanciados en coordenadas de
// MUNDO. Consume eventos de la sim (ShipContact, HoleOpened) y no toca el estado. Sin Math.random: cada gota sale de
// `clientHash01(contador, sal)`, un RNG propio del cliente que solo afecta a lo cosmético.
import * as THREE from 'three';
import type { ShipPose } from '../../../sim/core/state';
import { slotWorldPos } from '../../../sim/ship/flooding';
import type { SimEvent } from '../../../sim/simulation';
import { TUNING } from '../../../shared/tuning';
import { clientHash01 } from '../views/holeView';

/** Constantes visuales de la salpicadura (no son números de juego). */
export const SPLASH_LOOK = {
  maxDrops: 320,
  maxRings: 24,
  /** Velocidad normal mínima (m/s) para salpicar al rozar; por debajo no hay salpicadura. */
  minSpeedMs: 0.8,
  /** Velocidad que da la intensidad máxima. */
  fullSpeedMs: 4.5,
  /** Intervalo mínimo (s) entre salpicaduras del mismo objeto (ShipContact llega cada tick). */
  contactIntervalS: 0.25,
  /** Gotas por salpicadura: base + proporcional a la intensidad (0..1). */
  dropsBase: 10,
  dropsPerStrength: 40,
  dropLifeS: 0.9,
  dropSizeM: 0.04,
  /** Intensidad de la salpicadura al abrirse un agujero, por tamaño. */
  holeStrength: { small: 0.5, medium: 0.7, large: 1 },
  /** Anillos (onda) sobre el agua: vida y radio final (m). */
  ringLifeS: 0.9,
  ringMaxRadiusM: 2.4,
  ringMinStrength: 0.3,
  maxStepS: 0.1,
} as const;

const GRAVITY_MS2 = -TUNING.gravityY;

/** Salpicaduras del mar. `group` va en la escena (coordenadas de mundo). */
export class Splash {
  readonly group: THREE.Group;
  private readonly drops: THREE.InstancedMesh;
  private readonly rings: THREE.InstancedMesh;
  private readonly dropPos = new Float32Array(SPLASH_LOOK.maxDrops * 3);
  private readonly dropVel = new Float32Array(SPLASH_LOOK.maxDrops * 3);
  private readonly dropAge = new Float32Array(SPLASH_LOOK.maxDrops);
  private readonly dropLife = new Float32Array(SPLASH_LOOK.maxDrops);
  private readonly dropAlive = new Uint8Array(SPLASH_LOOK.maxDrops);
  private dropCursor = 0;
  private readonly ringPos = new Float32Array(SPLASH_LOOK.maxRings * 3);
  private readonly ringAge = new Float32Array(SPLASH_LOOK.maxRings);
  private readonly ringAlive = new Uint8Array(SPLASH_LOOK.maxRings);
  private ringCursor = 0;
  private spawnCounter = 0;
  private lastNow: number | null = null;
  /** Último instante (s de sim) en que cada objeto salpicó, para no repetir por tick. */
  private readonly lastContactS = new Map<number, number>();
  private readonly m = new THREE.Matrix4();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'splash';
    const dropMat = new THREE.MeshBasicMaterial({ color: '#e4f6fc', transparent: true, opacity: 0.9 });
    this.drops = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), dropMat, SPLASH_LOOK.maxDrops);
    this.drops.name = 'splashDrops';
    this.drops.frustumCulled = false;
    const ringMat = new THREE.MeshBasicMaterial({ color: '#d7f0f7', transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });
    this.rings = new THREE.InstancedMesh(new THREE.RingGeometry(0.85, 1, 28), ringMat, SPLASH_LOOK.maxRings);
    this.rings.name = 'splashRings';
    this.rings.frustumCulled = false;
    for (let i = 0; i < SPLASH_LOOK.maxDrops; i++) this.drops.setMatrixAt(i, this.zero);
    for (let i = 0; i < SPLASH_LOOK.maxRings; i++) this.rings.setMatrixAt(i, this.zero);
    this.group.add(this.drops, this.rings);
  }

  /**
   * Procesa los eventos de un tick de sim. `ship` es la pose del barco de ese tick (para ubicar la ranura abierta);
   * `timeS` es el tiempo de sim (s) y limita la frecuencia de ShipContact por objeto.
   */
  consume(events: readonly SimEvent[], ship: ShipPose | null, timeS: number): void {
    for (const e of events) {
      if (e.type === 'ShipContact') {
        const speed = Math.abs(Math.min(0, e.relVelNormal));
        if (speed < SPLASH_LOOK.minSpeedMs) continue;
        const last = this.lastContactS.get(e.objectHandle);
        if (last !== undefined && timeS - last < SPLASH_LOOK.contactIntervalS) continue;
        this.lastContactS.set(e.objectHandle, timeS);
        const strength = Math.min(1, speed / SPLASH_LOOK.fullSpeedMs);
        this.burst(e.point, e.normal, strength);
      } else if (e.type === 'HoleOpened' && ship) {
        const p = slotWorldPos(ship, e.slotId);
        this.burst(p, { x: 0, y: 1, z: 0 }, SPLASH_LOOK.holeStrength[e.size]);
      }
    }
  }

  /** Avanza gotas y anillos con el reloj de render (s). */
  update(nowS: number): void {
    const dt = this.lastNow === null ? 0 : Math.min(SPLASH_LOOK.maxStepS, Math.max(0, nowS - this.lastNow));
    this.lastNow = nowS;
    for (let i = 0; i < SPLASH_LOOK.maxDrops; i++) {
      if (!this.dropAlive[i]) {
        this.drops.setMatrixAt(i, this.zero);
        continue;
      }
      this.dropAge[i]! += dt;
      if (this.dropAge[i]! >= this.dropLife[i]!) {
        this.dropAlive[i] = 0;
        this.drops.setMatrixAt(i, this.zero);
        continue;
      }
      const o = i * 3;
      this.dropVel[o + 1] = this.dropVel[o + 1]! - GRAVITY_MS2 * dt;
      this.dropPos[o] = this.dropPos[o]! + this.dropVel[o]! * dt;
      this.dropPos[o + 1] = this.dropPos[o + 1]! + this.dropVel[o + 1]! * dt;
      this.dropPos[o + 2] = this.dropPos[o + 2]! + this.dropVel[o + 2]! * dt;
      this.m.makeScale(SPLASH_LOOK.dropSizeM, SPLASH_LOOK.dropSizeM, SPLASH_LOOK.dropSizeM);
      this.m.setPosition(this.dropPos[o]!, this.dropPos[o + 1]!, this.dropPos[o + 2]!);
      this.drops.setMatrixAt(i, this.m);
    }
    this.drops.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < SPLASH_LOOK.maxRings; i++) {
      if (!this.ringAlive[i]) {
        this.rings.setMatrixAt(i, this.zero);
        continue;
      }
      this.ringAge[i]! += dt;
      const t = this.ringAge[i]! / SPLASH_LOOK.ringLifeS;
      if (t >= 1) {
        this.ringAlive[i] = 0;
        this.rings.setMatrixAt(i, this.zero);
        continue;
      }
      const r = 0.2 + t * SPLASH_LOOK.ringMaxRadiusM;
      const o = i * 3;
      this.m.makeScale(r, 1, r);
      this.m.setPosition(this.ringPos[o]!, this.ringPos[o + 1]!, this.ringPos[o + 2]!);
      this.rings.setMatrixAt(i, this.m);
    }
    this.rings.instanceMatrix.needsUpdate = true;
  }

  /** Salpicadura de intensidad `strength` (0..1) en `point`, con la normal `normal` como dirección principal. */
  private burst(point: { x: number; y: number; z: number }, normal: { x: number; y: number; z: number }, strength: number): void {
    const count = Math.round(SPLASH_LOOK.dropsBase + SPLASH_LOOK.dropsPerStrength * strength);
    const n = new THREE.Vector3(normal.x, normal.y, normal.z);
    if (n.lengthSq() < 1e-12) n.set(0, 1, 0);
    n.normalize();
    for (let k = 0; k < count; k++) {
      const s = this.spawnCounter++;
      const j = (salt: number): number => clientHash01(s, salt) - 0.5;
      const speed = (2 + 4 * strength) * (0.6 + 0.8 * clientHash01(s, 9));
      const i = this.dropCursor;
      this.dropCursor = (this.dropCursor + 1) % SPLASH_LOOK.maxDrops;
      const o = i * 3;
      this.dropPos[o] = point.x;
      this.dropPos[o + 1] = point.y;
      this.dropPos[o + 2] = point.z;
      this.dropVel[o] = n.x * speed + j(1) * 2 * strength;
      this.dropVel[o + 1] = n.y * speed + (1 + 2 * strength) * (0.5 + clientHash01(s, 2));
      this.dropVel[o + 2] = n.z * speed + j(3) * 2 * strength;
      this.dropAge[i] = 0;
      this.dropLife[i] = SPLASH_LOOK.dropLifeS * (0.7 + 0.6 * clientHash01(s, 4));
      this.dropAlive[i] = 1;
    }
    if (strength >= SPLASH_LOOK.ringMinStrength) {
      const r = this.ringCursor;
      this.ringCursor = (this.ringCursor + 1) % SPLASH_LOOK.maxRings;
      // Anillo sobre el agua: se levanta 2 cm para no entrar en la superficie del mar.
      this.ringPos[r * 3] = point.x;
      this.ringPos[r * 3 + 1] = point.y + 0.02;
      this.ringPos[r * 3 + 2] = point.z;
      this.ringAge[r] = 0;
      this.ringAlive[r] = 1;
    }
  }

  dispose(): void {
    this.drops.geometry.dispose();
    (this.drops.material as THREE.Material).dispose();
    this.rings.geometry.dispose();
    (this.rings.material as THREE.Material).dispose();
    this.drops.dispose();
    this.rings.dispose();
  }
}
