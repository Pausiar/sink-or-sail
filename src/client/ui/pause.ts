// Fases de la aplicación (título, partida, pausa) y la pantalla de pausa (PLAN.md M13.3).
// La transición es una función pura (probada en unitario). La sim solo avanza en 'playing'.

export type AppPhase = 'menu' | 'playing' | 'paused';

/** Eventos que cambian la fase: Zarpar, Esc (o soltar el pointer lock), P, Seguir y Menú. */
export type FlowEvent = 'start' | 'escape' | 'lockLost' | 'toggle' | 'resume' | 'toMenu';

/**
 * Siguiente fase. Esc y la pérdida del pointer lock pausan la partida; P alterna; "Seguir" reanuda.
 * En pausa, Esc no hace nada (solo P o "Seguir" reanudan, así un Esc no reanuda sin querer).
 */
export function nextPhase(phase: AppPhase, event: FlowEvent): AppPhase {
  if (event === 'toMenu') return 'menu';
  switch (phase) {
    case 'menu':
      return event === 'start' ? 'playing' : 'menu';
    case 'playing':
      if (event === 'escape' || event === 'lockLost' || event === 'toggle') return 'paused';
      return 'playing';
    case 'paused':
      if (event === 'toggle' || event === 'resume') return 'playing';
      return 'paused';
  }
}

/** Pantalla de pausa: Seguir, Ajustes y Menú. Visible solo en 'paused'. */
export class PauseOverlay {
  readonly el: HTMLDivElement;

  constructor(
    parent: HTMLElement,
    private readonly actions: { resume: () => void; settings: () => void; howTo: () => void; toMenu: () => void },
  ) {
    this.el = document.createElement('div');
    this.el.className = 'sos-pause sos-ui';
    this.el.hidden = true;
    const title = document.createElement('h2');
    title.textContent = 'Pausa';
    this.el.appendChild(title);
    const list = document.createElement('div');
    list.className = 'sos-list';
    list.appendChild(this.button('Seguir', () => this.actions.resume()));
    list.appendChild(this.button('Ajustes', () => this.actions.settings()));
    list.appendChild(this.button('Cómo jugar', () => this.actions.howTo()));
    list.appendChild(this.button('Menú', () => this.actions.toMenu()));
    this.el.appendChild(list);
    parent.appendChild(this.el);
  }

  show(): void {
    this.el.hidden = false;
    (this.el.querySelector('button') as HTMLButtonElement | null)?.focus();
  }

  hide(): void {
    this.el.hidden = true;
  }

  private button(text: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sos-button';
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }
}
