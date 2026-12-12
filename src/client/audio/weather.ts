// Lluvia y truenos (PLAN.md M12.2): la lluvia es ruido filtrado cuya ganancia sigue a la tormenta; cada destello del
// reloj de la sim (mismo instante que lightning.ts) suena como trueno retrasado según la distancia del rayo, que es
// determinista (hash del índice del destello).
import { flashTimeS } from '../render/fx/lightning';
import { hash01 } from '../render/views/enemyViews';
import type { Own } from './ledger';
import type { Synth } from './synth';

/** Velocidad del sonido (m/s). */
export const SOUND_SPEED_MS = 343;

/** Distancia del rayo del destello `k` (m): de 400 a 3000, determinista. */
export function thunderDistanceM(k: number): number {
  return 400 + 2600 * hash01(k + 31);
}

/** Retraso del trueno respecto al destello (s): la luz llega al instante, el sonido tarda distancia/343. */
export function thunderDelayS(k: number): number {
  return thunderDistanceM(k) / SOUND_SPEED_MS;
}

/** Volumen del trueno: más fuerte si el rayo está cerca (1 a 400 m, 0,3 a 3000 m). */
export function thunderGain(k: number): number {
  return 0.3 + 0.7 * (1 - (thunderDistanceM(k) - 400) / 2600);
}

export class Weather {
  private readonly rainGain: GainNode;
  private readonly rainSrc: AudioBufferSourceNode;
  private storm: { startS: number } | null = null;
  private nextFlash = 0;

  constructor(
    private readonly ctx: AudioContext,
    ambience: AudioNode,
    white: AudioBuffer,
    own: Own,
    private readonly synth: Synth,
  ) {
    this.rainSrc = own(ctx.createBufferSource());
    this.rainSrc.buffer = white;
    this.rainSrc.loop = true;
    const f = own(ctx.createBiquadFilter());
    f.type = 'bandpass';
    f.frequency.value = 3500;
    f.Q.value = 0.4;
    this.rainGain = own(ctx.createGain());
    this.rainGain.gain.value = 0;
    this.rainSrc.connect(f);
    f.connect(this.rainGain);
    this.rainGain.connect(ambience);
    this.rainSrc.start(ctx.currentTime);
  }

  /**
   * Un frame: lluvia según la tormenta, y trueno para cada destello nuevo del reloj de la sim. `simTimeS` es el reloj
   * de la sim; `storm` la tormenta activa (o null).
   */
  update(storm: { startS: number; durationS: number } | null, simTimeS: number): void {
    const t = this.ctx.currentTime;
    this.rainGain.gain.setTargetAtTime(storm ? 0.22 : 0, t, 1.0);
    if (!storm) {
      this.storm = null;
      return;
    }
    if (!this.storm || this.storm.startS !== storm.startS) {
      this.storm = { startS: storm.startS };
      this.nextFlash = 0;
    }
    // Destellos ya pasados en este frame (un salto de tiempo puede traer varios; se acotan a 3 por frame).
    let played = 0;
    while (played < 3) {
      const k = this.nextFlash;
      const at = flashTimeS({ startS: storm.startS } as never, k);
      if (at > simTimeS || at > storm.startS + storm.durationS) break;
      this.nextFlash += 1;
      played += 1;
      this.synth.playShot({
        noise: { type: 'lowpass', hz: 120, q: 0.7, gain: 1 },
        durS: 3.5,
        gain: 0.5 * thunderGain(k),
        attackS: 0.02,
        delayS: thunderDelayS(k),
        jitter: false,
      });
    }
  }
}
