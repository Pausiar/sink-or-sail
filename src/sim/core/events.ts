import type { ItemDefId } from '../items/itemDefs';
import type { EventBase, PlayerId } from '../../shared/types';

/** Tipo de objeto fijo del mundo con el que choca el barco (PLAN.md M5.3). */
export type ContactKind = 'rock' | 'island' | 'dock' | 'breakwater';

/**
 * Contacto del barco con un colisor fijo, con fuerza (PLAN.md M5.3). Sin daño todavía: M6 lo leerá.
 * `normal` es la dirección (unitaria, mundo) de la fuerza sobre el barco. `relVelNormal` es la velocidad
 * del barco en el punto proyectada sobre esa normal (m/s): negativa = se acerca al objeto.
 */
export interface ShipContactData {
  /** Handle Rapier del colisor fijo con el que choca el barco: identifica el par barco-objeto (M6.1). */
  readonly objectHandle: number;
  readonly colliderKind: ContactKind;
  readonly point: { readonly x: number; readonly y: number; readonly z: number };
  readonly normal: { readonly x: number; readonly y: number; readonly z: number };
  readonly forceN: number;
  readonly relVelNormal: number;
}

/** Evento de contacto del barco en el bus de la simulación. */
export interface ShipContactEvent extends EventBase, ShipContactData {
  readonly type: 'ShipContact';
}

/** Choque con daño: el barco supera el umbral de velocidad normal (PLAN.md M6.1). `vnMs` > 0 = velocidad de impacto. */
export interface ShipCollidedEvent extends EventBase {
  readonly type: 'ShipCollided';
  readonly objectHandle: number;
  readonly colliderKind: ContactKind;
  readonly point: { readonly x: number; readonly y: number; readonly z: number };
  readonly vnMs: number;
}

/** Se abre un agujero en una ranura del casco (PLAN.md M6.1). */
export interface HoleOpenedEvent extends EventBase {
  readonly type: 'HoleOpened';
  readonly slotId: number;
  readonly size: 'small' | 'medium' | 'large';
  /** true si la ranura está bajo la línea de flotación de diseño. */
  readonly belowWaterline: boolean;
}

/** Cambia la estructura del barco (PLAN.md M6.1). `delta` es el cambio real tras acotar a 0. */
export interface StructureChangedEvent extends EventBase {
  readonly type: 'StructureChanged';
  readonly structure: number;
  readonly delta: number;
}

/**
 * Un agujero se parchea (`closed`) o la brea lo reduce a pequeño (`closed` false). `holeId` es la ranura
 * (PLAN.md M6.4).
 */
export interface HolePatchedEvent extends EventBase {
  readonly type: 'HolePatched';
  readonly holeId: number;
  readonly playerId: PlayerId;
  readonly closed: boolean;
}

/** Motivo de la derrota (PLAN.md §2.4 y M6.5): el barco se parte, o se hunde por la inundación. */
export type DefeatReason = 'structure' | 'sinking';

/** Victoria: el barco entra en la zona de la bocana del puerto (PLAN.md §2.1, M6.5). */
export interface VictoryEvent extends EventBase {
  readonly type: 'Victory';
}

/** Derrota con su motivo (PLAN.md M6.5). */
export interface DefeatEvent extends EventBase {
  readonly type: 'Defeat';
  readonly reason: DefeatReason;
}

/** Eventos de fin de partida (PLAN.md M6.5). */
export type RuleEvent = VictoryEvent | DefeatEvent;

/** Eventos de daño y reparación del casco (PLAN.md M6.1 y M6.4). */
export type HullEvent = ShipCollidedEvent | HoleOpenedEvent | StructureChangedEvent | HolePatchedEvent;

/** Evento sin `seq`, que asigna la cola al emitirlo. Distributivo: conserva los campos de cada tipo. */
export type WithoutSeq<E> = E extends unknown ? Omit<E, 'seq'> : never;

/** Callback que recibe un evento al drenar la cola. */
export type EventHandler<E extends EventBase> = (event: E) => void;

/**
 * Cola de eventos de la simulación.
 * `emit` encola con un `seq` incremental; `drain` entrega los eventos en orden
 * a los suscriptores de cada tipo, vacía la cola y devuelve los eventos.
 */
export class EventBus<E extends EventBase = EventBase> {
  private queue: E[] = [];
  private handlers = new Map<string, EventHandler<E>[]>();
  private nextSeq = 0;

  /** Encola un evento y le asigna el siguiente `seq`. */
  emit(event: WithoutSeq<E>): void {
    const full = { ...event, seq: this.nextSeq++ } as E;
    this.queue.push(full);
  }

  /** Suscribe `fn` a los eventos de `type`. Devuelve la función para desuscribir. */
  on(type: string, fn: EventHandler<E>): () => void {
    const list = this.handlers.get(type) ?? [];
    list.push(fn);
    this.handlers.set(type, list);
    return () => {
      const current = this.handlers.get(type);
      if (!current) return;
      const idx = current.indexOf(fn);
      if (idx >= 0) current.splice(idx, 1);
    };
  }

  /** Entrega la cola en orden a los suscriptores, la vacía y devuelve los eventos. */
  drain(): E[] {
    const events = this.queue;
    this.queue = [];
    for (const event of events) {
      const list = this.handlers.get(event.type);
      if (!list) continue;
      for (const fn of [...list]) fn(event);
    }
    return events;
  }
}

/**
 * Un golpe cuerpo a cuerpo acierta en un objetivo (PLAN.md M8.2). `targetKind` 'dummy' es el saco de práctica y
 * 'object' un objeto suelto; los enemigos llegan en M9 (su evento `EnemyHit` se añade entonces).
 */
export interface MeleeHitEvent extends EventBase {
  readonly type: 'MeleeHit';
  readonly targetKind: 'dummy' | 'object' | 'enemy';
  readonly targetId: number;
  /** Jugador que golpea (M11.2: todo evento atribuible a un jugador lo lleva). */
  readonly playerId: PlayerId;
  readonly weaponId: string;
  readonly damage: number;
  readonly dead: boolean;
  readonly stunned: boolean;
  /** true si el arma se rompió con este golpe (guitarra). */
  readonly broke: boolean;
  readonly point: { readonly x: number; readonly y: number; readonly z: number };
}

/** Golpe a un enemigo (PLAN.md M9.2). */
export interface EnemyHitEvent extends EventBase {
  readonly type: 'EnemyHit';
  readonly enemyId: number;
  readonly enemyKind: 'serpent' | 'skeleton' | 'shark' | 'kraken';
  /** Jugador que golpea. Los tiburones y el kraken se golpean desde el barco o el agua por un jugador. */
  readonly playerId: PlayerId;
  readonly damage: number;
  readonly dead: boolean;
  readonly stunned: boolean;
  readonly point: { readonly x: number; readonly y: number; readonly z: number };
}

/** Un enemigo muere; sus restos salen al pool de restos (PLAN.md M9.3). */
export interface EnemyKilledEvent extends EventBase {
  readonly type: 'EnemyKilled';
  /** Jugador que da el golpe final (M11.2). */
  readonly playerId: PlayerId;
  readonly enemyId: number;
  readonly enemyKind: 'serpent' | 'skeleton' | 'shark' | 'kraken';
}

/** Un enemigo golpea al jugador (PLAN.md M9.4). */
export interface PlayerHitEvent extends EventBase {
  readonly type: 'PlayerHit';
  readonly enemyKind: 'serpent' | 'skeleton' | 'shark';
  readonly damage: number;
  readonly health: number;
}

/** El jugador cae en K.O. (PLAN.md §2.5, M9.4). */
export interface PlayerKoEvent extends EventBase {
  readonly type: 'PlayerKo';
}

/** El jugador reaparece en cubierta tras el K.O. (PLAN.md §2.5, M9.4). */
export interface PlayerRespawnEvent extends EventBase {
  readonly type: 'PlayerRespawn';
}

/** El kraken avisa de su llegada (PLAN.md M10.3): burbujas, música y mar oscurecido. */
export interface KrakenWarningEvent extends EventBase {
  readonly type: 'KrakenWarning';
  readonly arriveS: number;
}

/** Un tentáculo se alza sobre la borda para golpear en 1,2 s (aviso). */
export interface TentacleWarnEvent extends EventBase {
  readonly type: 'TentacleWarn';
  readonly tentacleId: number;
  readonly side: 1 | -1;
  readonly z: number;
}

/** Golpe de tentáculo: agujero grande bajo flotación (o, sin ranura, el doble de daño) y −10 de estructura. */
export interface TentacleStrikeEvent extends EventBase {
  readonly type: 'TentacleStrike';
  readonly tentacleId: number;
  readonly side: 1 | -1;
  readonly z: number;
  readonly structure: number;
}

/** El kraken se retira (2 tentáculos a 0 HP o 80 s). */
export interface KrakenRetreatEvent extends EventBase {
  readonly type: 'KrakenRetreat';
}

/** Embestida de tiburón al barco; hole indica si abrió un agujero pequeño bajo flotación (PLAN.md M10.2). */
export interface SharkRamEvent extends EventBase {
  readonly type: 'SharkRam';
  readonly sharkId: number;
  readonly hole: boolean;
}

/** Un tiburón herido de ≥ 10 se aleja (PLAN.md M10.2). */
export interface SharkFleeEvent extends EventBase {
  readonly type: 'SharkFlee';
  readonly sharkId: number;
}

/** Eventos de combate (PLAN.md M8.2, M9, M10). */
export type CombatEvent =
  | MeleeHitEvent
  | NoiseEmittedEvent
  | UpgradeInstalledEvent
  | CosmeticChangedEvent
  | EnemyHitEvent
  | EnemyKilledEvent
  | PlayerHitEvent
  | PlayerKoEvent
  | PlayerRespawnEvent
  | KrakenWarningEvent
  | TentacleWarnEvent
  | TentacleStrikeEvent
  | KrakenRetreatEvent
  | SharkRamEvent
  | SharkFleeEvent;


/** Ruido de un instrumento (M11.1). Pequeño y serializable: radio ya incluye la nota sostenida (+50 %). */
export interface NoiseEmittedEvent extends EventBase {
  readonly type: 'NoiseEmitted';
  readonly playerId: PlayerId;
  readonly instrument: ItemDefId;
  readonly x: number;
  readonly z: number;
  readonly radiusM: number;
  readonly sustained: boolean;
}

/** Mejora instalada en el barco por un jugador (M11.2). */
/** Un cosmético se equipa o se quita en el espejo (M11.3). `itemId` null = la ranura quedó vacía. */
export interface CosmeticChangedEvent extends EventBase {
  readonly type: 'CosmeticChanged';
  readonly playerId: PlayerId;
  readonly slot: 'head' | 'face' | 'hands';
  readonly itemId: ItemDefId | null;
}

export interface UpgradeInstalledEvent extends EventBase {
  readonly type: 'UpgradeInstalled';
  readonly playerId: PlayerId;
  readonly upgrade: ItemDefId;
}
