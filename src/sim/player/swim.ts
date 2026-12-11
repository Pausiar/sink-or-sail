// Nado del jugador en el mar (PLAN.md §1.7 y §2.5, M4.5). Módulo puro: sin Rapier ni DOM.
// Nadar = gravedad anulada, la flotabilidad mantiene la cabeza a TUNING.player.swimHeadAboveWaterM sobre el agua
// y la velocidad horizontal es la de nado. Se nada cuando los pies están por debajo de la superficie menos
// swimEntryDepthM. El rozamiento con el casco lo resuelve el controlador de personaje (character.ts).

import { TUNING } from '../../shared/tuning';
import type { Vec3 } from '../physics/buoyancy';

const P = TUNING.player;

/** Holgura (m) entre los pies y el lecho cuando el lecho sube por encima de la altura de nado (M9.6). */
export const SWIM_FLOOR_CLEARANCE_M = 0.05;

/**
 * Holgura (m) sobre el lecho para caminar por la arena de una isla fuera del agua (M9.6). Sin ella, al vadear hasta
 * una playa que sobresale del agua el jugador perdería el control horizontal (el modo `world` no camina en seco).
 */
export const SHORE_WALK_REACH_M = 0.3;

/** true si los pies descansan sobre el lecho (vadeo o playa): el jugador conserva el control horizontal. */
export function isOnFloor(feetY: number, floorY: number): boolean {
  return feetY <= floorY + SHORE_WALK_REACH_M;
}

/** true si los pies están lo bastante bajo la superficie para nadar. */
export function isSwimming(feetY: number, waterY: number): boolean {
  return feetY < waterY - P.swimEntryDepthM;
}

/** Altura de los pies con la cabeza a swimHeadAboveWaterM sobre el agua (m, mundo). */
export function swimFeetTargetY(waterY: number): number {
  return waterY + P.swimHeadAboveWaterM - P.capsuleHeightM;
}

/**
 * Velocidad de nado (m/s, mundo): horizontal = `wish` (ya escalada a la velocidad de nado) y vertical hacia la
 * altura objetivo de los pies con una ganancia proporcional (la flotabilidad).
 */
export function swimVelocity(feetY: number, waterY: number, wish: { x: number; z: number }, floorY = -Infinity): Vec3 {
  // Con el lecho más alto que la altura de nado (vadeo, M9.6): los pies se quedan sobre el lecho, no bajo él.
  const target = Math.max(swimFeetTargetY(waterY), floorY + SWIM_FLOOR_CLEARANCE_M);
  const vy = (target - feetY) * P.swimBuoyancyGainPerS;
  return { x: wish.x, y: vy, z: wish.z };
}
