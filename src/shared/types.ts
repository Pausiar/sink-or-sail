/** Tipos compartidos entre sim y cliente. */

/** Identificador de jugador (índice de slot, 0..N-1). */
export type PlayerId = number;

/** Base de todo evento que pasa por el EventBus. `seq` lo asigna el bus. */
export interface EventBase {
  readonly type: string;
  seq: number;
}
