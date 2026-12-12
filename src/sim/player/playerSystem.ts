// Sistema de jugador a pie (PLAN.md §1.7, §2.5, M4.2 y M4.5): mirada, movimiento según el yaw, salto,
// gravedad local del barco y deslizamiento en cubierta con escora. Además, el jugador puede saltar por la borda
// (frame 'world'), nadar y subir por la escala de popa. Determinista: sin azar ni reloj.

import { TUNING } from '../../shared/tuning';
import { clamp, wrapAngle } from '../../shared/math';
import type { PlayerId } from '../../shared/types';
import { DT } from '../core/clock';
import type { PlayerState, ShipPose } from '../core/state';
import { rotateByQuat, type Quat, type Vec3 } from '../physics/buoyancy';
import {
  type CharacterHandle,
  createCharacter,
  createSeaCharacter,
  moveCharacter,
  removeCharacter,
} from '../physics/character';
import { DeckWorld } from '../physics/deckWorld';
import type { PhysicsWorld } from '../physics/physicsWorld';
import { emptyInputFrame, type PlayerInputFrame } from '../players/inputFrame';
import { SHIP_SHAPE } from '../ship/shipShape';
import { deckToSea, isOffDeck, ladderRoute, seaToDeck, shipToWorld, worldDirToShip, worldToShip } from './boarding';
import { ladderInReachFromSea } from './interaction';
import { createInventory } from './inventory';
import { SWIM_FLOOR_CLEARANCE_M, isOnFloor, isSwimming, swimVelocity } from './swim';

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

/** Pose para `PlayerSystem.place`: marco, pies (m, locales al barco en 'deck' o del mundo en 'world') y mirada. */
export interface PlacePose {
  readonly frame: 'deck' | 'world';
  readonly feet: Vec3;
  readonly yaw: number;
  readonly pitch: number;
}

/** Contexto del mar que necesitan los jugador en el mundo 'world' (y el paso de cubierta al mar). */
export interface SeaContext {
  /** Pose del barco en este tick (null si no hay barco). */
  readonly ship: ShipPose | null;
  /** Altura de la superficie del agua en (x, z) de mundo (m). */
  readonly waterY: (x: number, z: number) => number;
  /** Velocidad del barco en un punto del mundo (m/s). */
  readonly pointVelocity: (w: Vec3) => Vec3;
  /** Altura del lecho bajo (x, z) de mundo (m), o -Infinity si no hay lecho de isla (M9.6). */
  readonly floorY?: (x: number, z: number) => number;
}

/** Centro de la cápsula para unos pies dados (m). */
function capsuleCenter(feet: Vec3): Vec3 {
  return { x: feet.x, y: feet.y + P.capsuleHeightM / 2, z: feet.z };
}

/**
 * Velocidad horizontal deseada (m/s) para el paseo o el nado: +z = proa al yaw 0. moveX positivo = +x, que con yaw 0
 * es la IZQUIERDA vista desde la cámara (D da moveX = -1 y va a la derecha de lo que se ve, ver localInput.ts).
 */
function planarVelocity(yaw: number, moveX: number, moveZ: number, speed: number): { x: number; z: number } {
  let mx = moveX;
  let mz = moveZ;
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  return { x: (rx * mx + fx * mz) * speed, z: (rz * mx + fz * mz) * speed };
}

/** Estado físico que no va en el estado de la sim (los objetos de Rapier se reconstruyen). */
export class PlayerSystem {
  private readonly handles = new Map<PlayerId, CharacterHandle>();

  /** `sea` es el mundo físico del barco y el mar: hace falta para que un jugador salte por la borda (M4.5). */
  constructor(
    private readonly deck: DeckWorld,
    private readonly sea?: PhysicsWorld,
  ) {}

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
      worldPos: { x: 0, y: 0, z: 0 },
      worldVel: { x: 0, y: 0, z: 0 },
      climb: null,
      inventory: createInventory(),
      useHeld: false,
      dropHeld: false,
      throwHeld: false,
      work: null,
      health: P.healthMax,
      sinceHurtS: 0,
      koS: 0,
      consumeHeld: false,
      drunkS: 0,
      useWork: null,
      noteS: 0,
      equipped: { head: null, face: null, hands: null },
    };
  }

  /**
   * Avanza un tick al jugador `p` (muta su estado). `gravity` es la gravedad local del tick (cubierta).
   * `sea` hace falta para los jugadores que están o pueden pasar al mar.
   */
  step(p: PlayerState, input: PlayerInputFrame = emptyInputFrame(), gravity: Vec3, sea?: SeaContext): void {
    const handle = this.handles.get(p.id);
    if (!handle) throw new Error(`PlayerSystem.step: el jugador ${p.id} no tiene personaje`);

    // Mirada: el yaw y el pitch acumulan los deltas del tick (en el marco del jugador, sea cual sea).
    p.yaw = wrapAngle(p.yaw + input.lookYawDelta);
    const pitchLimit = TUNING.camera.pitchLimitDeg * DEG;
    p.pitch = clamp(p.pitch + input.lookPitchDelta, -pitchLimit, pitchLimit);

    if (p.frame === 'world') {
      this.stepSea(p, handle, input, requireContext(sea));
      return;
    }
    this.stepDeck(p, handle, input, gravity, sea);
  }

  /** Cubierta: caminar, saltar, gravedad local y deslizamiento; al pasar la borda, cambia al mar. */
  private stepDeck(
    p: PlayerState,
    handle: CharacterHandle,
    input: PlayerInputFrame,
    gravity: Vec3,
    sea: SeaContext | undefined,
  ): void {
    if (p.station) {
      // En un puesto el jugador queda fijo: su movimiento va al barco (interaction.ts, M4.4). La cápsula sigue
      // a sus pies para que los demás personajes la vean en el mismo sitio.
      handle.collider.setTranslation(capsuleCenter(p.localPos));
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

    const speed = input.crouch ? P.crouchSpeedMs : input.sprint ? P.sprintSpeedMs : P.walkSpeedMs;
    const want = planarVelocity(p.yaw, input.moveX, input.moveZ, speed);
    const desired = { x: (want.x + vel.x) * DT, y: vel.y * DT, z: (want.z + vel.z) * DT };
    const move = moveCharacter(handle, p.localPos, desired);

    // Lo que el mundo bloqueó no se conserva como velocidad (barandilla, pared, suelo). Una diferencia menor
    // que el offset del controlador es ruido de su margen, no un bloqueo (p. ej. al saltar en el aire).
    const blocked = P.characterOffsetM;
    if (Math.abs(move.movement.x - desired.x) > blocked) vel.x = 0;
    if (Math.abs(move.movement.z - desired.z) > blocked) vel.z = 0;
    if (Math.abs(move.movement.y - desired.y) > blocked) vel.y = 0;
    p.localPos = { x: move.feet.x, y: move.feet.y, z: move.feet.z };
    p.grounded = move.grounded;

    // Por encima de la borda o fuera de la eslora: el jugador cae al mar (M4.5, §1.7).
    if (isOffDeck(p.localPos)) this.enterSea(p, handle, requireContext(sea));
  }

  /**
   * Coloca al jugador en un punto (solo pruebas y capturas, PLAN.md M4.6): recrea su personaje físico en el marco
   * indicado y limpia puesto, subida y velocidades. El resto de la sim sigue igual.
   */
  place(p: PlayerState, pose: PlacePose): void {
    const handle = this.handles.get(p.id);
    if (!handle) throw new Error(`place: el jugador ${p.id} no tiene personaje`);
    removeCharacter(handle);
    if (pose.frame === 'deck') {
      this.handles.set(p.id, createCharacter(this.deck, pose.feet));
      p.localPos = { ...pose.feet };
    } else {
      this.handles.set(p.id, createSeaCharacter(this.requireSeaWorld(), pose.feet));
      p.worldPos = { ...pose.feet };
    }
    p.frame = pose.frame;
    p.yaw = pose.yaw;
    p.pitch = pose.pitch;
    p.station = null;
    p.climb = null;
    p.interactHeld = false;
    p.useHeld = false;
    p.dropHeld = false;
    p.throwHeld = false;
    p.work = null;
    p.useWork = null;
    p.consumeHeld = false;
    p.helmSailDir = 0;
    p.vel = { x: 0, y: 0, z: 0 };
    p.worldVel = { x: 0, y: 0, z: 0 };
    p.grounded = pose.frame === 'deck';
  }

  /** Cubierta → mar: la cápsula se destruye en cubierta y se crea en el mar, en el mismo tick. */
  private enterSea(p: PlayerState, handle: CharacterHandle, sea: SeaContext): void {
    if (!sea.ship) throw new Error('PlayerSystem: no hay barco del que saltar al mar');
    const t = deckToSea(sea.ship, p.localPos, { yaw: p.yaw, pitch: p.pitch }, p.vel, sea.pointVelocity);
    removeCharacter(handle);
    this.handles.set(p.id, createSeaCharacter(this.requireSeaWorld(), t.pos));
    p.frame = 'world';
    p.station = null;
    p.worldPos = { ...t.pos };
    p.worldVel = { ...t.vel };
    p.yaw = t.look.yaw;
    p.pitch = t.look.pitch;
    p.vel = { x: 0, y: 0, z: 0 };
    p.grounded = false;
    p.climb = null;
  }

  /** Mar: nadar (o caer hasta el agua), E sobre la escala de popa para subir a cubierta (M4.5). */
  private stepSea(p: PlayerState, handle: CharacterHandle, input: PlayerInputFrame, sea: SeaContext): void {
    if (!sea.ship) throw new Error('PlayerSystem: no hay barco en el mar');
    const pressed = input.interact && !p.interactHeld;
    p.interactHeld = input.interact;

    if (p.climb !== null) {
      this.climbStep(p, handle, sea.ship);
      return;
    }
    if (pressed && this.ladderInReach(p, sea.ship)) {
      p.climb = 0;
      p.worldVel = { x: 0, y: 0, z: 0 };
      return;
    }

    const waterY = sea.waterY(p.worldPos.x, p.worldPos.z);
    const floor = sea.floorY ? sea.floorY(p.worldPos.x, p.worldPos.z) : -Infinity;
    // Nada, o vadea/camina sobre el lecho de una isla (M9.6): el control horizontal sigue al jugador.
    if (isSwimming(p.worldPos.y, waterY) || isOnFloor(p.worldPos.y, floor)) {
      const wish = planarVelocity(p.yaw, input.moveX, input.moveZ, P.swimSpeedMs);
      p.worldVel = swimVelocity(p.worldPos.y, waterY, wish, floor);
    } else {
      // Caída libre hasta el agua: gravedad del mundo, sin control horizontal.
      p.worldVel = { x: p.worldVel.x, y: p.worldVel.y + TUNING.gravityY * DT, z: p.worldVel.z };
    }

    const v = p.worldVel;
    const desired = { x: v.x * DT, y: v.y * DT, z: v.z * DT };
    // Depenetración (M9.6): con los pies bajo el lecho la cápsula está dentro del terreno y el controlador no mueve.
    // Se sube a la superficie antes de mover; el avance se conserva.
    const feet = floor > p.worldPos.y ? { ...p.worldPos, y: floor + SWIM_FLOOR_CLEARANCE_M } : p.worldPos;
    const move = moveCharacter(handle, feet, desired);
    // Como en cubierta: lo que el casco bloquea deja de ser velocidad.
    const blocked = P.characterOffsetM;
    const vel = { x: v.x, y: v.y, z: v.z };
    if (Math.abs(move.movement.x - desired.x) > blocked) vel.x = 0;
    if (Math.abs(move.movement.z - desired.z) > blocked) vel.z = 0;
    if (Math.abs(move.movement.y - desired.y) > blocked) vel.y = 0;
    p.worldVel = vel;
    p.worldPos = { x: move.feet.x, y: move.feet.y, z: move.feet.z };
    p.grounded = false;
  }

  /** true si la mirada del jugador en el mar alcanza la escala de popa (rayo desde los ojos, alcance de interaction.ts). */
  private ladderInReach(p: PlayerState, ship: ShipPose): boolean {
    const cp = Math.cos(p.pitch);
    const eye = { x: p.worldPos.x, y: p.worldPos.y + P.eyeHeightM, z: p.worldPos.z };
    const dir = { x: Math.sin(p.yaw) * cp, y: Math.sin(p.pitch), z: Math.cos(p.yaw) * cp };
    return ladderInReachFromSea(worldToShip(ship, eye), worldDirToShip(ship, dir));
  }

  /**
   * Sube un paso de la ruta por la escala (M4.5): avanza hacia el siguiente punto a ladderClimbSpeedMs. Los puntos
   * van en coordenadas del barco, así que la subida acompaña al barco. Al llegar a la cubierta, el jugador pasa a
   * frame 'deck' con la misma posición (la del último paso), sin salto.
   */
  private climbStep(p: PlayerState, handle: CharacterHandle, ship: ShipPose): void {
    const route = ladderRoute();
    let k = p.climb ?? 0;
    let budget = P.ladderClimbSpeedMs * DT;
    let pos = { ...p.worldPos };
    while (k < route.length) {
      const target = shipToWorld(ship, route[k]!);
      const d = { x: target.x - pos.x, y: target.y - pos.y, z: target.z - pos.z };
      const dist = Math.hypot(d.x, d.y, d.z);
      if (dist <= budget) {
        pos = target;
        budget -= dist;
        k += 1;
        continue;
      }
      const f = budget / dist;
      pos = { x: pos.x + d.x * f, y: pos.y + d.y * f, z: pos.z + d.z * f };
      break;
    }
    p.worldPos = pos;
    p.worldVel = { x: 0, y: 0, z: 0 };
    if (k < route.length) {
      p.climb = k;
      return;
    }
    // Cubierta: la última posición de la ruta es la pose local de llegada.
    const last = route[route.length - 1]!;
    removeCharacter(handle);
    this.handles.set(p.id, createCharacter(this.deck, last));
    p.frame = 'deck';
    p.localPos = { ...last };
    const back = seaToDeck(ship, pos, { yaw: p.yaw, pitch: p.pitch });
    p.yaw = back.look.yaw;
    p.pitch = back.look.pitch;
    p.vel = { x: 0, y: 0, z: 0 };
    p.worldVel = { x: 0, y: 0, z: 0 };
    p.grounded = true;
    p.climb = null;
    p.station = null;
  }

  /** Mundo del mar (Rapier) del barco; error si la sim se creó sin él. */
  private requireSeaWorld(): PhysicsWorld['world'] {
    if (!this.sea) throw new Error('PlayerSystem: no hay mundo del mar (falta PhysicsWorld)');
    return this.sea.world;
  }
}

/** El contexto del mar es obligatorio para un jugador que está o puede llegar al mar. */
function requireContext(sea: SeaContext | undefined): SeaContext {
  if (!sea) throw new Error('PlayerSystem: falta el contexto del mar');
  return sea;
}
