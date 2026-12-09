/** Ganchos de prueba expuestos como `window.__game`. Se instalan solo desde main.ts en DEV o VITE_TEST=1. */

/** Tiempos medidos por el cliente (ms). */
export interface PerfSample {
  /** Tiempo gastado en la sim en el último frame (o en la última llamada a step). */
  simMs: number;
  /** Tiempo de render del último frame. */
  renderMs: number;
  /** Frames de rAF renderizados desde el arranque. */
  frames: number;
}

/** Contrato de `window.__game` en M0. */
export interface GameHooks {
  /** true cuando la sim está creada y se ha dibujado el primer frame. */
  readonly ready: boolean;
  readonly seed: number;
  pause(): void;
  resume(): void;
  /** Avanza n ticks de sim de forma síncrona (funciona en pausa) y renderiza. */
  step(n: number): void;
  /** Copia JSON del estado de la sim. */
  state(): unknown;
  hash(): number;
  /** Eventos desde la última lectura. Vacío hasta que la sim exponga su cola de eventos. */
  events(): unknown[];
  perf(): PerfSample;
}

declare global {
  interface Window {
    __game?: GameHooks;
  }
}

/** Instala `window.__game`. El llamador decide la condición (DEV o VITE_TEST). */
export function installTestHooks(hooks: GameHooks): void {
  window.__game = hooks;
}
