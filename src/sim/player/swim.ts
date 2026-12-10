// Nado del jugador en el mar (PLAN.md §1.7 y §2.5, M4.5). Módulo puro: sin Rapier ni DOM.
// Nadar = gravedad anulada, la flotabilidad mantiene la cabeza a TUNING.player.swimHeadAboveWaterM sobre el agua
// y la velocidad horizontal es la de nado. Se nada cuando los pies están por debajo de la superficie menos
// swimEntryDepthM. El rozamiento con el casco lo resuelve el controlador de personaje (character.ts).

import { TUNING } from '../../shared/tuning';
import type { Vec3 } from '../physics/buoyancy';

const P = TUNING.player;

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
export function swimVelocity(feetY: number, waterY: number, wish: { x: number; z: number }): Vec3 {
  const vy = (swimFeetTargetY(waterY) - feetY) * P.swimBuoyancyGainPerS;
  return { x: wish.x, y: vy, z: wish.z };
}
