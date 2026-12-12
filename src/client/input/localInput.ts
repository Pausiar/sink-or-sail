// Fuente de entrada del jugador local (PLAN.md M4.3). Produce un PlayerInputFrame por tick:
// - Ratón: suma TODOS los movementX/Y recibidos desde el tick anterior y los convierte en giro (yaw/pitch).
// - Teclado: WASD para andar, Espacio para saltar (flanco: una pulsación = un salto), Shift para correr.
// - Objetos (M6.3): E usar/parchear (nivel: mientras está pulsada), G soltar y Q lanzar (nivel), 1–5 ranura (pulso).
// - Teclas de depuración del barco (flechas, R/F, X) siguen en DebugBindings y se mezclan en el mismo frame.
// Las teclas de nivel se envían mientras están pulsadas; la sim detecta el flanco con su propio estado
// (interactHeld, useHeld, dropHeld, throwHeld). Una pulsación que se suelta antes del siguiente tick también
// se entrega: cada código tiene un pendiente que dura un tick.

import type { InputSource, PlayerInputFrame } from '../../sim/players/inputFrame';
import { MOUSE_LOOK_SENSITIVITY } from '../render/camera';
import { DebugBindings } from './bindings';

/** Ranuras de inventario por código de tecla (1–5 → índice 0–4). */
const SLOT_CODES: readonly string[] = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'];

/** Botón derecho del ratón (event.button === 2): consumir (M7.3). */
const RIGHT_BUTTON = 2;
/** Botón izquierdo del ratón (event.button === 0): golpear con el arma o los puños (M8.1). */
const LEFT_BUTTON = 0;
/** Teclas 1–3 del selector de cosmético (cabeza, cara, manos). */
const COSMETIC_KEYS = 3;

export class LocalInput implements InputSource {
  /** Movimiento de ratón acumulado desde el último tick (píxeles). */
  private mouseDx = 0;
  private mouseDy = 0;
  /** Hay un salto pedido por Espacio que aún no se ha entregado a la sim. */
  private jumpPending = false;
  /** Hay una pulsación de E que aún no se ha entregado a la sim (puestos, escala de abordaje; M4.6). */
  private interactPending = false;
  /** Hay una pulsación de G (soltar objeto) que aún no se ha entregado (M6.3). */
  private dropPending = false;
  /** Hay una pulsación de Q (lanzar objeto) que aún no se ha entregado (M6.3). */
  private throwPending = false;
  /** Ranura pedida con 1–5 y aún no entregada (0–4), o -1. */
  private slotPending = -1;
  /** Selector de cosmético abierto (espejo, M11.3): 1–3 eligen la ranura cosmética y no la de inventario. */
  private cosmeticMode = false;
  /** Ranura cosmética pedida y aún no entregada (0–2), o -1. */
  private cosmeticPending = -1;
  /** Botón derecho pulsado ahora (nivel) y pulsación que aún no se ha entregado (M7.3: consume). */
  private consumeLevel = false;
  private consumePending = false;
  /** Botón izquierdo pulsado ahora (nivel) y pulsación pendiente (M8.1: golpe). */
  private primaryLevel = false;
  private primaryPending = false;
  private readonly bindings: DebugBindings;

  /** `held` devuelve los códigos de tecla (event.code) pulsados ahora mismo. */
  constructor(
    private readonly held: () => ReadonlySet<string>,
    private sensitivity: number = MOUSE_LOOK_SENSITIVITY,
  ) {
    this.bindings = new DebugBindings(held);
  }

  /** Ajustes de mirada (M13.3): sensibilidad en rad/píxel e inversión del eje Y. Se aplican desde el tick siguiente. */
  setLookOptions(sensitivity: number, invertY: boolean): void {
    this.sensitivity = sensitivity;
    this.invertY = invertY;
  }

  private invertY = false;

  /** Suma un evento de ratón (píxeles). Nada se descarta: el tick siguiente entrega la suma completa. */
  onMouseMove(dx: number, dy: number): void {
    this.mouseDx += dx;
    this.mouseDy += dy;
  }

  /** Descarta el movimiento acumulado y los botones (cambio de bloqueo o pérdida de foco). */
  onReset(): void {
    this.mouseDx = 0;
    this.mouseDy = 0;
    this.consumeLevel = false;
    this.consumePending = false;
    this.primaryLevel = false;
    this.primaryPending = false;
  }

  /** Botón del ratón pulsado (down) o soltado. El derecho consume (M7.3); el izquierdo golpea (M8.1). */
  onMouseButton(button: number, down: boolean): void {
    if (button === LEFT_BUTTON) {
      this.primaryLevel = down;
      if (down) this.primaryPending = true;
      return;
    }
    if (button !== RIGHT_BUTTON) return;
    this.consumeLevel = down;
    if (down) this.consumePending = true;
  }

  /** Registra una pulsación nueva (sin repeticiones automáticas del teclado). */
  onKeyPress(code: string): void {
    if (code === 'Space') this.jumpPending = true;
    if (code === 'KeyE') this.interactPending = true;
    if (code === 'KeyG') this.dropPending = true;
    if (code === 'KeyQ') this.throwPending = true;
    const slot = SLOT_CODES.indexOf(code);
    if (slot >= 0 && this.cosmeticMode) {
      if (slot < COSMETIC_KEYS) this.cosmeticPending = slot;
    } else if (slot >= 0) this.slotPending = slot;
    this.bindings.onKeyPress(code);
  }

  /** Abre o cierra el selector de cosmético del espejo (M11.3). Cerrarlo descarta una selección pendiente. */
  setCosmeticMode(on: boolean): void {
    this.cosmeticMode = on;
    if (!on) this.cosmeticPending = -1;
  }

  /** Pide la ranura cosmética `index` (0 cabeza, 1 cara, 2 manos) como si se pulsara su tecla (pruebas y selector). */
  pressCosmeticSlot(index: number): void {
    if (this.cosmeticMode && index >= 0 && index < COSMETIC_KEYS) this.cosmeticPending = index;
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
    // E es de nivel: interact mientras la tecla está pulsada (la sim usa el flanco para coger y ocupar, y el nivel
    // para parchear y achicar; PLAN.md M6.4). El pendiente cubre una pulsación más corta que un tick.
    frame.interact = keys.has('KeyE') || this.interactPending;
    this.interactPending = false;
    // G y Q: igual que E (la sim usa el flanco de dropHeld y throwHeld). 1–5: un pulso por pulsación.
    frame.drop = keys.has('KeyG') || this.dropPending;
    this.dropPending = false;
    frame.throw = keys.has('KeyQ') || this.throwPending;
    this.throwPending = false;
    frame.slot = this.slotPending;
    this.slotPending = -1;
    frame.cosmeticSlot = this.cosmeticPending;
    this.cosmeticPending = -1;
    // Botón derecho: nivel mientras está pulsado (el cofre y el kit lo usan así) más pulsación pendiente (banana, ron).
    frame.consume = this.consumeLevel || this.consumePending;
    this.consumePending = false;
    // Botón izquierdo: golpe (M8.1). Nivel mientras está pulsado; la sim detecta el flanco.
    frame.primary = this.primaryLevel || this.primaryPending;
    this.primaryPending = false;
    // Mover el ratón a la derecha (dx > 0) gira a la derecha: el yaw disminuye (ver rightVector en camera.ts).
    // Mover hacia abajo (dy > 0) mira hacia abajo: el pitch disminuye.
    frame.lookYawDelta = -this.mouseDx * this.sensitivity;
    frame.lookPitchDelta = (this.invertY ? 1 : -1) * this.mouseDy * this.sensitivity;
    this.mouseDx = 0;
    this.mouseDy = 0;
    return frame;
  }
}
