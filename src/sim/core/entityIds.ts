/** Identificador de entidad de la simulación. */
export type EntityId = number;

/** Generador de ids incrementales. Mismo orden de llamadas → mismos ids. */
export class EntityIds {
  private next: EntityId;

  constructor(start: EntityId = 1) {
    this.next = start;
  }

  /** Devuelve el siguiente id libre. */
  create(): EntityId {
    return this.next++;
  }
}
