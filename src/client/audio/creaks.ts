// Crujidos de madera (PLAN.md M12.2): osciladores con FM breve más un golpe de ruido filtrado. Disparados por escora y
// aceleración (creakIntensity). Cada crujido toma una voz del pool compartido con los efectos y libera sus nodos al
// terminar.
import { creakRatePerS } from './mix';
import type { NodeLedger } from './ledger';
import type { Synth } from './synth';

export class Creaks {
  private readonly active = new Set<number>();

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
    private readonly white: AudioBuffer,
    private readonly synth: Synth,
    private readonly ledger: NodeLedger,
    private readonly rng: () => number,
  ) {}

  /** Lanza crujidos al azar según la intensidad (0..1) y el tiempo transcurrido (s). Determinista con el generador. */
  update(intensity: number, dtS: number): void {
    const p = creakRatePerS(intensity) * Math.min(dtS, 0.25);
    if (this.rng() < p) this.trigger(0.2 + 0.3 * this.rng());
  }

  /** Crujidos vivos (para pruebas). */
  count(): number {
    return this.active.size;
  }

  /** Dispara un crujido de nivel `level` (0..1). Si el pool está lleno y no es de los más fuertes, no suena. */
  trigger(level: number): void {
    const got = this.synth.pool.acquire(level);
    if (!got) return;
    if (got.stolen !== null) this.synth.stealVoice(got.stolen);
    const id = got.id;
    const own = this.ledger.own;
    const t = this.ctx.currentTime;
    const dur = 0.25 + 0.2 * this.rng();

    const carrier = own(this.ctx.createOscillator());
    carrier.type = 'sawtooth';
    carrier.frequency.value = 90 + 90 * this.rng();
    const mod = own(this.ctx.createOscillator());
    mod.frequency.value = 25 + 25 * this.rng();
    const modGain = own(this.ctx.createGain());
    modGain.gain.value = 40;
    mod.connect(modGain);
    modGain.connect(carrier.frequency);

    const noise = own(this.ctx.createBufferSource());
    noise.buffer = this.white;
    const bp = own(this.ctx.createBiquadFilter());
    bp.type = 'bandpass';
    bp.frequency.value = 1200 + 800 * this.rng();
    bp.Q.value = 2;
    const noiseGain = own(this.ctx.createGain());
    noiseGain.gain.value = 0.6;
    noise.connect(bp);
    bp.connect(noiseGain);

    const env = own(this.ctx.createGain());
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level * 0.5, t + 0.02);
    env.gain.linearRampToValueAtTime(0, t + dur);
    carrier.connect(env);
    noiseGain.connect(env);
    env.connect(this.out);

    const all = [carrier, mod, modGain, noise, bp, noiseGain, env];
    carrier.onended = () => {
      this.active.delete(id);
      this.synth.releaseVoice(id);
      for (const n of all) this.ledger.free(n);
    };
    carrier.start(t);
    mod.start(t);
    carrier.stop(t + dur);
    mod.stop(t + dur);
    noise.start(t, this.rng() * 0.5);
    noise.stop(t + dur);
    this.active.add(id);
    this.synth.registerVoice(id, () => {
      try {
        carrier.stop();
        mod.stop();
        noise.stop();
      } catch {
        // Ya parado.
      }
    });
  }
}
