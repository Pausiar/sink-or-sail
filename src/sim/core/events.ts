import type { EventBase } from '../../shared/types';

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
  emit(event: Omit<E, 'seq'>): void {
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
