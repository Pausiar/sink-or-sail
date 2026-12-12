// Mar (PLAN.md M12.2): ruido rosa filtrado en paso banda con modulación lenta, y rompientes cerca de las islas
// (ruido grave en un PannerNode HRTF colocado en la isla más cercana).
import { breakerGain } from './mix';
import type { Own } from './ledger';

export interface OceanInput {
  readonly stormOn: boolean;
  readonly shoreDistM: number | null;
  readonly nearIsland: { readonly x: number; readonly z: number } | null;
}

export class OceanAmbience {
  private readonly level: GainNode;
  private readonly breakers: GainNode;
  private readonly panner: PannerNode;
  private readonly sources: AudioScheduledSourceNode[] = [];

  constructor(
    private readonly ctx: AudioContext,
    ambience: AudioNode,
    pink: AudioBuffer,
    own: Own,
  ) {
    // Olas: ruido rosa → paso banda (cuerpo del mar) → nivel con modulación lenta de 0,08 Hz.
    const src = own(ctx.createBufferSource());
    src.buffer = pink;
    src.loop = true;
    const band = own(ctx.createBiquadFilter());
    band.type = 'bandpass';
    band.frequency.value = 260;
    band.Q.value = 0.6;
    this.level = own(ctx.createGain());
    this.level.gain.value = 0.22;
    const lfo = own(ctx.createOscillator());
    lfo.frequency.value = 0.08;
    const lfoGain = own(ctx.createGain());
    lfoGain.gain.value = 0.06;
    src.connect(band);
    band.connect(this.level);
    lfo.connect(lfoGain);
    lfoGain.connect(this.level.gain);
    this.level.connect(ambience);

    // Rompientes: ruido rosa más grave, en un panner HRTF situado en la isla más cercana.
    const brk = own(ctx.createBufferSource());
    brk.buffer = pink;
    brk.loop = true;
    brk.playbackRate.value = 0.8;
    const lp = own(ctx.createBiquadFilter());
    lp.type = 'lowpass';
    lp.frequency.value = 600;
    this.breakers = own(ctx.createGain());
    this.breakers.gain.value = 0;
    this.panner = own(ctx.createPanner());
    this.panner.panningModel = 'HRTF';
    this.panner.distanceModel = 'inverse';
    this.panner.refDistance = 60;
    this.panner.rolloffFactor = 1;
    brk.connect(lp);
    lp.connect(this.breakers);
    this.breakers.connect(this.panner);
    this.panner.connect(ambience);

    const start = ctx.currentTime;
    src.start(start);
    brk.start(start);
    lfo.start(start);
    this.sources.push(src, brk, lfo);
  }

  /** Actualiza el mar: más fuerte en tormenta; rompientes según la distancia a la orilla. Solo lee estado. */
  update(input: OceanInput): void {
    const t = this.ctx.currentTime;
    this.level.gain.setTargetAtTime(input.stormOn ? 0.45 : 0.22, t, 0.6);
    this.breakers.gain.setTargetAtTime(breakerGain(input.shoreDistM) * (input.stormOn ? 1.4 : 1), t, 0.3);
    if (input.nearIsland) {
      this.panner.positionX.value = input.nearIsland.x;
      this.panner.positionY.value = 0;
      this.panner.positionZ.value = input.nearIsland.z;
    }
  }

  /** Para las fuentes continuas (al cerrar el motor). */
  stop(): void {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // Ya parada.
      }
    }
  }
}
