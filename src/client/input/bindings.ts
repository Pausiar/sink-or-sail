// Teclas de depuración del barco (PLAN.md M3.5): flecha der = rueda a estribor (steerDelta < 0), izq = babor,
// R/F = izar/arriar vela, X = ancla. La sim solo las usa en modo de depuración (Simulation.setDebugDirectControl).
// Es una fuente de entrada (InputSource) para el jugador local. Las pulsaciones se acumulan entre ticks:
// cada tick de sim consume como mucho un paso de vela y un alternar de ancla pendientes, así que ninguna
// pulsación se pierde aunque lleguen entre dos ticks. La rueda sigue las flechas mantenidas; un toque
// corto (pulsado y soltado dentro de un mismo tick) se entrega en el tick siguiente.

import { emptyInputFrame, type InputSource, type PlayerInputFrame } from '../../sim/players/inputFrame';

export class DebugBindings implements InputSource {
  /** Pasos de vela pendientes (+1 izar, -1 arriar). */
  private sailPending = 0;
  /** Alternancias de ancla pendientes. */
  private anchorPending = 0;
  /** Toque de rueda pendiente (-1, 0 o +1). */
  private steerTap = 0;

  /** `held` devuelve los códigos de tecla (event.code) pulsados ahora mismo. */
  constructor(private readonly held: () => ReadonlySet<string>) {}

  /** Registra una pulsación nueva (sin repeticiones automáticas del teclado). */
  onKeyPress(code: string): void {
    switch (code) {
      case 'KeyR':
        this.sailPending += 1;
        break;
      case 'KeyF':
        this.sailPending -= 1;
        break;
      case 'KeyX':
        this.anchorPending += 1;
        break;
      case 'ArrowLeft':
        this.steerTap = 1;
        break;
      case 'ArrowRight':
        this.steerTap = -1;
        break;
      default:
        break;
    }
  }

  /** Frame del tick: consume las pulsaciones pendientes. El parámetro tick no se usa (la entrada es en vivo). */
  sample(_tick: number): PlayerInputFrame {
    const frame = emptyInputFrame();
    const keys = this.held();
    const heldSteer = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
    frame.steerDelta = heldSteer !== 0 ? heldSteer : this.steerTap;
    this.steerTap = 0;
    if (this.sailPending !== 0) {
      const step = Math.sign(this.sailPending);
      frame.sailDelta = step;
      this.sailPending -= step;
    }
    if (this.anchorPending > 0) {
      frame.anchorToggle = true;
      this.anchorPending -= 1;
    }
    return frame;
  }
}
