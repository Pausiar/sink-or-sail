// Sistema de jugador a pie (PLAN.md §1.7, §2.5 y M4.2): mirada, movimiento según el yaw, salto,
// gravedad local del barco y deslizamiento en cubierta con escora. Un personaje por jugador,
// todos en el mundo de cubierta. Determinista: sin azar ni reloj.

import { TUNING } from '../../shared/tuning';
import { clamp, wrapAngle } from '../../shared/math';
import type { PlayerId } from '../../shared/types';
import { DT } from '../core/clock';
import type { PlayerState } from '../core/state';
import { rotateByQuat, type Quat, type Vec3 } from '../physics/buoyancy';
import { createCharacter, moveCharacter, type CharacterHandle } from '../physics/character';
import { DeckWorld } from '../physics/deckWorld';
import { emptyInputFrame, type PlayerInputFrame } from '../players/inputFrame';
import { SHIP_SHAPE } from '../ship/shipShape';

const P = TUNING.player;
const DEG = Math.PI / 180;
/** Velocidad inicial del salto para alcanzar la altura de diseño (m/s). */
const JUMP_SPEED_MS = Math.sqrt(2 * Math.abs(TUNING.gravityY) * P.jumpHeightM);

/**
 * Gravedad en coordenadas locales del barco: g_local = R⁻¹·(0, gravityY, 0) (PLAN.md §1.7).
 * Sin barco (`shipQuat` null) la gravedad local es la de mundo.
 */
export function localGravity(shipQuat: Quat | null): Vec3 {
  const down: Vec3 = { x: 0, y: TUNING.gravityY, z: 0 };
  if (!shipQuat) return down;
  // Para un cuaternión unitario, la inversa es el conjugado.
  const inverse: Quat = { x: -shipQuat.x, y: -shipQuat.y, z: -shipQuat.z, w: shipQuat.w };
  return rotateByQuat(inverse, down);
}

/** Estado físico que no va en el estado de la sim (los objetos de Rapier se reconstruyen). */
export class PlayerSystem {
  private readonly handles = new Map<PlayerId, CharacterHandle>();

  constructor(private readonly deck: DeckWorld) {}

  /** Crea el jugador en cubierta, en el punto de aparición de TUNING.player.spawnLocal. */
  spawnOnDeck(id: PlayerId): PlayerState {
    if (this.handles.has(id)) throw new Error(`spawnOnDeck: el jugador ${id} ya tiene personaje`);
    const feet = { x: P.spawnLocal.x, y: SHIP_SHAPE.deckY, z: P.spawnLocal.z };
    this.handles.set(id, createCharacter(this.deck, feet));
    return {
      id,
      frame: 'deck',
      station: null,
      interactHeld: false,
      helmSailDir: 0,
      localPos: feet,
      yaw: 0,
      pitch: 0,
      vel: { x: 0, y: 0, z: 0 },
      grounded: true,
    };
  }

  /** Avanza un tick al jugador `p` (muta su estado). `gravity` es la gravedad local del tick. */
  step(p: PlayerState, input: PlayerInputFrame = emptyInputFrame(), gravity: Vec3): void {
    const handle = this.handles.get(p.id);
    if (!handle) throw new Error(`PlayerSystem.step: el jugador ${p.id} no tiene personaje`);
    if (p.frame !== 'deck') throw new Error('PlayerSystem.step: solo se soporta el mundo de cubierta (M4.2)');

    // Mirada: el yaw y el pitch acumulan los deltas del tick.
    p.yaw = wrapAngle(p.yaw + input.lookYawDelta);
    const pitchLimit = TUNING.camera.pitchLimitDeg * DEG;
    p.pitch = clamp(p.pitch + input.lookPitchDelta, -pitchLimit, pitchLimit);

    if (p.station) {
      // En un puesto el jugador queda fijo: su movimiento va al barco (interaction.ts, M4.4). La cápsula sigue
      // a sus pies para que los demás personajes la vean en el mismo sitio.
      handle.collider.setTranslation({ x: p.localPos.x, y: p.localPos.y + P.capsuleHeightM / 2, z: p.localPos.z });
      p.vel = { x: 0, y: 0, z: 0 };
      p.grounded = true;
      return;
    }

    const vel = p.vel;
    // Escora: ángulo entre la gravedad local y el "abajo" del barco.
    const heel = Math.atan2(Math.hypot(gravity.x, gravity.z), -gravity.y);
    const sliding = heel > P.deckSlideHeelDeg * DEG;
    if (sliding) {
      // Gravedad lateral en cubierta, escalada (PLAN.md §1.7). El deslizamiento se limita a la velocidad de carrera.
      vel.x += gravity.x * P.deckSlideFactor * DT;
      vel.z += gravity.z * P.deckSlideFactor * DT;
      const slide = Math.hypot(vel.x, vel.z);
      if (slide > P.sprintSpeedMs) {
        vel.x = (vel.x * P.sprintSpeedMs) / slide;
        vel.z = (vel.z * P.sprintSpeedMs) / slide;
      }
    } else if (p.grounded) {
      vel.x = 0;
      vel.z = 0;
    }

    // Vertical: salto desde el suelo; en el aire cae con la gravedad local; en el suelo no acumula.
    if (p.grounded && input.jump) {
      vel.y = JUMP_SPEED_MS;
      p.grounded = false;
    } else if (!p.grounded) {
      vel.y += gravity.y * DT;
    } else {
      vel.y = 0;
    }

    // Movimiento de paseo en el marco del yaw: +z = proa al yaw 0, moveX positivo = +x (derecha del barco).
    const speed = input.crouch ? P.crouchSpeedMs : input.sprint ? P.sprintSpeedMs : P.walkSpeedMs;
    let mx = input.moveX;
    let mz = input.moveZ;
    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const wantX = (rx * mx + fx * mz) * speed;
    const wantZ = (rz * mx + fz * mz) * speed;

    const desired = { x: (wantX + vel.x) * DT, y: vel.y * DT, z: (wantZ + vel.z) * DT };
    const move = moveCharacter(this.deck, handle, p.localPos, desired);

    // Lo que el mundo bloqueó no se conserva como velocidad (barandilla, pared, suelo). Una diferencia menor
    // que el offset del controlador es ruido de su margen, no un bloqueo (p. ej. al saltar en el aire).
    const blocked = P.characterOffsetM;
    if (Math.abs(move.movement.x - desired.x) > blocked) vel.x = 0;
    if (Math.abs(move.movement.z - desired.z) > blocked) vel.z = 0;
    if (Math.abs(move.movement.y - desired.y) > blocked) vel.y = 0;
    p.localPos = { x: move.feet.x, y: move.feet.y, z: move.feet.z };
    p.grounded = move.grounded;
  }
}
