// Buses del audio (PLAN.md M12.1): music, sfx, ambience y ui → máster → limitador → salida. Cada bus tiene un
// AnalyserNode para medir picos y RMS (lo lee el hook de pruebas `__game.audio()`).
import { BUS_NAMES, MASTER_CEILING_DB, type BusName } from './mix';

export interface Buses {
  readonly inputs: Record<BusName, GainNode>;
  readonly master: GainNode;
  readonly limiter: DynamicsCompressorNode;
  readonly analysers: Record<BusName | 'master', AnalyserNode>;
}

/** Ganancia inicial de cada bus (lineal). Los ajustes (M13) la cambian con `setBusVolume`. */
const BUS_DEFAULT: Record<BusName, number> = { music: 0.7, sfx: 0.9, ambience: 0.8, ui: 0.8 };

/**
 * Crea los buses y la cadena de salida. `own` registra cada nodo para contar los vivos (sin fugas).
 * El limitador es un compresor con ratio 20 y umbral en el techo: aproxima un limitador de cresta. Se mide con el
 * AnalyserNode del máster, no se supone.
 */
/** Ganancia del máster antes del limitador (lineal). Pausa la atenúa y la reanuda a este valor. */
export const MASTER_GAIN = 0.7;

export function createBuses(
  ctx: AudioContext,
  destination: AudioNode,
  own: <T extends AudioNode>(n: T) => T,
): Buses {
  const limiter = own(ctx.createDynamicsCompressor());
  limiter.threshold.value = MASTER_CEILING_DB;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.05;

  const master = own(ctx.createGain());
  master.gain.value = MASTER_GAIN;
  master.connect(limiter);

  const outAnalyser = own(ctx.createAnalyser());
  outAnalyser.fftSize = 2048;
  limiter.connect(outAnalyser);
  outAnalyser.connect(destination);

  const inputs = {} as Record<BusName, GainNode>;
  const analysers = { master: outAnalyser } as Record<BusName | 'master', AnalyserNode>;
  for (const name of BUS_NAMES) {
    const g = own(ctx.createGain());
    g.gain.value = BUS_DEFAULT[name];
    g.connect(master);
    const an = own(ctx.createAnalyser());
    an.fftSize = 2048;
    g.connect(an);
    inputs[name] = g;
    analysers[name] = an;
  }
  return { inputs, master, limiter, analysers };
}

/** Volumen de un bus (0..1 lineal). Lo usa el menú de ajustes (M13). */
export function setBusVolume(buses: Buses, name: BusName, volume: number, ctx: AudioContext): void {
  buses.inputs[name].gain.setTargetAtTime(Math.max(0, Math.min(1, volume)), ctx.currentTime, 0.05);
}
