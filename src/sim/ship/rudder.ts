// Timón y rueda del barco (PLAN.md §2.3, M3.3). Módulo puro, sin three ni DOM.
// Decisión: el ángulo de la rueda es el ángulo del timón (sin retardo mecánico).

import { TUNING } from '../../shared/tuning';
import { clamp } from '../../shared/math';

const DEG_TO_RAD = Math.PI / 180;
const MAX_ANGLE_RAD = TUNING.rudder.maxAngleDeg * DEG_TO_RAD;
const WHEEL_RATE_RAD_PER_S = TUNING.rudder.wheelRateDegPerS * DEG_TO_RAD;

/** Estado de la rueda/timón. Ángulo en rad; el signo lo fija el par de guiñada (positivo ángulo → par positivo). */
export interface RudderState {
  readonly angleRad: number;
}

/** Estado inicial: timón a la vía (0 rad). */
export function createRudderState(): RudderState {
  return { angleRad: 0 };
}

/**
 * Avanza la rueda `dt` segundos. `steerDelta` en [-1, 1] es la velocidad de giro de la rueda
 * como fracción de `wheelRateDegPerS` (1 = girar a tope en sentido positivo, 0 = mantener la
 * posición, sin centrado automático). El ángulo queda limitado a ±maxAngle.
 * Entradas no finitas cuentan como 0.
 */
export function stepRudder(state: RudderState, steerDelta: number, dt: number, rateFactor = 1): RudderState {
  const cmd = Number.isFinite(steerDelta) ? clamp(steerDelta, -1, 1) : 0;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const next = state.angleRad + cmd * WHEEL_RATE_RAD_PER_S * rateFactor * step;
  return { angleRad: clamp(next, -MAX_ANGLE_RAD, MAX_ANGLE_RAD) };
}

/**
 * Par de guiñada (N·m) producido por el timón: T = gain · v_long² · sin(ángulo).
 * Con |v_long| < minSpeedMs el par es 0 (sin velocidad no gira). Simétrico en el ángulo.
 */
export function computeRudderTorque(input: { readonly rudderAngle: number; readonly longSpeed: number; readonly gainFactor?: number }): number {
  const { rudderAngle, longSpeed } = input;
  if (!(Math.abs(longSpeed) >= TUNING.rudder.minSpeedMs)) return 0;
  const angle = clamp(Number.isFinite(rudderAngle) ? rudderAngle : 0, -MAX_ANGLE_RAD, MAX_ANGLE_RAD);
  return TUNING.rudder.torqueGainNmPerM2S2 * (input.gainFactor ?? 1) * longSpeed * longSpeed * Math.sin(angle);
}

/** Límite del ángulo del timón (rad, ±). */
export const RUDDER_MAX_ANGLE_RAD = MAX_ANGLE_RAD;
