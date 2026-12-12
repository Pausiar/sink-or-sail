import type { PlayerId } from '../../shared/types';
import { TUNING } from '../../shared/tuning';
import type { ItemDefId } from '../items/itemDefs';
import type { ItemRoll } from '../items/lootTables';
import type { Enemy } from '../enemies/enemyCommon';
import type { Shark } from '../enemies/shark';
import type { Kraken } from '../enemies/kraken';

/** Fase de la partida (PLAN.md §1.4): 'playing' hasta la victoria o la derrota (M6.5). */
export type GamePhase = 'playing' | 'won' | 'lost';

/**
 * Objeto concreto: definición, para el cubo, el agua que lleva (L), y la cantidad de una pila de moneda o
 * contador (doblones, M7.1). Sin `count`, cuenta como 1.
 */
export interface ItemInstance {
  readonly defId: ItemDefId;
  readonly liters: number;
  readonly count?: number;
  /** Golpes dados con el arma (guitarra: se rompe a los 6, M8.2). Ausente = 0. */
  readonly hits?: number;
}

/** Inventario de un jugador (PLAN.md §2.5, M6.3). La mano es el objeto de la ranura activa. */
export interface InventoryState {
  /** Ranura activa (0..slotCount-1). */
  selected: number;
  /** Objetos de las ranuras; null = vacía. */
  slots: (ItemInstance | null)[];
  /** Contadores aparte: tablas y brea (§2.5). */
  planks: number;
  tar: number;
  /** Doblones: solo puntuación (§2.8, M7.4 al recogerlos). */
  doubloons: number;
}

/**
 * Trabajo que un jugador hace mientras mantiene E (PLAN.md §2.4, M6.4): parchear un agujero, o llenar o vaciar el
 * cubo. Se reinicia al soltar E. `slotId` es el agujero (−1 con el cubo); `method` es tablas o brea ('none' en el cubo).
 */
export interface WorkState {
  /** 'chest' abre un cofre con E; 'kit' usa el kit de carpintero en el banco con clic derecho (M7.3). */
  readonly kind: 'patch' | 'fill' | 'empty' | 'chest' | 'kit' | 'install';
  readonly slotId: number;
  readonly method: 'planks' | 'tar' | 'none';
  /** Ticks seguidos con E y ticks necesarios para terminar. */
  readonly ticks: number;
  readonly needTicks: number;
}

/** Objeto en el mundo (cubierta o bodega), con posición local al barco. Sin colisión con el casco (M6.3). */
export interface WorldItemState {
  readonly id: number;
  readonly item: ItemInstance;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  /** true cuando está en reposo sobre `floorY`. */
  resting: boolean;
  /** Altura del suelo sobre el que cae el objeto (cubierta o suelo de la bodega, m local). */
  readonly floorY: number;
}

/**
 * Objeto suelto fuera del barco, en coordenadas del mundo (PLAN.md M7.2 y M7.4): tirado en una isla ('rest'), en el aire
 * ('air') o flotando en el mar ('float').
 */
export interface WorldObjectState {
  readonly id: number;
  readonly item: ItemInstance;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  mode: 'rest' | 'air' | 'float';
}

/** Cofre de una isla (PLAN.md M7.2): su contenido se tira al crear la sim; `opened` lo cambia M7.3. */
export interface ChestState {
  readonly id: number;
  readonly islandId: number;
  readonly tier: 'chestSmall' | 'chestLarge';
  /** Base del cofre en el suelo de la isla, en coordenadas del mundo (m). */
  readonly pos: { x: number; y: number; z: number };
  readonly contents: readonly ItemRoll[];
  opened: boolean;
}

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
  /** Inventario: ranuras y contadores (M6.3). */
  inventory: InventoryState;
  /** Valor de `interact`, `drop` y `throw` en el tick anterior: cada tecla se usa por flanco (M6.3). */
  useHeld: boolean;
  dropHeld: boolean;
  throwHeld: boolean;
  /** Trabajo en curso con E (parche o cubo), o null (M6.4). */
  work: WorkState | null;
  /** Vida del jugador (0..TUNING.player.healthMax). */
  health: number;
  /** Segundos desde el último daño (regeneración, M9.4). */
  sinceHurtS: number;
  /** Segundos de K.O. que quedan (0 = en pie). Al llegar a 0 reaparece en cubierta (M9.4). */
  koS: number;
  /** Clic derecho (consumir) en el tick anterior: el flanco consume banana y ron (M7.3). */
  consumeHeld: boolean;
  /** Segundos que faltan del efecto del ron (cámara borracha, M7.3). 0 = sin efecto. */
  drunkS: number;
  /** Segundos seguidos tocando un instrumento (M11.1): 3 s = nota sostenida (+50 % de radio). */
  noteS: number;
  /** Cosméticos equipados por ranura (M11.3): cabeza, cara y manos. null = vacía. */
  equipped: { head: ItemDefId | null; face: ItemDefId | null; hands: ItemDefId | null };
  /** Trabajo de abrir un cofre o usar el kit con el clic derecho, aparte de `work` (M7.3), o null. */
  useWork: WorkState | null;
}

/** Pose y velocidades del barco en coordenadas del mundo (m, m/s, rad/s). */
export interface ShipPose {
  readonly pos: { readonly x: number; readonly y: number; readonly z: number };
  readonly quat: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
  readonly linvel: { readonly x: number; readonly y: number; readonly z: number };
  readonly angvel: { readonly x: number; readonly y: number; readonly z: number };
}

/** Tamaño de un agujero por choque (PLAN.md §2.4, M6.1). */
export type HoleSize = 'small' | 'medium' | 'large';

/** Agujero abierto en una ranura del casco (PLAN.md M6.1). */
export interface HoleState {
  /** Id de la ranura en `SHIP_SHAPE.holeSlots`. */
  readonly slotId: number;
  readonly size: HoleSize;
}

/** Enfriamiento de daño de un par barco-objeto: no hay daño hasta `untilS` (PLAN.md §2.4). */
export interface ContactCooldown {
  readonly objectHandle: number;
  readonly untilS: number;
}

/** Estado del casco: estructura, agujeros, agua en la bodega e hundimiento (PLAN.md §2.4, M6.1 y M6.2). */
export interface HullState {
  /** Estructura (0..TUNING.hull.structureMax). Llegar a 0 es derrota (M6.5). */
  structure: number;
  /** Agujeros abiertos. El orden es el de apertura (determinista). */
  holes: HoleState[];
  /** Enfriamientos activos por objeto con el que choca el barco. */
  cooldowns: ContactCooldown[];
  /** Agua en la bodega (litros). */
  floodL: number;
  /** true desde que el agua llega a TUNING.flood.sinkL (la derrota por hundimiento es M6.5). */
  sinking: boolean;
  /** Tiempo de sim en que empezó el hundimiento, o null. */
  sinkStartS: number | null;
}

/** Casco sin daño: estructura completa, sin agujeros ni agua. */
export function createHullState(): HullState {
  return {
    structure: TUNING.hull.structureMax,
    holes: [],
    cooldowns: [],
    floodL: 0,
    sinking: false,
    sinkStartS: null,
  };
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
  /** Estructura, agujeros y agua del barco (M6.1, M6.2). */
  hull: HullState;
  /** Objetos sueltos en el mundo (cubierta y bodega, M6.3). */
  items: WorldItemState[];
  /** Objetos sueltos fuera del barco: en las islas y en el mar (M7.2 y M7.4). */
  worldObjects: WorldObjectState[];
  /** Cofres de las islas (M7.2). */
  chests: ChestState[];
  /** Mejoras instaladas en el barco (M11.2), en orden de instalación; sin repetidas. */
  installedUpgrades: ItemDefId[];
  /** Caja de tablas mágica (M11.2): tablas guardadas, o null sin la mejora (la caja da sin límite). */
  plankBoxStock: number | null;
  /** Tiempo (s) hasta la siguiente tabla que repone la caja mágica (M11.2). */
  plankBoxTimerS: number;
  /** Saco de práctica en la cubierta (M8.3), o null si no hay. */
  dummy: DummyState | null;
  /** Enemigos de isla de todas las islas (M9): vivos, dormidos o muertos (ver spawner.ts). */
  enemies: Enemy[];
  /** Tiburones en el mar (PLAN.md M10.2). */
  sharks: Shark[];
  /** Kraken en el barco, o null (PLAN.md M10.3). */
  kraken: Kraken | null;
  /** Instante (s) en que el kraken llega al barco tras su aviso, o null (PLAN.md M10.3). */
  krakenArriveS: number | null;
  /** Restos de los golpes (astillas, huesos), en el pool (M8.3). */
  debris: DebrisState[];
}

/** Saco de práctica (M8.3): balanceo en la cubierta, coordenadas locales. Vida infinita. */
export interface DummyState {
  readonly id: number;
  readonly restX: number;
  readonly restZ: number;
  /** Desplazamiento (m) y velocidad (m/s) del balanceo respecto al reposo. */
  x: number;
  z: number;
  vx: number;
  vz: number;
  health: number;
  readonly stunnable: false;
}

/** Resto de un golpe (astilla o hueso), en el marco en que cayó. Desaparece a los `lifeS` o al salir del pool. */
export interface DebrisState {
  readonly id: number;
  readonly kind: 'splinter' | 'bone';
  readonly frame: PlayerFrame;
  pos: { x: number; y: number; z: number };
  vel: { x: number; y: number; z: number };
  ageS: number;
}

/** Estado inicial determinista para una semilla. */
export function createInitialState(seed: number): GameState {
  return {
    tick: 0,
    timeS: 0,
    seed,
    phase: 'playing',
    players: [],
    ship: null,
    hull: createHullState(),
    items: [],
    worldObjects: [],
    chests: [],
    installedUpgrades: [],
    plankBoxStock: null,
    plankBoxTimerS: 0,
    dummy: null,
    enemies: [],
    sharks: [],
    kraken: null,
    krakenArriveS: null,
    debris: [],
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
