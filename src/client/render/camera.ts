// Cámara del cliente: primera persona (pose = barco ∘ jugador, PLAN.md M4.3), vuelo de depuración (F1)
// y presets de posición. Sin DOM: three se usa solo como matemática (Vector3, Quaternion, Euler),
// así que todo se testea en Node.
import { Euler, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { TUNING } from '../../shared/tuning';
import { clamp, lerp, wrapAngle } from '../../shared/math';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Angles {
  /** Giro horizontal en radianes. Yaw 0 mira a +Z. */
  yaw: number;
  /** Inclinación en radianes. Positivo mira hacia arriba. */
  pitch: number;
}

/** Velocidad de vuelo normal en m/s (valor en TUNING.camera). */
export const DEBUG_FLY_SPEED = TUNING.camera.debugFlySpeedMs;
/** Velocidad de vuelo con Shift en m/s (valor en TUNING.camera). */
export const DEBUG_FLY_SPEED_FAST = TUNING.camera.debugFlySpeedFastMs;
/** Límite de pitch en grados (±) (valor en TUNING.camera). */
export const PITCH_LIMIT_DEG = TUNING.camera.pitchLimitDeg;
/** Radianes de giro por píxel de ratón con pointer lock (valor en TUNING.camera). */
export const MOUSE_LOOK_SENSITIVITY = TUNING.camera.mouseLookSensitivity;

const TAU = Math.PI * 2;
const PITCH_LIMIT = (PITCH_LIMIT_DEG * Math.PI) / 180;

export type CameraMode = 'game' | 'debugFly';
export type CameraPresetName = 'ocean-low' | 'ocean-high' | 'ship-side' | 'ship-deck' | 'ship-hold';

/**
 * Presets en coordenadas del mundo. En M2 el barco se queda en (x, z) = (0, 0) y solo cabecea
 * y oscila con las olas (quilla ≈ -1,7 con agua en 0), así que los presets del barco son fijos.
 * Cubierta en y ≈ 1,4; suelo de la bodega en y ≈ -0,5; borda de la bodega en y ≈ 1,4.
 */
export const CAMERA_PRESETS: Record<CameraPresetName, { position: Vec3; lookAt: Vec3 }> = {
  'ocean-low': { position: { x: 0, y: 3, z: 0 }, lookAt: { x: 0, y: 3, z: 1 } },
  'ocean-high': { position: { x: 0, y: 60, z: -80 }, lookAt: { x: 0, y: 0, z: 0 } },
  // Lateral, a babor-estribor: 14 m del barco y 3 m sobre el agua.
  'ship-side': { position: { x: 14, y: 3, z: 0 }, lookAt: { x: 0, y: 0.5, z: 0 } },
  // Sobre la cubierta, desde popa, mirando a proa.
  'ship-deck': { position: { x: 0, y: 3.5, z: -5.4 }, lookAt: { x: 0, y: 2.3, z: 8 } },
  // Dentro de la bodega, junto a popa, mirando a proa.
  'ship-hold': { position: { x: 0.9, y: 0.2, z: -3.8 }, lookAt: { x: -0.3, y: 0.1, z: 3 } },
};

/** Ejes de vuelo pulsados: forward/right/up en [-1, 1] y si va con Shift. */
export interface FlyAxes {
  forward: number;
  right: number;
  up: number;
  fast: boolean;
}

/** Limita el pitch a ±PITCH_LIMIT_DEG. */
export function clampPitch(pitch: number): number {
  return Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, pitch));
}

/** Normaliza el yaw al rango [-π, π). */
export function wrapYaw(yaw: number): number {
  return yaw - TAU * Math.floor((yaw + Math.PI) / TAU);
}

/** Vector unitario de mirada para un yaw y pitch dados. */
export function lookDirection(angles: Angles): Vec3 {
  const cp = Math.cos(angles.pitch);
  return {
    x: Math.sin(angles.yaw) * cp,
    y: Math.sin(angles.pitch),
    z: Math.cos(angles.yaw) * cp,
  };
}

/** Vector unitario hacia la derecha de la cámara (siempre horizontal). */
export function rightVector(yaw: number): Vec3 {
  return { x: -Math.cos(yaw), y: 0, z: Math.sin(yaw) };
}

/** Yaw y pitch necesarios para mirar de `from` hacia `to`. Inverso de lookDirection. */
export function anglesToward(from: Vec3, to: Vec3): Angles {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (len === 0) return { yaw: 0, pitch: 0 };
  return { yaw: Math.atan2(dx, dz), pitch: Math.asin(dy / len) };
}

/** Traduce el conjunto de códigos de tecla (event.code) en ejes de vuelo. */
export function flyAxesFromKeys(keys: ReadonlySet<string>): FlyAxes {
  const on = (code: string): number => (keys.has(code) ? 1 : 0);
  return {
    forward: on('KeyW') - on('KeyS'),
    right: on('KeyD') - on('KeyA'),
    up: on('KeyE') - on('KeyQ'),
    fast: keys.has('ShiftLeft') || keys.has('ShiftRight'),
  };
}

/** Integra un paso de vuelo: W/S a lo largo de la mirada, A/D lateral, E/Q vertical. */
export function integrateFly(pos: Vec3, angles: Angles, axes: FlyAxes, dt: number): Vec3 {
  let f = axes.forward;
  let r = axes.right;
  let u = axes.up;
  // Evita ir más rápido en diagonal.
  const n = Math.hypot(f, r, u);
  if (n > 1) {
    f /= n;
    r /= n;
    u /= n;
  }
  const speed = axes.fast ? DEBUG_FLY_SPEED_FAST : DEBUG_FLY_SPEED;
  const step = speed * dt;
  const fwd = lookDirection(angles);
  const rt = rightVector(angles.yaw);
  return {
    x: pos.x + (fwd.x * f + rt.x * r) * step,
    y: pos.y + (fwd.y * f + u) * step,
    z: pos.z + (fwd.z * f + rt.z * r) * step,
  };
}

/** Decide si el modo debugFly está permitido: solo en DEV o con VITE_TEST='1'. */
export function isDebugFlyAllowed(env: { DEV?: boolean; VITE_TEST?: string }): boolean {
  return env.DEV === true || env.VITE_TEST === '1';
}

/** Vista del jugador a pie en un instante: pies en local al barco (m), giro (rad) y recorrido horizontal acumulado (m). */
export interface PlayerView {
  /** Pies: locales al barco con frame 'deck' (o ausente), del mundo con frame 'world' (M4.5). */
  feet: Vec3;
  yaw: number;
  pitch: number;
  walkedM: number;
  /** Mundo de la vista. Ausente equivale a 'deck'. */
  frame?: 'deck' | 'world';
}

/**
 * Interpola dos vistas consecutivas (tick previo y actual) con el mismo alpha que la pose del barco.
 * Nunca mezcla un tick con otro distinto: el llamador pasa siempre (previo, actual, alpha).
 */
export function lerpPlayerView(prev: PlayerView, curr: PlayerView, alpha: number): PlayerView {
  const a = clamp(alpha, 0, 1);
  // Entre dos marcos distintos (salto por la borda, subida a cubierta) no se mezclan coordenadas: se usa el tick actual.
  if ((prev.frame ?? 'deck') !== (curr.frame ?? 'deck')) return { ...curr };
  return {
    frame: curr.frame,
    feet: {
      x: lerp(prev.feet.x, curr.feet.x, a),
      y: lerp(prev.feet.y, curr.feet.y, a),
      z: lerp(prev.feet.z, curr.feet.z, a),
    },
    // El giro va por el camino corto (sin saltos al cruzar ±π).
    yaw: wrapYaw(prev.yaw + wrapAngle(curr.yaw - prev.yaw) * a),
    pitch: lerp(prev.pitch, curr.pitch, a),
    walkedM: lerp(prev.walkedM, curr.walkedM, a),
  };
}

/** Desplazamiento vertical de la cabeza (m) según el recorrido: un ciclo por zancada (TUNING.camera). */
export function headBobOffsetM(walkedM: number): number {
  return TUNING.camera.headBobM * Math.sin((TAU * walkedM) / TUNING.camera.headBobStrideM);
}

/**
 * Pose de cámara del jugador en el mar (M4.5): pies en coordenadas del mundo, sin barco y sin balanceo. Los ojos
 * están a la altura de ojos sobre los pies; la mirada usa yaw y pitch del mundo.
 */
export function worldPersonPose(view: PlayerView, out: ViewPose): void {
  out.position.set(view.feet.x, view.feet.y + TUNING.player.eyeHeightM, view.feet.z);
  out.quaternion.setFromEuler(new Euler(view.pitch, view.yaw + Math.PI, 0, 'YXZ'));
}

/** Pose de cámara escrita en `position` y `quaternion` (objetos que el llamador reutiliza). */
export interface ViewPose {
  position: Vector3;
  quaternion: Quaternion;
}

/**
 * Pose de la cámara en primera persona = pose del barco ∘ vista local del jugador (PLAN.md M4.3).
 * - Posición: ojos = pies locales + altura de ojos + balanceo de cabeza, pasados a mundo con la pose completa del barco.
 * - Orientación: el roll del barco se aplica al `rollFactor` (50 %); yaw y pitch del jugador tal cual.
 * `ship` debe ser la pose del barco interpolada con el mismo alpha que `view`.
 */
export function firstPersonPose(
  ship: { readonly position: Vector3; readonly quaternion: Quaternion },
  view: PlayerView,
  out: ViewPose,
  rollFactor: number = TUNING.camera.rollFactor,
): void {
  const eyeY = view.feet.y + TUNING.player.eyeHeightM + headBobOffsetM(view.walkedM);
  out.position.set(view.feet.x, eyeY, view.feet.z).applyQuaternion(ship.quaternion).add(ship.position);
  // Euler 'YXZ' del barco: x = cabeceo, y = rumbo, z = balanceo alrededor de su eje longitudinal (proa = +z).
  const e = new Euler().setFromQuaternion(ship.quaternion, 'YXZ');
  const rolledShip = new Quaternion().setFromEuler(new Euler(e.x, e.y, e.z * rollFactor, 'YXZ'));
  // Vista local: la cámara de three mira a -Z, así que el yaw 0 necesita π para mirar a proa (+z).
  const viewQ = new Quaternion().setFromEuler(new Euler(view.pitch, view.yaw + Math.PI, 0, 'YXZ'));
  out.quaternion.copy(rolledShip).multiply(viewQ);
}

/** Ángulos máximos de la sacudida por trauma (rad) con trauma 1: cabeceo, guiñada y balanceo. */
export const SHAKE_MAX_RAD = { pitch: 0.03, yaw: 0.03, roll: 0.05 } as const;

/**
 * Sacudida por trauma (M8.4, solo vista): cada golpe suma trauma y el trauma decae con el tiempo real de render.
 * El desplazamiento es trauma² por una oscilación determinista del reloj de render (nada de azar).
 */
export class TraumaShake {
  private trauma = 0;
  /** Intensidad de la sacudida (0 a 1, ajuste de M13.3). 0 la apaga; el trauma sigue contando. */
  private strength = 1;

  setStrength(fraction: number): void {
    this.strength = Math.min(1, Math.max(0, fraction));
  }

  /** Suma trauma (0..1, acotado). */
  add(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Decae el trauma `dtS` segundos (TUNING.combat.traumaDecayPerS). */
  update(dtS: number): void {
    this.trauma = Math.max(0, this.trauma - TUNING.combat.traumaDecayPerS * dtS);
  }

  get level(): number {
    return this.trauma;
  }

  /** Ángulos de la sacudida (rad) en el reloj de render `timeS`. */
  offsets(timeS: number): { pitch: number; yaw: number; roll: number } {
    const k = this.trauma * this.trauma * this.strength;
    return {
      pitch: k * SHAKE_MAX_RAD.pitch * Math.sin(timeS * 47.1),
      yaw: k * SHAKE_MAX_RAD.yaw * Math.sin(timeS * 39.3 + 1.7),
      roll: k * SHAKE_MAX_RAD.roll * Math.sin(timeS * 31.7 + 0.4),
    };
  }
}

/** Controla la PerspectiveCamera: primera persona, modo debugFly, presets y mirada con ratón. */
export class CameraRig {
  private mode: CameraMode = 'game';
  /** true tras setPreset: la cámara queda fija en el preset (capturas) hasta que se alterna F1. */
  private pinned = false;
  private pos: Vec3 = { x: 0, y: 0, z: 0 };
  private angles: Angles = { yaw: 0, pitch: 0 };

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly flyAllowed: boolean,
  ) {}

  get currentMode(): CameraMode {
    return this.mode;
  }

  /** true si la cámara está fijada en un preset y no sigue al jugador. */
  get isPinned(): boolean {
    return this.pinned;
  }

  get position(): Readonly<Vec3> {
    return this.pos;
  }

  get orientation(): Readonly<Angles> {
    return this.angles;
  }

  /** Alterna debugFly (tecla F1). Si no está permitido, se queda en 'game'. Al alternar se libera el preset. */
  toggleDebugFly(): CameraMode {
    this.mode = this.flyAllowed && this.mode === 'game' ? 'debugFly' : 'game';
    this.pinned = false;
    return this.mode;
  }

  /** Aplica la pose de primera persona del frame. No hace nada en debugFly ni con un preset fijado. */
  applyFirstPerson(position: Vector3, quaternion: Quaternion, extra?: { pitch: number; yaw: number; roll: number }): void {
    if (this.mode !== 'game' || this.pinned) return;
    this.camera.position.copy(position);
    if (extra) {
      // Sacudida y traspié (M8.4): giros pequeños en el marco de la cámara, después de la pose de primera persona.
      const e = new Euler(extra.pitch, extra.yaw, extra.roll, 'YXZ');
      this.camera.quaternion.copy(quaternion).multiply(new Quaternion().setFromEuler(e));
    } else {
      this.camera.quaternion.copy(quaternion);
    }
  }

  /** Coloca la cámara en un preset nombrado y la orienta hacia su punto de mira. Fija la cámara (no sigue al jugador). */
  setPreset(name: CameraPresetName): void {
    const preset = CAMERA_PRESETS[name];
    this.pinned = true;
    this.pos = { ...preset.position };
    const a = anglesToward(preset.position, preset.lookAt);
    this.angles = { yaw: wrapYaw(a.yaw), pitch: clampPitch(a.pitch) };
    this.apply();
  }

  /** Mirada con ratón: solo tiene efecto en debugFly. dx/dy en píxeles. */
  look(dx: number, dy: number): void {
    if (this.mode !== 'debugFly') return;
    this.angles = {
      yaw: wrapYaw(this.angles.yaw - dx * MOUSE_LOOK_SENSITIVITY),
      pitch: clampPitch(this.angles.pitch - dy * MOUSE_LOOK_SENSITIVITY),
    };
    this.apply();
  }

  /** Avanza el vuelo dt segundos según las teclas pulsadas. Solo en debugFly. */
  update(dt: number, keys: ReadonlySet<string>): void {
    if (this.mode !== 'debugFly') return;
    this.pos = integrateFly(this.pos, this.angles, flyAxesFromKeys(keys), dt);
    this.apply();
  }

  private apply(): void {
    this.camera.position.set(this.pos.x, this.pos.y, this.pos.z);
    // Con yaw 0 la cámara de three (que mira a -Z) debe girar π para mirar a +Z.
    this.camera.rotation.set(this.angles.pitch, this.angles.yaw + Math.PI, 0, 'YXZ');
  }
}
