// Fuente de entrada del jugador local (PLAN.md M4.3). Produce un PlayerInputFrame por tick:
// - Ratón: suma TODOS los movementX/Y recibidos desde el tick anterior y los convierte en giro (yaw/pitch).
// - Teclado: WASD para andar, Espacio para saltar (flanco: una pulsación = un salto), Shift para correr.
// - Teclas de depuración del barco (flechas, R/F, X) siguen en DebugBindings y se mezclan en el mismo frame.

import type { InputSource, PlayerInputFrame } from '../../sim/players/inputFrame';
import { MOUSE_LOOK_SENSITIVITY } from '../render/camera';
import { DebugBindings } from './bindings';

export class LocalInput implements InputSource {
  /** Movimiento de ratón acumulado desde el último tick (píxeles). */
  private mouseDx = 0;
  private mouseDy = 0;
  /** Hay un salto pedido por Espacio que aún no se ha entregado a la sim. */
  private jumpPending = false;
  /** Hay una pulsación de E que aún no se ha entregado a la sim (puestos, escala de abordaje; M4.6). */
  private interactPending = false;
  private readonly bindings: DebugBindings;

  /** `held` devuelve los códigos de tecla (event.code) pulsados ahora mismo. */
  constructor(
    private readonly held: () => ReadonlySet<string>,
    private readonly sensitivity: number = MOUSE_LOOK_SENSITIVITY,
  ) {
    this.bindings = new DebugBindings(held);
  }

  /** Suma un evento de ratón (píxeles). Nada se descarta: el tick siguiente entrega la suma completa. */
  onMouseMove(dx: number, dy: number): void {
    this.mouseDx += dx;
    this.mouseDy += dy;
  }

  /** Descarta el movimiento acumulado (cambio de bloqueo o pérdida de foco). */
  onReset(): void {
    this.mouseDx = 0;
    this.mouseDy = 0;
  }

  /** Registra una pulsación nueva (sin repeticiones automáticas del teclado). */
  onKeyPress(code: string): void {
    if (code === 'Space') this.jumpPending = true;
    if (code === 'KeyE') this.interactPending = true;
    this.bindings.onKeyPress(code);
  }

  /** Frame del tick: consume el ratón acumulado y las pulsaciones pendientes. */
  sample(tick: number): PlayerInputFrame {
    const frame = this.bindings.sample(tick);
    const keys = this.held();
    const on = (code: string): number => (keys.has(code) ? 1 : 0);
    // La sim define +x como su "derecha" pero en la cámara (yaw 0 mira a +z) la derecha es -x:
    // por eso D da moveX = -1. Así D lleva al jugador hacia la derecha de lo que se ve.
    frame.moveX = on('KeyA') - on('KeyD');
    frame.moveZ = on('KeyW') - on('KeyS');
    frame.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
    frame.jump = this.jumpPending;
    this.jumpPending = false;
    // E: una pulsación = un tick con interact (la sim detecta el flanco con interactHeld). Así una pulsación corta no se pierde.
    frame.interact = this.interactPending;
    this.interactPending = false;
    // Mover el ratón a la derecha (dx > 0) gira a la derecha: el yaw disminuye (ver rightVector en camera.ts).
    // Mover hacia abajo (dy > 0) mira hacia abajo: el pitch disminuye.
    frame.lookYawDelta = -this.mouseDx * this.sensitivity;
    frame.lookPitchDelta = -this.mouseDy * this.sensitivity;
    this.mouseDx = 0;
    this.mouseDy = 0;
    return frame;
  }
}
