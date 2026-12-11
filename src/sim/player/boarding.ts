// Transferencia entre el mundo de cubierta y el mar (PLAN.md §1.7 y M4.5). Módulo puro: sin Rapier ni DOM.
// Una pose del jugador es la misma en los dos marcos: pasar de uno a otro es la pose del barco en el mismo tick.
// Convenio de yaw: 0 mira a +z del marco del jugador (local al barco en cubierta, mundo en el mar).

import { TUNING } from '../../shared/tuning';
import type { ShipPose } from '../core/state';
import { rotateByQuat, type Quat, type Vec3 } from '../physics/buoyancy';
import { SHIP_SHAPE, waterlineHalfBeamAt } from '../ship/shipShape';

const P = TUNING.player;
const HALF_LEN = SHIP_SHAPE.lengthM / 2;

/** Cuaternión conjugado (inverso para unitarios). */
function conjugate(q: Quat): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

/** Punto local del barco → mundo. */
export function shipToWorld(ship: ShipPose, p: Vec3): Vec3 {
  const r = rotateByQuat(ship.quat, p);
  return { x: r.x + ship.pos.x, y: r.y + ship.pos.y, z: r.z + ship.pos.z };
}

/** Punto del mundo → local del barco. */
export function worldToShip(ship: ShipPose, w: Vec3): Vec3 {
  return rotateByQuat(conjugate(ship.quat), { x: w.x - ship.pos.x, y: w.y - ship.pos.y, z: w.z - ship.pos.z });
}

/** Vector local del barco → mundo (sin traslación). */
export function shipDirToWorld(ship: ShipPose, v: Vec3): Vec3 {
  return rotateByQuat(ship.quat, v);
}

/** Vector del mundo → local del barco (sin traslación). */
export function worldDirToShip(ship: ShipPose, v: Vec3): Vec3 {
  return rotateByQuat(conjugate(ship.quat), v);
}

/** Mirada (yaw y pitch, rad) en un marco. */
export interface Look {
  readonly yaw: number;
  readonly pitch: number;
}

/**
 * Mirada del marco del barco → mirada en el mundo. Se convierte el vector de mirada entero (no solo el yaw): con el
 * barco escorado o cabeceando, la proyección horizontal no es inversa de sí misma, y así el giro no da saltos.
 */
export function lookToWorld(ship: ShipPose, look: Look): Look {
  const cp = Math.cos(look.pitch);
  const d = shipDirToWorld(ship, { x: Math.sin(look.yaw) * cp, y: Math.sin(look.pitch), z: Math.cos(look.yaw) * cp });
  return { yaw: Math.atan2(d.x, d.z), pitch: Math.asin(clampUnit(d.y / Math.hypot(d.x, d.y, d.z))) };
}

/** Mirada del mundo → mirada del marco del barco (inversa de lookToWorld). */
export function lookToShip(ship: ShipPose, look: Look): Look {
  const cp = Math.cos(look.pitch);
  const d = worldDirToShip(ship, { x: Math.sin(look.yaw) * cp, y: Math.sin(look.pitch), z: Math.cos(look.yaw) * cp });
  return { yaw: Math.atan2(d.x, d.z), pitch: Math.asin(clampUnit(d.y / Math.hypot(d.x, d.y, d.z))) };
}

/** Acota x a [-1, 1] (para asin tras normalizar). */
function clampUnit(x: number): number {
  return Math.min(1, Math.max(-1, x));
}

/**
 * true si los pies (local al barco) están fuera de la cubierta: la cápsula entera ha pasado la borda (su cara interior
 * ya está fuera de la línea del casco) o fuera de la eslora por la popa. Así el jugador cae al agua y no queda apoyado
 * en la losa de borda del casco, que el mar sí ve como colisor.
 */
export function isOffDeck(localFeet: Vec3): boolean {
  const r = TUNING.player.capsuleRadiusM;
  return Math.abs(localFeet.z) > HALF_LEN + r || Math.abs(localFeet.x) > waterlineHalfBeamAt(localFeet.z) + r;
}

/** Estado de un jugador al pasar a un mundo, en el marco de destino. */
export interface TransferredState {
  readonly pos: Vec3;
  readonly look: Look;
  readonly vel: Vec3;
}

/**
 * Cubierta → mar: posición mundial de los pies, mirada mundial y velocidad mundial (la del barco en ese punto más la
 * velocidad propia del jugador en cubierta). `pointVelocity` da la velocidad del barco en un punto del mundo.
 */
export function deckToSea(
  ship: ShipPose,
  localFeet: Vec3,
  localLook: Look,
  velLocal: Vec3,
  pointVelocity: (w: Vec3) => Vec3,
): TransferredState {
  const pos = shipToWorld(ship, localFeet);
  const boat = pointVelocity(pos);
  const own = shipDirToWorld(ship, velLocal);
  return {
    pos,
    look: lookToWorld(ship, localLook),
    vel: { x: boat.x + own.x, y: boat.y + own.y, z: boat.z + own.z },
  };
}

/** Mar → cubierta: pies locales al barco y mirada local. */
export function seaToDeck(ship: ShipPose, worldFeet: Vec3, worldLook: Look): { localPos: Vec3; look: Look } {
  return { localPos: worldToShip(ship, worldFeet), look: lookToShip(ship, worldLook) };
}

/**
 * true si un punto (local al barco) está dentro del volumen de cubierta: dentro del perfil del casco y a ±deckCatchM de
 * la cubierta. Un objeto del mar que cae ahí pasa al mundo del barco (PLAN.md M7.4).
 */
export function isOverDeckVolume(local: Vec3): boolean {
  const deckY = SHIP_SHAPE.deckY;
  const c = TUNING.loot.deckCatchM;
  if (Math.abs(local.y - deckY) > c) return false;
  return Math.abs(local.z) <= HALF_LEN && Math.abs(local.x) <= waterlineHalfBeamAt(local.z);
}

/**
 * Ruta de subida por la escala de abordaje de popa (puntos en coordenadas locales del barco, en orden):
 * pie de la escala por fuera del espejo, cima de la escala por fuera y pie de la cubierta dentro de la popa.
 * La última coincide con la cubierta, donde el jugador pasa a frame 'deck'.
 */
export function ladderRoute(): Vec3[] {
  const L = SHIP_SHAPE.boardingLadder;
  const zOut = -HALF_LEN - P.ladderOutsetM;
  const zIn = -HALF_LEN + P.ladderStandInM;
  return [
    { x: 0, y: L.bottomY, z: zOut },
    { x: 0, y: L.topY, z: zOut },
    { x: 0, y: L.topY, z: zIn },
  ];
}
