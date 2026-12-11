// Tiburón (PLAN.md §2.6, M10.2). Módulo puro: movimiento en el plano del agua (x, z), sin Rapier. Embiste el barco
// desde un círculo de circleRadiusM; cada embestida puede abrir un agujero pequeño bajo flotación (holeChance) y
// resta ramStructureDmg. Muerde a los nadadores cerca. Huye tras fleeDmg de daño. Nunca entra a menos de islandMinM
// del borde de una isla: un movimiento que lo llevaría allí se rechaza.
// Las decisiones de la sim (qué hacer con el agujero, cuándo empieza el ataque) quedan fuera: aquí solo hay eventos.

import { TUNING } from '../../shared/tuning';
import type { Rng } from '../core/rng';

const K = TUNING.shark;

export type SharkState = 'circling' | 'charging' | 'fleeing' | 'leaving' | 'gone';

export interface Shark {
  readonly id: number;
  x: number;
  z: number;
  hp: number;
  state: SharkState;
  /** Ángulo alrededor del barco (rad), para la ronda. */
  angle: number;
  /** Embestidas que quedan en el ataque en curso. */
  ramsLeft: number;
  /** Cuenta atrás del estado actual (s). */
  timerS: number;
  /** Daño recibido desde la última huida. */
  dmgSinceFlee: number;
  /** Enfriamiento del mordisco (s). */
  biteCdS: number;
}

export interface SharkPoint {
  readonly x: number;
  readonly z: number;
}

export interface SharkIsland {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

/** Mundo que ve el tiburón en un tick. */
export interface SharkWorld {
  readonly ship: SharkPoint;
  readonly islands: readonly SharkIsland[];
  /** Nadadores (jugadores en el agua). */
  readonly swimmers: readonly SharkPoint[];
}

/** Lo que pasa en un tick, para que la sim lo aplique. */
export type SharkEvent =
  | { readonly type: 'ram'; readonly sharkId: number; readonly hole: boolean }
  | { readonly type: 'bite'; readonly sharkId: number; readonly swimmer: number; readonly dmg: number }
  | { readonly type: 'flee'; readonly sharkId: number }
  | { readonly type: 'gone'; readonly sharkId: number };

/** Distancia horizontal al borde de la isla más cercana (m); negativa dentro de la isla. */
export function edgeDistanceM(x: number, z: number, islands: readonly SharkIsland[]): number {
  let best = Infinity;
  for (const i of islands) {
    const d = Math.hypot(x - i.x, z - i.z) - i.r;
    if (d < best) best = d;
  }
  return best;
}

/** true si el punto cumple la regla de mar abierto (no entra en islandMinM). */
export function openSea(x: number, z: number, islands: readonly SharkIsland[]): boolean {
  return edgeDistanceM(x, z, islands) >= K.islandMinM;
}

/** Tiburón nuevo a spawnDistM del barco en el ángulo dado, o null si ese punto no es mar abierto. */
export function spawnShark(id: number, angle: number, world: SharkWorld): Shark | null {
  const x = world.ship.x + Math.cos(angle) * K.spawnDistM;
  const z = world.ship.z + Math.sin(angle) * K.spawnDistM;
  if (!openSea(x, z, world.islands)) return null;
  return { id, x, z, hp: K.hp, state: 'circling', angle, ramsLeft: 0, timerS: 0, dmgSinceFlee: 0, biteCdS: 0 };
}

/** Inicia un intento de ataque si el tiburón está rondando. Devuelve true si lo empezó. */
export function startAttack(sh: Shark): boolean {
  if (sh.state !== 'circling') return false;
  sh.state = 'charging';
  sh.ramsLeft = K.maxRamsPerAttack;
  return true;
}

/**
 * Daño del jugador al tiburón. Al sumar fleeDmg desde la última huida se va (state 'fleeing' durante fleeS).
 * Devuelve true si murió.
 */
export function damageShark(sh: Shark, dmg: number): boolean {
  if (sh.state === 'gone') return false;
  sh.hp = Math.max(0, sh.hp - dmg);
  if (sh.hp === 0) {
    sh.state = 'gone';
    return true;
  }
  sh.dmgSinceFlee += dmg;
  if (sh.dmgSinceFlee >= K.fleeDmg && sh.state !== 'fleeing') {
    sh.dmgSinceFlee = 0;
    sh.state = 'fleeing';
    sh.timerS = K.fleeS;
  }
  return false;
}

/** Avanza el tiburón dt segundos. Devuelve los eventos del tick. */
export function stepShark(sh: Shark, dt: number, world: SharkWorld, rng: Rng): SharkEvent[] {
  const out: SharkEvent[] = [];
  if (sh.state === 'gone') return out;
  sh.biteCdS = Math.max(0, sh.biteCdS - dt);
  sh.timerS -= dt;

  // Mordisco: solo mientras no huye, a un nadador a alcance.
  if (sh.state !== 'fleeing' && sh.biteCdS === 0) {
    for (let i = 0; i < world.swimmers.length; i++) {
      const s = world.swimmers[i]!;
      if (Math.hypot(s.x - sh.x, s.z - sh.z) <= K.biteReachM) {
        out.push({ type: 'bite', sharkId: sh.id, swimmer: i, dmg: K.biteDmg });
        sh.biteCdS = K.biteIntervalS;
        break;
      }
    }
  }

  const ship = world.ship;
  let nx = sh.x;
  let nz = sh.z;
  switch (sh.state) {
    case 'circling': {
      sh.angle += (K.circleSpeedMs * dt) / K.circleRadiusM;
      nx = ship.x + Math.cos(sh.angle) * K.circleRadiusM;
      nz = ship.z + Math.sin(sh.angle) * K.circleRadiusM;
      break;
    }
    case 'charging': {
      const dx = ship.x - sh.x;
      const dz = ship.z - sh.z;
      const d = Math.hypot(dx, dz);
      if (d <= K.ramReachM) {
        // Embestida: tirada de agujero y vuelta a la ronda; tras la última, se va.
        const hole = rng.chance(K.holeChance);
        out.push({ type: 'ram', sharkId: sh.id, hole });
        sh.ramsLeft -= 1;
        sh.angle = Math.atan2(sh.z - ship.z, sh.x - ship.x);
        if (sh.ramsLeft <= 0) {
          sh.state = 'leaving';
          sh.timerS = K.leaveS;
        } else {
          sh.state = 'circling';
          sh.timerS = K.regroupS;
        }
        return out;
      }
      const step = Math.min(d, K.chargeSpeedMs * dt);
      nx = sh.x + (dx / d) * step;
      nz = sh.z + (dz / d) * step;
      break;
    }
    case 'fleeing':
    case 'leaving': {
      // Se aleja del barco en línea recta a la velocidad de ronda (huida: el doble).
      const dx = sh.x - ship.x;
      const dz = sh.z - ship.z;
      const d = Math.hypot(dx, dz) || 1;
      const v = sh.state === 'fleeing' ? 2 * K.circleSpeedMs : K.circleSpeedMs;
      nx = sh.x + (dx / d) * v * dt;
      nz = sh.z + (dz / d) * v * dt;
      break;
    }
    default:
      break;
  }

  // Regla de mar abierto: un movimiento que entra en la franja de 150 m de una isla se rechaza y se va.
  if (openSea(nx, nz, world.islands)) {
    sh.x = nx;
    sh.z = nz;
  } else if (sh.state !== 'leaving') {
    sh.state = 'leaving';
    sh.timerS = K.leaveS;
  }

  if (sh.state === 'circling' && sh.ramsLeft > 0 && sh.timerS <= 0) {
    sh.state = 'charging';
  }
  if (sh.state === 'fleeing' && sh.timerS <= 0) {
    sh.state = 'circling';
    out.push({ type: 'flee', sharkId: sh.id });
  } else if (sh.state === 'leaving' && sh.timerS <= 0) {
    sh.state = 'gone';
    out.push({ type: 'gone', sharkId: sh.id });
  }
  return out;
}
