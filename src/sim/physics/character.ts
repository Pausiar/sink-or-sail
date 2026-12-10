// Controlador de personaje (PLAN.md §1.7 y M4.2) sobre el mundo de cubierta.
// Cápsula con KinematicCharacterController: offset, autostep, enganche al suelo y pendiente máxima
// vienen de TUNING.player. Las posiciones son los pies en coordenadas locales del barco.

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TUNING } from '../../shared/tuning';
import type { Vec3 } from './buoyancy';
import type { DeckWorld } from './deckWorld';

const P = TUNING.player;
/** Semialtura del cilindro de la cápsula (m): altura total menos los dos casquetes. */
const CAPSULE_HALF_M = P.capsuleHeightM / 2 - P.capsuleRadiusM;
/** Radio de autostep: ancho mínimo de la huella del escalón (m). Igual al radio de la cápsula. */
const AUTOSTEP_MIN_WIDTH_M = P.capsuleRadiusM;

/** Cápsula y controlador de un personaje. */
export interface CharacterHandle {
  readonly collider: RAPIER.Collider;
  readonly controller: RAPIER.KinematicCharacterController;
}

/** Resultado de mover el personaje un tick. */
export interface CharacterMove {
  /** Posición de los pies tras el movimiento (local, m). */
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

/** Crea la cápsula del jugador con sus pies en `feet` dentro del mundo de cubierta. */
export function createCharacter(deck: DeckWorld, feet: Vec3): CharacterHandle {
  const world = deck.world;
  const c = capsuleCenter(feet);
  const collider = world.createCollider(
    RAPIER.ColliderDesc.capsule(CAPSULE_HALF_M, P.capsuleRadiusM).setTranslation(c.x, c.y, c.z),
  );
  const controller = world.createCharacterController(P.characterOffsetM);
  controller.enableAutostep(P.stepHeightM, AUTOSTEP_MIN_WIDTH_M, false);
  controller.enableSnapToGround(P.snapToGroundM);
  controller.setMaxSlopeClimbAngle((P.maxSlopeDeg * Math.PI) / 180);
  return { collider, controller };
}

/**
 * Mueve el personaje con el desplazamiento deseado `desired` (m, local). Sincroniza el mundo antes de
 * consultar para que el controlador vea la pose actual de la cápsula y de los colisores.
 */
export function moveCharacter(deck: DeckWorld, handle: CharacterHandle, feet: Vec3, desired: Vec3): CharacterMove {
  const c = capsuleCenter(feet);
  handle.collider.setTranslation(c);
  deck.world.step();
  handle.controller.computeColliderMovement(handle.collider, desired);
  const m = handle.controller.computedMovement();
  const movement = { x: m.x, y: m.y, z: m.z };
  const next = { x: feet.x + movement.x, y: feet.y + movement.y, z: feet.z + movement.z };
  handle.collider.setTranslation(capsuleCenter(next));
  return { feet: next, grounded: handle.controller.computedGrounded(), movement };
}
