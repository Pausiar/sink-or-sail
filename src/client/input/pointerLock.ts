// Entrada de ratón y teclado del cliente (DOM). Pointer lock sobre el canvas: click bloquea, Esc suelta (lo hace el navegador).
// Cada movimiento de ratón con el bloqueo activo se entrega al instante por `onMouseMove`, sin acumular aquí:
// el acumulado entre ticks lo lleva LocalInput, así ningún movementX/Y se pierde.
// Al perder foco o soltar el bloqueo se limpian las teclas para no dejarlas pegadas y se avisa con `onReset`.

export interface PointerLockOptions {
  /** Se llama al pulsar una tecla (no en repeticiones). Recibe event.code, p. ej. 'F1'. */
  onKeyPress?: (code: string) => void;
  /** Se llama con cada evento de ratón mientras el bloqueo está activo (movementX/Y en píxeles). */
  onMouseMove?: (dx: number, dy: number) => void;
  /** Botones del ratón (0 izquierdo, 2 derecho) al pulsar o soltar, con el bloqueo activo (M7.3: consumir). */
  onMouseButton?: (button: number, down: boolean) => void;
  /** Se llama al limpiar (cambio de bloqueo, foco o visibilidad): el receptor descarta lo acumulado. */
  onReset?: () => void;
}

export class PointerLockInput {
  private readonly keys = new Set<string>();
  private readonly onKeyPress: ((code: string) => void) | undefined;
  private readonly onMouseMove: ((dx: number, dy: number) => void) | undefined;
  private readonly onMouseButton: ((button: number, down: boolean) => void) | undefined;
  private readonly onReset: (() => void) | undefined;

  private readonly handleClick = (): void => {
    if (this.locked) return;
    // requestPointerLock puede devolver promesa que se rechaza si el navegador lo niega.
    const req = this.canvas.requestPointerLock() as unknown;
    if (req instanceof Promise) req.catch(() => {});
  };

  private readonly handleLockChange = (): void => {
    // Al cambiar el bloqueo descartamos teclas y el movimiento pendiente de quien lo acumula.
    this.clear();
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (!this.locked) return;
    this.onMouseMove?.(e.movementX, e.movementY);
  };

  private readonly handleMouseDown = (e: MouseEvent): void => {
    if (this.locked) this.onMouseButton?.(e.button, true);
  };

  private readonly handleMouseUp = (e: MouseEvent): void => {
    if (this.locked) this.onMouseButton?.(e.button, false);
  };

  /** Con el bloqueo activo, el clic derecho consume y no abre el menú del navegador. */
  private readonly handleContextMenu = (e: Event): void => {
    if (this.locked) e.preventDefault();
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'F1') e.preventDefault(); // evita la ayuda del navegador
    this.keys.add(e.code);
    if (!e.repeat) this.onKeyPress?.(e.code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleVisibility = (): void => {
    if (document.visibilityState === 'hidden') this.clear();
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: PointerLockOptions = {},
  ) {
    this.onKeyPress = options.onKeyPress;
    this.onMouseMove = options.onMouseMove;
    this.onMouseButton = options.onMouseButton;
    this.onReset = options.onReset;
    canvas.addEventListener('click', this.handleClick);
    document.addEventListener('pointerlockchange', this.handleLockChange);
    document.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('mousedown', this.handleMouseDown);
    document.addEventListener('mouseup', this.handleMouseUp);
    document.addEventListener('contextmenu', this.handleContextMenu);
    document.addEventListener('visibilitychange', this.handleVisibility);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleLockChange);
  }

  /** True si el canvas tiene el pointer lock activo. */
  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** Teclas (event.code) pulsadas ahora mismo. Solo lectura. */
  get pressedKeys(): ReadonlySet<string> {
    return this.keys;
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** Olvida teclas pulsadas y avisa al receptor para que descarte su acumulado. */
  clear(): void {
    this.keys.clear();
    this.onReset?.();
  }

  dispose(): void {
    this.canvas.removeEventListener('click', this.handleClick);
    document.removeEventListener('pointerlockchange', this.handleLockChange);
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('mousedown', this.handleMouseDown);
    document.removeEventListener('mouseup', this.handleMouseUp);
    document.removeEventListener('contextmenu', this.handleContextMenu);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleLockChange);
    if (this.locked) document.exitPointerLock();
    this.clear();
  }
}
