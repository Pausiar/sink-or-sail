import type { PlayerId } from '../../shared/types';

/** Fase de la partida. Se ampliará en hitos posteriores. */
export type GamePhase = 'lobby' | 'playing' | 'ended';

/** Mundo en que está el jugador: la cubierta del barco o el mar (M4.5 añade la transferencia). */
export type PlayerFrame = 'deck' | 'world';

/** Tipo de interactuable de cubierta (PLAN.md M4.4). */
export type StationType = 'helm' | 'capstan' | 'ladder' | 'hatch';

/** Puesto que ocupa un jugador (M4.4). Solo el timón y el cabrestante son puestos. */
export interface StationRef {
  readonly id: string;
  readonly type: StationType;
}

/** Estado de un jugador en la sim (PLAN.md §1.7 y M4.2). Solo datos planos, serializables. */
export interface PlayerState {
  readonly id: PlayerId;
  /** Mundo donde está el jugador: 'deck' (cubierta, coordenadas locales) o 'world' (el mar, M4.5). */
  frame: PlayerFrame;
  /** Puesto ocupado o null. Mientras hay puesto el jugador queda fijo y su movimiento va al barco (M4.4). */
  station: StationRef | null;
  /** Valor de `interact` en el tick anterior (para detectar pulsaciones, M4.4). */
  interactHeld: boolean;
  /** Dirección de vela pedida en el tick anterior desde el timón: -1, 0 o 1 (para detectar pulsaciones, M4.4). */
  helmSailDir: number;
  /** Posición de los pies en coordenadas locales del barco (m). Solo válida con frame 'deck'. */
  localPos: { x: number; y: number; z: number };
  /** Giro de cámara en yaw (rad). 0 = proa (+z del marco del jugador: local con 'deck', del mundo con 'world'). */
  yaw: number;
  /** Inclinación de cámara (rad). */
  pitch: number;
  /** Velocidad debida a la gravedad local y al deslizamiento en cubierta (m/s, local). Solo con frame 'deck'. */
  vel: { x: number; y: number; z: number };
  /** true si el jugador tocó suelo en el último tick. */
  grounded: boolean;
  /** Posición de los pies en coordenadas del mundo (m). Solo válida con frame 'world' (M4.5). */
  worldPos: { x: number; y: number; z: number };
  /** Velocidad en coordenadas del mundo (m/s). Solo válida con frame 'world' (M4.5). */
  worldVel: { x: number; y: number; z: number };
  /** Subida por la escala de abordaje: índice del siguiente punto de la ruta, o null si no sube (M4.5). */
  climb: number | null;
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
