// Inundación de la bodega por los agujeros del casco (PLAN.md §2.4, M6.2). Puro: sin Rapier, sin DOM.
// La entrada depende del tamaño del agujero y de si su ranura está bajo el agua real (altura de la ola en la
// ranura), de la tormenta y de si el barco está quieto. El agua suma masa al barco con floodMassFactor.

import { TUNING } from '../../shared/tuning';
import type { HoleSize, HullState, ShipPose } from '../core/state';
import { rotateByQuat, type Vec3 } from '../physics/buoyancy';
import { SHIP_SHAPE } from './shipShape';

const F = TUNING.flood;
const S = TUNING.ship;

/** Nivel de agua de la bodega para los umbrales jugables (§2.4). */
export type FloodLevel = 'dry' | 'ankle' | 'waist' | 'alarm';

/** Nivel de agua en `liters` (L): el umbral más alto alcanzado. */
export function floodLevel(liters: number): FloodLevel {
  if (liters >= F.alarmL) return 'alarm';
  if (liters >= F.waistL) return 'waist';
  if (liters >= F.ankleL) return 'ankle';
  return 'dry';
}

/** Masa que suma el agua de la bodega (kg): litros × densidad × floodMassFactor (PLAN.md Erratas, M2.4(d)). */
export function floodMassKg(liters: number): number {
  return liters * (S.waterDensityKgM3 / 1000) * S.floodMassFactor;
}

/**
 * Entrada de agua de un agujero (L/s). Bajo el agua: tabla completa. Sobre el agua: `aboveFraction` de la tabla
 * (salpicaduras), y 0 si el barco está quieto y sin tormenta. La tormenta multiplica todo.
 */
export function holeInflowLs(size: HoleSize, submerged: boolean, still: boolean, storm: boolean): number {
  const base = F.inflowLs[size];
  const stormMult = storm ? F.stormMult : 1;
  if (submerged) return base * stormMult;
  if (still && !storm) return 0;
  return base * F.aboveFraction * stormMult;
}

/** Posición de una ranura en coordenadas del mundo, con la pose actual del barco. */
export function slotWorldPos(ship: ShipPose, slotId: number): Vec3 {
  const slot = SHIP_SHAPE.holeSlots[slotId];
  if (!slot) throw new Error(`slotWorldPos: no hay ranura ${slotId}`);
  const r = rotateByQuat(ship.quat, slot.position);
  return { x: ship.pos.x + r.x, y: ship.pos.y + r.y, z: ship.pos.z + r.z };
}

/** Resultado de un paso de inundación: si cambió el agua y la masa total que debe tener el barco (kg). */
export interface FloodStep {
  readonly changed: boolean;
  readonly massKg: number;
}

/**
 * Avanza `dt` segundos la entrada de agua de todos los agujeros. `waterYAt` da la altura real del mar en (x, z)
 * (la misma que usa la física). Actualiza `hull.floodL` y marca el hundimiento al llegar a `sinkL`.
 */
export function stepFlooding(
  hull: HullState,
  ship: ShipPose,
  waterYAt: (x: number, z: number) => number,
  storm: boolean,
  timeS: number,
  dt: number,
): FloodStep {
  const before = hull.floodL;
  const speed = Math.hypot(ship.linvel.x, ship.linvel.y, ship.linvel.z);
  const still = speed < F.stillSpeedMs;
  let rateLs = 0;
  for (const h of hull.holes) {
    const p = slotWorldPos(ship, h.slotId);
    const submerged = waterYAt(p.x, p.z) > p.y;
    rateLs += holeInflowLs(h.size, submerged, still, storm);
  }
  if (rateLs > 0) hull.floodL += rateLs * dt;
  if (!hull.sinking && hull.floodL >= F.sinkL) {
    hull.sinking = true;
    hull.sinkStartS = timeS;
  }
  return { changed: hull.floodL !== before, massKg: floodMassKg(hull.floodL) };
}
