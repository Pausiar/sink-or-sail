// Cámara de depuración (modo debugFly) y presets de posición.
// La matemática es pura (sin DOM y sin three en runtime) para poder testearla en Node.
import type { PerspectiveCamera } from 'three';
import { TUNING } from '../../shared/tuning';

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

/** Controla la PerspectiveCamera: modo debugFly, presets y mirada con ratón. */
export class CameraRig {
  private mode: CameraMode = 'game';
  private pos: Vec3 = { x: 0, y: 0, z: 0 };
  private angles: Angles = { yaw: 0, pitch: 0 };

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly flyAllowed: boolean,
  ) {}

  get currentMode(): CameraMode {
    return this.mode;
  }

  get position(): Readonly<Vec3> {
    return this.pos;
  }

  get orientation(): Readonly<Angles> {
    return this.angles;
  }

  /** Alterna debugFly (tecla F1). Si no está permitido, se queda en 'game'. */
  toggleDebugFly(): CameraMode {
    this.mode = this.flyAllowed && this.mode === 'game' ? 'debugFly' : 'game';
    return this.mode;
  }

  /** Coloca la cámara en un preset nombrado y la orienta hacia su punto de mira. */
  setPreset(name: CameraPresetName): void {
    const preset = CAMERA_PRESETS[name];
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
