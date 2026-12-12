// Fin de partida (PLAN.md M13.4 y §2.9): cinemática corta, luego resultados con "Otra vez", "Misma semilla" y "Menú".
// Las cifras salen de la sim (estado y eventos). Lo que no es medible con los eventos actuales se omite y se dice en NOTES.md.
import { TUNING } from '../../shared/tuning';
import type { SimEvent } from '../../sim/simulation';

export type RunOutcome = 'won' | 'lost';
export type KrakenResult = 'no apareció' | 'repelido' | 'ganó';

/** Cifras de la partida que muestra la pantalla de resultados. */
export interface RunSummary {
  readonly outcome: RunOutcome;
  readonly timeS: number;
  readonly holesOpened: number;
  readonly holesPatched: number;
  readonly enemiesKilled: number;
  readonly doubloons: number;
  readonly structure: number;
  readonly kraken: KrakenResult;
}

/** Rango cómico (§2.9): derrota = "Comida de peces"; victoria según estructura y tiempo. */
export function rankOf(outcome: RunOutcome, structure: number, timeS: number): string {
  if (outcome === 'lost') return 'Comida de peces';
  const t = TUNING.ui;
  if (structure >= t.almiranteMinStructure && timeS < t.almiranteMaxTimeS) return 'Almirante';
  if (structure >= t.capitanMinStructure) return 'Capitán';
  return 'Grumete';
}

/** "mm:ss" para el tiempo de partida. */
export function formatClock(timeS: number): string {
  const total = Math.max(0, Math.floor(timeS));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Cuenta lo que pasa en la partida a partir de los eventos de la sim (uno por partida). */
export class RunStats {
  holesOpened = 0;
  holesPatched = 0;
  enemiesKilled = 0;
  private krakenSeen = false;
  private krakenRetreated = false;

  onEvents(events: readonly SimEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'HoleOpened':
          this.holesOpened += 1;
          break;
        case 'HolePatched':
          this.holesPatched += 1;
          break;
        case 'EnemyKilled':
          this.enemiesKilled += 1;
          break;
        case 'KrakenWarning':
        case 'TentacleWarn':
          this.krakenSeen = true;
          break;
        case 'KrakenRetreat':
          this.krakenRetreated = true;
          break;
        default:
          break;
      }
    }
  }

  /** Resultado del kraken: no apareció, repelido (se retiró) o ganó (apareció y la partida se perdió sin retirada). */
  kraken(outcome: RunOutcome): KrakenResult {
    if (!this.krakenSeen) return 'no apareció';
    if (this.krakenRetreated) return 'repelido';
    return outcome === 'lost' ? 'ganó' : 'repelido';
  }
}

/** Cinemática del fin: 5 s de texto sobre la escena (versión sencilla: sin fuegos artificiales ni cámara especial). */
export function cinematicLine(outcome: RunOutcome): string {
  return outcome === 'won' ? 'Llegada al puerto' : 'El barco se hunde';
}

export interface ResultsActions {
  again(): void;
  sameSeed(): void;
  menu(): void;
}

export class ResultsScreen {
  readonly el: HTMLDivElement;
  private readonly cinematic: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private readonly buttons: HTMLButtonElement[] = [];
  private startMs = 0;
  private showing = false;
  private inResults = false;

  constructor(parent: HTMLElement, private readonly actions: ResultsActions) {
    this.el = document.createElement('div');
    this.el.className = 'sos-results sos-ui';
    this.el.hidden = true;
    this.el.dataset.testid = 'results';
    this.el.addEventListener('keydown', (e) => this.onKey(e));
    this.cinematic = document.createElement('div');
    this.cinematic.className = 'sos-cinematic';
    this.el.appendChild(this.cinematic);
    this.panel = document.createElement('div');
    this.panel.className = 'sos-results-panel';
    this.panel.hidden = true;
    this.el.appendChild(this.panel);
    parent.appendChild(this.el);
  }

  /** Empieza la cinemática con la partida terminada. */
  show(outcome: RunOutcome, nowMs: number): void {
    this.showing = true;
    this.inResults = false;
    this.startMs = nowMs;
    this.el.hidden = false;
    this.cinematic.hidden = false;
    this.cinematic.textContent = cinematicLine(outcome);
    this.cinematic.dataset.outcome = outcome;
    this.panel.hidden = true;
  }

  hide(): void {
    this.showing = false;
    this.inResults = false;
    this.el.hidden = true;
  }

  get visible(): boolean {
    return this.showing;
  }

  /** Llamar cada frame: pasa de la cinemática a los resultados cuando se cumple el tiempo. */
  tick(nowMs: number, summary: RunSummary | null): void {
    if (!this.showing || this.inResults || summary === null) return;
    if (nowMs - this.startMs < TUNING.ui.resultsCinematicS * 1000) return;
    this.inResults = true;
    this.cinematic.hidden = true;
    this.renderResults(summary);
    this.panel.hidden = false;
    this.buttons[0]?.focus();
  }

  private renderResults(s: RunSummary): void {
    this.panel.replaceChildren();
    const title = document.createElement('h2');
    title.textContent = s.outcome === 'won' ? 'VICTORIA' : 'DERROTA';
    this.panel.appendChild(title);
    const rank = document.createElement('p');
    rank.className = 'sos-rank';
    rank.textContent = `Rango: ${rankOf(s.outcome, s.structure, s.timeS)}`;
    this.panel.appendChild(rank);
    const list = document.createElement('dl');
    list.className = 'sos-stats';
    const rows: [string, string][] = [
      ['Tiempo', formatClock(s.timeS)],
      ['Agujeros abiertos / parcheados', `${s.holesOpened} / ${s.holesPatched}`],
      ['Enemigos noqueados', String(s.enemiesKilled)],
      ['Doblones', String(s.doubloons)],
      ['Estructura final', `${s.structure} / 100`],
      ['Kraken', s.kraken],
    ];
    for (const [k, v] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      list.append(dt, dd);
    }
    this.panel.appendChild(list);
    const actions = document.createElement('div');
    actions.className = 'sos-list sos-results-actions';
    this.buttons.length = 0;
    const make = (text: string, fn: () => void): void => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sos-button';
      b.textContent = text;
      b.addEventListener('click', fn);
      this.buttons.push(b);
      actions.appendChild(b);
    };
    make('Otra vez', () => this.actions.again());
    make('Misma semilla', () => this.actions.sameSeed());
    make('Menú', () => this.actions.menu());
    this.panel.appendChild(actions);
  }

  /** Flechas arriba y abajo mueven el foco entre los botones de resultados. */
  private onKey(e: KeyboardEvent): void {
    if (!this.inResults) return;
    const dir = e.code === 'ArrowDown' ? 1 : e.code === 'ArrowUp' ? -1 : 0;
    if (dir === 0) return;
    e.preventDefault();
    const i = this.buttons.indexOf(document.activeElement as HTMLButtonElement);
    const n = this.buttons.length;
    this.buttons[i < 0 ? 0 : (i + dir + n) % n]?.focus();
  }
}
