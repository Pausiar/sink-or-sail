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

/** Fuerza de contacto de un par de colisores en el último paso (datos copiados, PLAN.md M5.3). */
export interface ContactForceRecord {
  readonly handle1: number;
  readonly handle2: number;
  /** Suma de las magnitudes de las fuerzas del par (N). */
  readonly forceN: number;
  /** Dirección mundo de la fuerza de mayor magnitud (unitaria), tal como la da Rapier para collider1. */
  readonly dir: { readonly x: number; readonly y: number; readonly z: number };
}

/** Mundo físico de la sim: gravedad vertical y paso fijo DT. */
export class PhysicsWorld {
  /** Mundo Rapier subyacente (cuerpos y colisores se crean sobre él). */
  readonly world: RAPIER.World;
  /** Cola de eventos de Rapier; sus eventos de fuerza se leen con `drainContactForces` tras cada paso. */
  private readonly events = new RAPIER.EventQueue(true);

  /** Requiere `initRapier()` completado. */
  constructor() {
    this.world = new RAPIER.World({ x: 0, y: TUNING.gravityY, z: 0 });
    this.world.integrationParameters.dt = DT;
  }

  /** Avanza un paso fijo DT. */
  step(): void {
    this.world.step(this.events);
  }

  /** Lee y vacía los eventos de fuerza de contacto del último paso (solo colisores con CONTACT_FORCE_EVENTS). */
  drainContactForces(): ContactForceRecord[] {
    const out: ContactForceRecord[] = [];
    this.events.drainContactForceEvents((e) => {
      const d = e.maxForceDirection();
      out.push({
        handle1: e.collider1(),
        handle2: e.collider2(),
        forceN: e.totalForceMagnitude(),
        dir: { x: d.x, y: d.y, z: d.z },
      });
    });
    return out;
  }

  /** Libera la memoria WASM del mundo. Tras esto el objeto no debe usarse. */
  dispose(): void {
    this.events.free();
    this.world.free();
  }
}
