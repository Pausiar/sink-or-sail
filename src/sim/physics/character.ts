// Controlador de personaje (PLAN.md §1.7, M4.2 y M4.5) sobre el mundo de cubierta o sobre el mundo del mar.
// Cápsula con KinematicCharacterController: offset, autostep, enganche al suelo y pendiente máxima
// vienen de TUNING.player. Las posiciones son los pies (local al barco en cubierta, mundo en el mar).

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TUNING } from '../../shared/tuning';
import type { Vec3 } from './buoyancy';
import type { DeckWorld } from './deckWorld';

const P = TUNING.player;
/** Semialtura del cilindro de la cápsula (m): altura total menos los dos casquetes. */
const CAPSULE_HALF_M = P.capsuleHeightM / 2 - P.capsuleRadiusM;
/** Radio de autostep: ancho mínimo de la huella del escalón (m). Igual al radio de la cápsula. */
const AUTOSTEP_MIN_WIDTH_M = P.capsuleRadiusM;

/** Cápsula y controlador de un personaje, con el mundo Rapier al que pertenecen. */
export interface CharacterHandle {
  readonly world: RAPIER.World;
  readonly collider: RAPIER.Collider;
  readonly controller: RAPIER.KinematicCharacterController;
  /** true en cubierta: el mundo se sincroniza antes de cada movimiento (no hay cuerpos dinámicos que lo hagan). */
  readonly syncBeforeMove: boolean;
}

/** Resultado de mover el personaje un tick. */
export interface CharacterMove {
  /** Posición de los pies tras el movimiento (m, en el marco del mundo del personaje). */
  readonly feet: Vec3;
  /** true si el controlador detecta suelo bajo los pies. */
  readonly grounded: boolean;
  /** Desplazamiento realmente aplicado tras colisiones (m). */
  readonly movement: Vec3;
}

/** Centro de la cápsula para unos pies dados. */
function capsuleCenter(feet: Vec3): Vec3 {
  return { x: feet.x, y: feet.y + P.capsuleHeightM / 2, z: feet.z };
}

/** Cápsula y controlador de un personaje en `world` con los pies en `feet`. */
function spawnCharacter(world: RAPIER.World, feet: Vec3, sea: boolean): CharacterHandle {
  const c = capsuleCenter(feet);
  let desc = RAPIER.ColliderDesc.capsule(CAPSULE_HALF_M, P.capsuleRadiusM).setTranslation(c.x, c.y, c.z);
  // En el mar el nadador no tiene contactos físicos: no empuja el casco y el casco no lo empuja. El controlador
  // sí lo bloquea contra el casco (sus consultas no filtran por grupos).
  if (sea) desc = desc.setCollisionGroups(0);
  const collider = world.createCollider(desc);
  const controller = world.createCharacterController(P.characterOffsetM);
  if (!sea) {
    controller.enableAutostep(P.stepHeightM, AUTOSTEP_MIN_WIDTH_M, false);
    controller.enableSnapToGround(P.snapToGroundM);
  }
  controller.setMaxSlopeClimbAngle((P.maxSlopeDeg * Math.PI) / 180);
  return { world, collider, controller, syncBeforeMove: !sea };
}

/** Crea la cápsula del jugador con sus pies en `feet` dentro del mundo de cubierta. */
export function createCharacter(deck: DeckWorld, feet: Vec3): CharacterHandle {
  return spawnCharacter(deck.world, feet, false);
}

/** Crea la cápsula del jugador en el mundo del mar (nado, M4.5), con los pies en `feet` (m, mundo). */
export function createSeaCharacter(world: RAPIER.World, feet: Vec3): CharacterHandle {
  return spawnCharacter(world, feet, true);
}

/** Quita la cápsula y el controlador de su mundo (transferencia entre mundos, M4.5). */
export function removeCharacter(handle: CharacterHandle): void {
  handle.world.removeCollider(handle.collider, true);
  handle.world.removeCharacterController(handle.controller);
}

/**
 * Mueve el personaje con el desplazamiento deseado `desired` (m). Sincroniza el mundo antes de consultar cuando
 * el mundo es el de cubierta, para que el controlador vea la pose actual de la cápsula y de los colisores.
 */
export function moveCharacter(handle: CharacterHandle, feet: Vec3, desired: Vec3): CharacterMove {
  const c = capsuleCenter(feet);
  handle.collider.setTranslation(c);
  if (handle.syncBeforeMove) handle.world.step();
  handle.controller.computeColliderMovement(handle.collider, desired);
  const m = handle.controller.computedMovement();
  const movement = { x: m.x, y: m.y, z: m.z };
  const next = { x: feet.x + movement.x, y: feet.y + movement.y, z: feet.z + movement.z };
  handle.collider.setTranslation(capsuleCenter(next));
  return { feet: next, grounded: handle.controller.computedGrounded(), movement };
}
