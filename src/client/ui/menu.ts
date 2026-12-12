// Título del juego (PLAN.md M13.1): fondo 3D del mar al atardecer (lo dibuja main.ts), título, Zarpar, Semilla,
// Ajustes y Cómo jugar. Navegable con flechas y Enter, y con ratón. No toca la sim: solo llama a las acciones.

export interface MenuActions {
  /** Zarpar: el texto de semilla puede estar vacío (semilla aleatoria). */
  start(seedText: string): void;
  settings(): void;
  howTo(): void;
}

/** Semilla desde texto: vacío = aleatoria (null); número = ese número; otro texto = hash estable (FNV-1a, 31 bits). */
export function parseSeed(text: string): number | null {
  const t = text.trim();
  if (t === '') return null;
  if (/^\d+$/.test(t)) {
    const n = Number(t);
    if (n >= 1 && n <= 2 ** 31 - 2) return n;
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 1) % (2 ** 31 - 2) + 1;
}

export class MainMenu {
  readonly el: HTMLDivElement;
  readonly seedInput: HTMLInputElement;
  private readonly focusables: HTMLElement[];
  private readonly note: HTMLParagraphElement;

  constructor(parent: HTMLElement, private readonly actions: MenuActions, initialSeed: string) {
    this.el = document.createElement('div');
    this.el.className = 'sos-menu sos-ui';
    this.el.hidden = true;
    this.el.addEventListener('keydown', (e) => this.onKey(e));

    const title = document.createElement('h1');
    title.className = 'sos-title';
    title.textContent = '¿Llegamos Ya, Capitán?';
    this.el.appendChild(title);

    const list = document.createElement('div');
    list.className = 'sos-list';

    const play = this.button('Zarpar', () => this.startFromForm());
    play.classList.add('sos-primary');
    list.appendChild(play);

    const seedRow = document.createElement('label');
    seedRow.className = 'sos-seed';
    const seedLabel = document.createElement('span');
    seedLabel.textContent = 'Semilla (opcional)';
    this.seedInput = document.createElement('input');
    this.seedInput.type = 'text';
    this.seedInput.maxLength = 12;
    this.seedInput.placeholder = 'aleatoria';
    this.seedInput.value = initialSeed;
    this.seedInput.addEventListener('keydown', (e) => {
      if (e.code === 'Enter') {
        e.preventDefault();
        this.startFromForm();
      }
    });
    seedRow.append(seedLabel, this.seedInput);
    list.appendChild(seedRow);

    const settings = this.button('Ajustes', () => this.actions.settings());
    list.appendChild(settings);
    const howTo = this.button('Cómo jugar', () => this.actions.howTo());
    list.appendChild(howTo);
    this.el.appendChild(list);

    this.note = document.createElement('p');
    this.note.className = 'sos-note';
    this.el.appendChild(this.note);

    this.focusables = [play, this.seedInput, settings, howTo];
    parent.appendChild(this.el);
  }

  show(): void {
    this.el.hidden = false;
    this.focusables[0]!.focus();
  }

  hide(): void {
    this.el.hidden = true;
  }

  private startFromForm(): void {
    this.actions.start(this.seedInput.value);
  }

  private button(text: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sos-button';
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }

  /** Flechas mueven el foco entre elementos; Enter lo activa (botones y campo de semilla). */
  private onKey(e: KeyboardEvent): void {
    const dir = e.code === 'ArrowDown' || e.code === 'ArrowRight' ? 1 : e.code === 'ArrowUp' || e.code === 'ArrowLeft' ? -1 : 0;
    if (dir === 0) return;
    // Dentro del campo de semilla, izquierda y derecha siguen moviendo el cursor.
    if (e.target === this.seedInput && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) return;
    e.preventDefault();
    const i = this.focusables.indexOf(document.activeElement as HTMLElement);
    const n = this.focusables.length;
    const next = i < 0 ? 0 : (i + dir + n) % n;
    this.focusables[next]!.focus();
  }
}

/** Controles y consejos (M13.4): una pantalla, accesible desde el título y la pausa. */
export const HOW_TO_CONTROLS: readonly [string, string][] = [
  ['W A S D', 'andar'],
  ['Espacio', 'saltar'],
  ['Shift', 'correr'],
  ['Ratón', 'mirar'],
  ['Clic izquierdo', 'golpear o usar'],
  ['E (mantener)', 'interactuar: tapar agujeros, achicar, tirar del timón'],
  ['R / F', 'izar / arriar la vela'],
  ['X', 'echar o levantar el ancla'],
  ['1 a 5', 'elegir objeto del inventario'],
  ['H', 'ocultar o mostrar el HUD'],
  ['Esc o P', 'pausa'],
];

export const HOW_TO_TIPS: readonly string[] = [
  'Las tablas tapan agujeros. Mantén E.',
  'La brújula de arriba marca el puerto: sigue su dirección.',
  'Con tormenta el mar se levanta: arría la vela (F) si el barco escora mucho.',
  'Con el aviso del kraken, cambia de rumbo y sal de su zona.',
];

/** Pantalla "Cómo jugar": controles y consejos. Un botón para volver. */
export class HowToScreen {
  readonly el: HTMLDivElement;

  constructor(parent: HTMLElement, private readonly onBack: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'sos-panel sos-ui sos-howto';
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Cómo jugar');
    const title = document.createElement('h2');
    title.textContent = 'Cómo jugar';
    this.el.appendChild(title);
    const list = document.createElement('dl');
    list.className = 'sos-stats';
    for (const [k, v] of HOW_TO_CONTROLS) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      list.append(dt, dd);
    }
    this.el.appendChild(list);
    const tips = document.createElement('ul');
    tips.className = 'sos-tips';
    for (const t of HOW_TO_TIPS) {
      const li = document.createElement('li');
      li.textContent = t;
      tips.appendChild(li);
    }
    this.el.appendChild(tips);
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'sos-button';
    back.textContent = 'Volver';
    back.addEventListener('click', () => this.onBack());
    this.el.appendChild(back);
    this.el.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onBack();
      }
    });
    parent.appendChild(this.el);
  }

  open(): void {
    this.el.hidden = false;
    (this.el.querySelector('button') as HTMLButtonElement | null)?.focus();
  }

  close(): void {
    this.el.hidden = true;
  }
}
