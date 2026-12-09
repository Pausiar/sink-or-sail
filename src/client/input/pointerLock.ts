// Entrada de ratón y teclado para la cámara de depuración.
// Pointer lock sobre el canvas: click bloquea, Esc suelta (lo hace el navegador).
// Al perder foco o soltar el bloqueo se limpian las teclas para no dejarlas pegadas.

export interface PointerLockOptions {
  /** Se llama al pulsar una tecla (no en repeticiones). Recibe event.code, p. ej. 'F1'. */
  onKeyPress?: (code: string) => void;
}

export interface MouseDelta {
  dx: number;
  dy: number;
}

export class PointerLockInput {
  private readonly keys = new Set<string>();
  private dx = 0;
  private dy = 0;
  private readonly onKeyPress: ((code: string) => void) | undefined;

  private readonly handleClick = (): void => {
    if (this.locked) return;
    // requestPointerLock puede devolver promesa que se rechaza si el navegador lo niega.
    const req = this.canvas.requestPointerLock() as unknown;
    if (req instanceof Promise) req.catch(() => {});
  };

  private readonly handleLockChange = (): void => {
    // Al cambiar el bloqueo descartamos teclas y movimiento acumulado.
    this.clear();
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (!this.locked) return;
    this.dx += e.movementX;
    this.dy += e.movementY;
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
    canvas.addEventListener('click', this.handleClick);
    document.addEventListener('pointerlockchange', this.handleLockChange);
    document.addEventListener('mousemove', this.handleMouseMove);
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

  /** Devuelve el movimiento de ratón acumulado desde la última llamada y lo reinicia. */
  consumeMouseDelta(): MouseDelta {
    const delta = { dx: this.dx, dy: this.dy };
    this.dx = 0;
    this.dy = 0;
    return delta;
  }

  /** Olvida teclas y movimiento pendiente. */
  clear(): void {
    this.keys.clear();
    this.dx = 0;
    this.dy = 0;
  }

  dispose(): void {
    this.canvas.removeEventListener('click', this.handleClick);
    document.removeEventListener('pointerlockchange', this.handleLockChange);
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleLockChange);
    if (this.locked) document.exitPointerLock();
    this.clear();
  }
}
