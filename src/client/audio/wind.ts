// Viento (PLAN.md M12.2): ruido filtrado con frecuencia y ganancia según el viento aparente, y silbido de jarcia
// por encima de 12 m/s.
import { whistleFreqHz, whistleGain, windCutoffHz, windGainFromSpeed } from './mix';
import type { Own } from './ledger';

export class WindAmbience {
  private readonly filter: BiquadFilterNode;
  private readonly gain: GainNode;
  private readonly whistle: OscillatorNode;
  private readonly whistleGainNode: GainNode;
  private readonly sources: AudioScheduledSourceNode[];

  constructor(
    private readonly ctx: AudioContext,
    ambience: AudioNode,
    white: AudioBuffer,
    own: Own,
  ) {
    const src = own(ctx.createBufferSource());
    src.buffer = white;
    src.loop = true;
    this.filter = own(ctx.createBiquadFilter());
    this.filter.type = 'bandpass';
    this.filter.Q.value = 0.9;
    this.filter.frequency.value = windCutoffHz(0);
    this.gain = own(ctx.createGain());
    this.gain.gain.value = 0;
    src.connect(this.filter);
    this.filter.connect(this.gain);
    this.gain.connect(ambience);

    this.whistle = own(ctx.createOscillator());
    this.whistle.type = 'sine';
    this.whistle.frequency.value = whistleFreqHz(12);
    this.whistleGainNode = own(ctx.createGain());
    this.whistleGainNode.gain.value = 0;
    this.whistle.connect(this.whistleGainNode);
    this.whistleGainNode.connect(ambience);

    src.start(ctx.currentTime);
    this.whistle.start(ctx.currentTime);
    this.sources = [src, this.whistle];
  }

  /** Viento aparente (m/s): ruido y silbido siguen su velocidad. */
  update(apparentWindSpeedMs: number): void {
    const t = this.ctx.currentTime;
    this.filter.frequency.setTargetAtTime(windCutoffHz(apparentWindSpeedMs), t, 0.4);
    this.gain.gain.setTargetAtTime(windGainFromSpeed(apparentWindSpeedMs), t, 0.4);
    this.whistle.frequency.setTargetAtTime(whistleFreqHz(apparentWindSpeedMs), t, 0.3);
    this.whistleGainNode.gain.setTargetAtTime(whistleGain(apparentWindSpeedMs), t, 0.3);
  }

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
