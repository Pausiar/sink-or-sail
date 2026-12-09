// Mundo físico Rapier de la simulación (PLAN.md §1.7). Envuelve RAPIER.World.
// Rapier se inicializa una vez por proceso con initRapier() (WASM embebido).

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TUNING } from '../../shared/tuning';
import { DT } from '../core/clock';

/** Promesa única de inicialización de Rapier (se llama una vez por proceso). */
let rapierReady: Promise<void> | null = null;

/** Inicializa Rapier una sola vez. Debe completarse antes de crear un PhysicsWorld. */
export function initRapier(): Promise<void> {
  rapierReady ??= RAPIER.init();
  return rapierReady;
}

/** Mundo físico de la sim: gravedad vertical y paso fijo DT. */
export class PhysicsWorld {
  /** Mundo Rapier subyacente (cuerpos y colisores se crean sobre él). */
  readonly world: RAPIER.World;

  /** Requiere `initRapier()` completado. */
  constructor() {
    this.world = new RAPIER.World({ x: 0, y: TUNING.gravityY, z: 0 });
    this.world.integrationParameters.dt = DT;
  }

  /** Avanza un paso fijo DT. */
  step(): void {
    this.world.step();
  }

  /** Libera la memoria WASM del mundo. Tras esto el objeto no debe usarse. */
  dispose(): void {
    this.world.free();
  }
}
