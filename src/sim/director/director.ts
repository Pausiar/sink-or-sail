// Director de la partida (PLAN.md M10.1). Módulo puro y determinista: todo sale de RngStreams(semilla).'director'.
// Al crear la partida se tiran el dado del kraken (50 %) y los intentos de ataque de tiburón (cada 70–120 s desde el
// minuto 3). La aparición del kraken está fijada a t = 720 s; la tirada va al crear para que el calendario de
// tormentas pueda evitarla (ver `stormAvoidWindow`). Ninguna lógica de la sim se decide aquí: solo cuándo.

import { RngStreams } from '../core/rng';
import { TUNING } from '../../shared/tuning';

const D = TUNING.director;

/** Intervalo (s) en el que no puede haber tormenta. */
export interface TimeWindow {
  readonly fromS: number;
  readonly toS: number;
}

/** Evento del director que cae en el tiempo consultado. */
export type DirectorEvent = { readonly type: 'KrakenAppear'; readonly timeS: number } | { readonly type: 'SharkAttack'; readonly timeS: number };

export class Director {
  /** true si el dado del kraken salió (50 %). */
  readonly krakenRolled: boolean;
  /** Tiempos (s) de los intentos de ataque de tiburón, ascendentes. */
  readonly sharkAttackTimesS: readonly number[];
  private cursor = 0;
  private krakenDone = false;
  private clockS = 0;

  private constructor(krakenRolled: boolean, sharkAttackTimesS: readonly number[]) {
    this.krakenRolled = krakenRolled;
    this.sharkAttackTimesS = sharkAttackTimesS;
  }

  /** Crea el director de una partida. Mismo seed, mismo calendario. */
  static create(seed: number): Director {
    const rng = new RngStreams(seed).stream('director');
    const krakenRolled = rng.chance(D.krakenChance);
    const times: number[] = [];
    let t = D.sharkFirstMinS + rng.range(D.sharkIntervalMinS, D.sharkIntervalMaxS);
    for (let i = 0; i < D.sharkScheduleCount; i++) {
      times.push(t);
      t += rng.range(D.sharkIntervalMinS, D.sharkIntervalMaxS);
    }
    return new Director(krakenRolled, times);
  }

  /** Aparición del kraken (s), o null si no salió. */
  get krakenAppearS(): number | null {
    return this.krakenRolled ? D.krakenTimeS : null;
  }

  /**
   * Intervalo que el calendario de tormentas no puede tocar: ±krakenGuardS alrededor de la aparición del kraken.
   * null si no hay kraken en esta partida.
   */
  stormAvoidWindow(): TimeWindow | null {
    if (!this.krakenRolled) return null;
    return { fromS: D.krakenTimeS - D.krakenGuardS, toS: D.krakenTimeS + D.krakenGuardS };
  }

  /** Avanza el reloj del director hasta timeS y devuelve los eventos que caen en (antes, timeS]. */
  advanceTo(timeS: number): DirectorEvent[] {
    if (!(timeS >= this.clockS)) throw new Error('Director.advanceTo: el tiempo no puede retroceder');
    const out: DirectorEvent[] = [];
    while (this.cursor < this.sharkAttackTimesS.length && this.sharkAttackTimesS[this.cursor]! <= timeS) {
      out.push({ type: 'SharkAttack', timeS: this.sharkAttackTimesS[this.cursor]! });
      this.cursor += 1;
    }
    const appear = this.krakenAppearS;
    if (appear !== null && !this.krakenDone && appear <= timeS) {
      this.krakenDone = true;
      out.push({ type: 'KrakenAppear', timeS: appear });
    }
    this.clockS = timeS;
    return out.sort((a, b) => a.timeS - b.timeS);
  }

  /** Tiempo (s) hasta el que se ha avanzado el reloj. */
  get timeS(): number {
    return this.clockS;
  }
}
