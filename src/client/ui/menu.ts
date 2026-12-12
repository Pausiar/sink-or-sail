// Título del juego (PLAN.md M13.1): fondo 3D del mar al atardecer (lo dibuja main.ts), título, Zarpar, Semilla,
// Ajustes y Cómo jugar. Navegable con flechas y Enter, y con ratón. No toca la sim: solo llama a las acciones.

export interface MenuActions {
  /** Zarpar: el texto de semilla puede estar vacío (semilla aleatoria). */
  start(seedText: string): void;
  settings(): void;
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
    const howTo = this.button('Cómo jugar', () => {
      this.note.textContent = 'Próximamente.';
    });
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
