// Manos en primera persona (PLAN.md M4.6). Primitivas: cajas redondeadas (mano) y cajas largas (antebrazo).
// - Se dibujan en una escena propia, en una segunda pasada con el búfer de profundidad limpio: ni barandillas ni
//   paredes las cortan, y nunca se ven atravesando la geometría del barco.
// - Se calculan directamente en coordenadas de cámara (x derecha, y arriba, -z delante): viajan con la cámara
//   sin retraso, y la cámara ya lleva la interpolación del barco y del jugador.
// - Puestos: en el timón, las manos agarran la caña (rotada con el ángulo de la rueda); en el mar, brazadas
//   procedurales por el reloj de render; a pie, un balanceo ligero coherente con el balanceo de cabeza.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { SHIP_SHAPE } from '../../../sim/ship/shipShape';
import { TUNING } from '../../../shared/tuning';
import { headBobOffsetM } from '../camera';
import type { SwingTiming } from '../../../sim/combat/weapons';

/** Constantes de aspecto de las manos (m, rad, Hz). Son de render; el diseño de los puestos vive en SHIP_SHAPE. */
export const HANDS_LOOK = {
  /** Mano: tamaño de la caja (ancho, grosor, largo) y radio de redondeo (m). */
  handSizeM: [0.1, 0.05, 0.12] as const,
  handRadiusM: 0.022,
  /** Antebrazo: grosor de la caja (m) y radio de redondeo (m). */
  forearmThicknessM: 0.07,
  forearmRadiusM: 0.025,
  /** Reposo: muñeca derecha en coordenadas de cámara (la izquierda es la imagen en x). Delante es −z. Con FOV vertical de 75° la muñeca debe quedar dentro del encuadre (≈22° bajo el eje). */
  idleWrist: { x: 0.22, y: -0.2, z: -0.5 },
  /** Reposo: codo respecto a la muñeca (la x se espeja en la mano izquierda). */
  idleElbowOffset: { x: 0.1, y: -0.3, z: 0.08 },
  /** Timón: distancia (m) de cada mano desde el poste a lo largo de la caña. */
  helmGripDistancesM: [0.3, 0.5] as const,
  /** Timón: codo respecto a la mano (x se espeja a la izquierda). */
  helmElbowOffset: { x: 0.12, y: -0.3, z: 0.08 },
  /** Nado: frecuencia de la brazada (Hz) y recorrido de la muñeca hacia delante y atrás (m). */
  swimStrokeHz: 0.9,
  swimReachM: 0.2,
  swimWrist: { x: 0.2, y: -0.3, z: -0.5 },
  /** A pie: vaivén lateral (m) por zancada y cuánto va a la zaga del balanceo de cabeza (fracción). */
  walkSwayM: 0.012,
  walkLagFraction: 0.6,
};

/** Modo de las manos: qué está haciendo el jugador. */
export type HandsMode = 'idle' | 'helm' | 'swim';

/** Estado que necesita la vista en el frame. */
export interface HandsFrame {
  readonly mode: HandsMode;
  /** Recorrido a pie acumulado (m): da fase al balanceo y al de cabeza. */
  readonly walkedM: number;
  /** Reloj de render (s): solo mueve las brazadas. Nunca azar ni reloj de sim. */
  readonly renderTimeS: number;
  /** Ángulo de la rueda (rad) del último tick. Solo se usa en modo 'helm'. */
  readonly rudderAngleRad: number;
  /** Golpe en curso (M8.4): ticks ya dados y tiempos del swing. Solo se anima a pie. null = sin golpe. */
  readonly swing?: { readonly k: number; readonly timing: SwingTiming } | null;
  /** Largo (m) del arma en la mano derecha; 0 = con las manos vacías (puños). */
  readonly weaponLengthM?: number;
}

/**
 * Posición del golpe en el brazo derecho, en −1 (brazo atrás, armado) … +1 (golpe adelante). Windup: ease-in hacia atrás;
 * active: rápido hacia adelante (ease-out) y termina en +1 con el impacto; recover: retorno lento (ease-in-out sinusal).
 * Usa las fases y los ticks de swingTiming (melee.ts).
 */
export function swingBlend(t: SwingTiming, k: number): number {
  if (k < 0) return 0;
  if (k < t.windupTicks) {
    const p = k / Math.max(1, t.windupTicks);
    return -(p * p);
  }
  const activeEnd = t.windupTicks + t.activeTicks;
  if (k < activeEnd) {
    const p = Math.min(1, (k - t.windupTicks) / Math.max(1, t.activeTicks - 1));
    return -1 + 2 * (1 - (1 - p) ** 3);
  }
  if (k < t.totalTicks) {
    const p = (k - activeEnd) / Math.max(1, t.recoverTicks);
    return 1 - (1 - Math.cos(Math.PI * p)) / 2;
  }
  return 0;
}

/** Vector en coordenadas de cámara. */
interface CamVec {
  x: number;
  y: number;
  z: number;
}

/** Punto de la caña del timón en coordenadas del barco, a `distM` del poste, con la caña girada `angleRad`. */
export function tillerPointLocal(angleRad: number, distM: number): CamVec {
  const r = SHIP_SHAPE.rudder;
  // Rotación alrededor de +y: el eje z de la caña (0, 0, 1) pasa a (sen, 0, cos).
  return { x: Math.sin(angleRad) * distM, y: r.y, z: r.z + Math.cos(angleRad) * distM };
}

/** Fase de la brazada (rad) para un brazo: el izquierdo va en contrafase al derecho. */
export function swimStrokePhase(renderTimeS: number, rightArm: boolean): number {
  const phase = 2 * Math.PI * HANDS_LOOK.swimStrokeHz * renderTimeS;
  return rightArm ? phase : phase + Math.PI;
}

/** Vaivén lateral (m) a pie: sigue la fase de zancada del balanceo de cabeza (TUNING.camera.headBobStrideM). */
export function walkSwayOffsetM(walkedM: number): number {
  return HANDS_LOOK.walkSwayM * Math.sin((2 * Math.PI * walkedM) / TUNING.camera.headBobStrideM);
}

/** Un brazo: mano y antebrazo, con sus cajas redondeadas. */
class Arm {
  readonly hand: THREE.Mesh;
  readonly forearm: THREE.Mesh;

  constructor(material: THREE.Material) {
    const [w, h, d] = HANDS_LOOK.handSizeM;
    this.hand = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, HANDS_LOOK.handRadiusM), material);
    // El antebrazo se escala en y (su longitud) a cada frame: la caja base mide 1 m de largo.
    const t = HANDS_LOOK.forearmThicknessM;
    this.forearm = new THREE.Mesh(new RoundedBoxGeometry(t, 1, t, 3, HANDS_LOOK.forearmRadiusM), material);
  }

  /** Coloca la muñeca y el codo (coordenadas de cámara). El antebrazo une codo y muñeca; la mano sigue su dirección. */
  place(wrist: CamVec, elbow: CamVec): void {
    const dir = new THREE.Vector3(wrist.x - elbow.x, wrist.y - elbow.y, wrist.z - elbow.z);
    const len = Math.max(dir.length(), 1e-6);
    dir.divideScalar(len);
    this.forearm.position.set((wrist.x + elbow.x) / 2, (wrist.y + elbow.y) / 2, (wrist.z + elbow.z) / 2);
    this.forearm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.forearm.scale.set(1, len, 1);
    // La mano va con su eje largo (z) a lo largo del antebrazo, centrada en la muñeca.
    this.hand.position.set(wrist.x, wrist.y, wrist.z);
    this.hand.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
  }

  dispose(): void {
    this.hand.geometry.dispose();
    this.forearm.geometry.dispose();
  }
}

/** Manos del jugador local. Una escena propia que el llamador dibuja tras limpiar la profundidad. */
export class PlayerHandsView {
  /** Escena de las manos: un grupo atado a la cámara (sus hijos van en coordenadas de cámara) y las luces. */
  readonly scene = new THREE.Scene();
  /** Grupo raíz: copia la pose de la cámara en cada `update`, sin retraso. */
  private readonly root = new THREE.Group();
  private readonly right: Arm;
  private readonly left: Arm;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  /** Arma en la mano derecha (M8.4): una caja alargada, sin modelo propio todavía. */
  private readonly weapon: THREE.Mesh;
  private readonly weaponMaterial: THREE.MeshStandardMaterial;
  private readonly gloveMaterial = new THREE.MeshStandardMaterial({ color: 0xf3f3f3, roughness: 0.9, metalness: 0 });
  private readonly sleeveMaterial = new THREE.MeshStandardMaterial({ color: 0xd0302b, roughness: 0.8, metalness: 0 });

  constructor() {
    this.material = new THREE.MeshStandardMaterial({ color: 0xd9a77e, roughness: 0.7, metalness: 0 });
    this.right = new Arm(this.material);
    this.left = new Arm(this.material);
    this.weaponMaterial = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.8, metalness: 0 });
    this.weapon = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1, 0.05), this.weaponMaterial);
    this.weapon.visible = false;
    this.root.add(this.right.hand, this.right.forearm, this.left.hand, this.left.forearm, this.weapon);
    this.scene.add(this.root);
    // Luces propias: la escena de manos no ve las del mundo.
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x404040, 1.6);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.2);
    this.sun.position.set(0.4, 1, 0.3);
    this.scene.add(this.hemi, this.sun);
  }

  /**
   * Cosmético de manos (M11.3): guantes blancos en las manos y mangas (rojas, sin rayas todavía) en los antebrazos.
   * El garfio de goma no tiene vista en primera persona. null = piel y sin mangas.
   */
  setHands(id: string | null): void {
    const hand = id === 'kitchenGloves' ? this.gloveMaterial : this.material;
    const fore = id === 'stripedSleeves' ? this.sleeveMaterial : this.material;
    for (const arm of [this.right, this.left]) {
      arm.hand.material = hand;
      arm.forearm.material = fore;
    }
  }

  /**
   * Coloca las manos para el frame. `camera` es la cámara ya posada; `ship` es el grupo del barco interpolado
   * (mismo alpha que la cámara). Las posiciones se escriben en coordenadas de cámara.
   */
  update(frame: HandsFrame, camera: THREE.Camera, ship: THREE.Object3D): void {
    // Las manos viven en coordenadas de cámara: el grupo raíz toma la pose de la cámara de este frame.
    this.root.position.copy(camera.position);
    this.root.quaternion.copy(camera.quaternion);
    this.weapon.visible = false;
    if (frame.mode === 'helm') this.placeHelm(frame.rudderAngleRad, camera, ship);
    else if (frame.mode === 'swim') this.placeSwim(frame.renderTimeS);
    else this.placeIdle(frame.walkedM, frame.swing ?? null, frame.weaponLengthM ?? 0);
  }

  private placeIdle(walkedM: number, swing: { k: number; timing: SwingTiming } | null, weaponLengthM: number): void {
    const w = HANDS_LOOK.idleWrist;
    const e = HANDS_LOOK.idleElbowOffset;
    // Balanceo a pie: vaivén lateral de la zancada y un retraso frente al balanceo de cabeza (las manos van a la zaga).
    const sway = walkSwayOffsetM(walkedM);
    const lag = -headBobOffsetM(walkedM) * HANDS_LOOK.walkLagFraction;
    // Golpe (M8.4): solo el brazo derecho; delante es −z, arriba +y.
    const v = swing ? swingBlend(swing.timing, swing.k) : 0;
    for (const [arm, s] of [
      [this.right, 1],
      [this.left, -1],
    ] as const) {
      const strike = s === 1 ? v : 0;
      const wrist = {
        x: s * w.x + sway - 0.04 * strike,
        y: w.y + lag - 0.1 * strike,
        z: w.z - 0.18 * strike,
      };
      const elbow = { x: wrist.x + s * e.x, y: wrist.y + e.y, z: wrist.z + e.z };
      arm.place(wrist, elbow);
      if (s === 1 && weaponLengthM > 0) this.placeWeapon(wrist, elbow, weaponLengthM);
    }
  }

  /** Arma en la mano derecha: sale de la muñeca en la dirección del antebrazo. */
  private placeWeapon(wrist: CamVec, elbow: CamVec, lengthM: number): void {
    const dir = new THREE.Vector3(wrist.x - elbow.x, wrist.y - elbow.y, wrist.z - elbow.z).normalize();
    const center = new THREE.Vector3(wrist.x, wrist.y, wrist.z).addScaledVector(dir, lengthM / 2 - 0.02);
    this.weapon.position.copy(center);
    this.weapon.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.weapon.scale.set(1, lengthM, 1);
    this.weapon.visible = true;
  }

  private placeSwim(renderTimeS: number): void {
    const w = HANDS_LOOK.swimWrist;
    const e = HANDS_LOOK.idleElbowOffset;
    for (const [arm, s, right] of [
      [this.right, 1, true],
      [this.left, -1, false],
    ] as const) {
      const phase = swimStrokePhase(renderTimeS, right);
      // La muñeca avanza y retrocede en z; al retroceder baja un poco (la brazada).
      const reach = HANDS_LOOK.swimReachM * Math.sin(phase);
      const wrist = { x: s * w.x, y: w.y - 0.5 * HANDS_LOOK.swimReachM * Math.max(0, -Math.sin(phase)), z: w.z + reach };
      const elbow = { x: wrist.x + s * e.x, y: wrist.y + e.y, z: wrist.z + e.z };
      arm.place(wrist, elbow);
    }
  }

  private placeHelm(rudderAngleRad: number, camera: THREE.Camera, ship: THREE.Object3D): void {
    const grips = HANDS_LOOK.helmGripDistancesM;
    const e = HANDS_LOOK.helmElbowOffset;
    const sides = [
      { arm: this.right, s: 1, dist: grips[0] },
      { arm: this.left, s: -1, dist: grips[1] },
    ] as const;
    for (const { arm, s, dist } of sides) {
      const wrist = shipPointToCamera(tillerPointLocal(rudderAngleRad, dist), camera, ship);
      const elbow = { x: wrist.x + s * e.x, y: wrist.y + e.y, z: wrist.z + e.z };
      arm.place(wrist, elbow);
    }
  }

  dispose(): void {
    this.right.dispose();
    this.left.dispose();
    this.material.dispose();
    this.weapon.geometry.dispose();
    this.weaponMaterial.dispose();
  }
}

/** Punto en coordenadas del barco → coordenadas de la cámara (la cámara mira a −z). */
function shipPointToCamera(p: CamVec, camera: THREE.Camera, ship: THREE.Object3D): CamVec {
  const world = new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(ship.quaternion).add(ship.position);
  const inCam = world.sub(camera.position).applyQuaternion(camera.quaternion.clone().invert());
  return { x: inCam.x, y: inCam.y, z: inCam.z };
}
