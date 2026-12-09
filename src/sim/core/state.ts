import type { PlayerId } from '../../shared/types';

/** Fase de la partida. Se ampliará en hitos posteriores. */
export type GamePhase = 'lobby' | 'playing' | 'ended';

/** Estado mínimo de un jugador en la sim. */
export interface PlayerState {
  readonly id: PlayerId;
}

/** Pose y velocidades del barco en coordenadas del mundo (m, m/s, rad/s). */
export interface ShipPose {
  readonly pos: { readonly x: number; readonly y: number; readonly z: number };
  readonly quat: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
  readonly linvel: { readonly x: number; readonly y: number; readonly z: number };
  readonly angvel: { readonly x: number; readonly y: number; readonly z: number };
}

/**
 * Estado completo de la simulación. Campos opcionales hasta que llegue su hito
 * (`ship` es null hasta `Simulation.spawnShip()`, M2.2).
 */
export interface GameState {
  tick: number;
  timeS: number;
  seed: number;
  phase: GamePhase;
  players: PlayerState[];
  ship: ShipPose | null;
}

/** Estado inicial determinista para una semilla. */
export function createInitialState(seed: number): GameState {
  return {
    tick: 0,
    timeS: 0,
    seed,
    phase: 'lobby',
    players: [],
    ship: null,
  };
}

/** FNV-1a de 32 bits sobre los códigos UTF-16 de `str`. */
export function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Serialización canónica: claves ordenadas, números redondeados a 1e-4, `undefined` omitido. */
function canonical(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  switch (typeof value) {
    case 'number':
      return Number.isFinite(value) ? String(Math.round(value * 1e4)) : String(value);
    case 'boolean':
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) {
        return '[' + value.map(canonical).join(',') + ']';
      }
      const obj = value as Record<string, unknown>;
      const parts: string[] = [];
      for (const key of Object.keys(obj).sort()) {
        if (obj[key] === undefined) continue;
        parts.push(JSON.stringify(key) + ':' + canonical(obj[key]));
      }
      return '{' + parts.join(',') + '}';
    }
    default:
      throw new Error(`hashState: tipo no soportado (${typeof value})`);
  }
}

/** Hash determinista de un objeto de estado (uint32). */
export function hashState(obj: unknown): number {
  return fnv1a(canonical(obj));
}
