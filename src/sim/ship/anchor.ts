import type { EventBase } from '../../shared/types';
import type { EventBus } from '../core/events';
import { TUNING } from '../../shared/tuning';

/** Fases del ancla. `raising` sigue tirando hasta llegar a `up`. */
export type AnchorPhase = 'up' | 'dropping' | 'down' | 'raising';

/** Estado del ancla (módulo puro, sin reloj de pared). */
export interface AnchorState {
  phase: AnchorPhase;
  /** Tiempo transcurrido en la fase actual (s). */
  timerS: number;
  /** Punto de anclaje en mundo (x, z), fijado al tocar fondo. */
  pointX: number;
  pointZ: number;
  /** true desde que toca fondo hasta llegar a `up`: solo entonces hay punto de anclaje. */
  anchored: boolean;
  /** true mientras dura un tirón de cuerda ya anunciado (evita repetir ShipJolt). */
  jolted: boolean;
}

/** Vector horizontal (x, z) en mundo. */
export interface AnchorVec {
  x: number;
  z: number;
}

/** Se emite al tocar fondo. */
export interface AnchorDroppedEvent extends EventBase {
  readonly type: 'AnchorDropped';
  x: number;
  z: number;
}

/** Se emite al tensar la cuerda con una aceleración ≥ el umbral (frenazo). */
export interface ShipJoltEvent extends EventBase {
  readonly type: 'ShipJolt';
  accel: number;
}

export type AnchorEvent = AnchorDroppedEvent | ShipJoltEvent;

/** Tolerancia de tiempo para cerrar una fase (s). Solo evita errores de coma flotante. */
const TIME_EPS_S = 1e-9;

export function createAnchorState(): AnchorState {
  return { phase: 'up', timerS: 0, pointX: 0, pointZ: 0, anchored: false, jolted: false };
}

/**
 * Alterna el ancla: `up` → bajar; `dropping` o `down` → subir.
 * Durante `raising` no hace nada (se espera a `up`).
 */
export function anchorToggle(state: AnchorState): void {
  switch (state.phase) {
    case 'up':
      state.phase = 'dropping';
      state.timerS = 0;
      break;
    case 'dropping':
    case 'down':
      state.phase = 'raising';
      state.timerS = 0;
      break;
    case 'raising':
      break;
  }
}

/**
 * Avanza el ancla `dt` segundos y devuelve la fuerza horizontal (N) que el ancla ejerce sobre el barco.
 * - Fuerza solo en `down` y `raising`, y solo si la distancia al punto supera la cuerda.
 * - Cuerda que solo tira: F = -(k·estiramiento + c·v_radial)·n, nunca empuja, acotada a `maxForceN`.
 * - Con `bus`, emite AnchorDropped al tocar fondo y ShipJolt al empezar un tirón fuerte.
 */
export function computeAnchorForce(
  state: AnchorState,
  shipPos: AnchorVec,
  shipVel: AnchorVec,
  dt: number,
  bus?: EventBus<AnchorEvent>,
  raiseTimeS: number = TUNING.anchor.raiseTimeS,
): AnchorVec {
  const t = TUNING.anchor;
  state.timerS += dt;

  // Tolerancia: sumar 1/60 s muchas veces no da exactamente el tiempo de fase.
  if (state.phase === 'dropping' && state.timerS >= t.dropTimeS - TIME_EPS_S) {
    state.phase = 'down';
    state.timerS = 0;
    state.pointX = shipPos.x;
    state.pointZ = shipPos.z;
    state.anchored = true;
    state.jolted = false;
    const dropped: Omit<AnchorDroppedEvent, 'seq'> = { type: 'AnchorDropped', x: shipPos.x, z: shipPos.z };
    bus?.emit(dropped);
  } else if (state.phase === 'raising' && state.timerS >= raiseTimeS - TIME_EPS_S) {
    state.phase = 'up';
    state.timerS = 0;
    state.anchored = false;
    state.jolted = false;
  }

  if (!state.anchored) return { x: 0, z: 0 };

  const dx = shipPos.x - state.pointX;
  const dz = shipPos.z - state.pointZ;
  const dist = Math.hypot(dx, dz);
  const stretch = dist - t.ropeLengthM;
  if (!(stretch > 0) || dist === 0) {
    state.jolted = false;
    return { x: 0, z: 0 };
  }

  const nx = dx / dist;
  const nz = dz / dist;
  const radialVel = shipVel.x * nx + shipVel.z * nz;
  // La cuerda solo tira: la magnitud nunca es negativa.
  const magnitude = Math.min(Math.max(0, t.stiffnessNPerM * stretch + t.dampingNsPerM * radialVel), t.maxForceN);
  const fx = -magnitude * nx;
  const fz = -magnitude * nz;

  const accel = magnitude / t.shipMassKg;
  if (bus && !state.jolted && accel >= t.joltAccelThresholdMs2) {
    state.jolted = true;
    const jolt: Omit<ShipJoltEvent, 'seq'> = { type: 'ShipJolt', accel };
    bus.emit(jolt);
  }
  return { x: fx, z: fz };
}
