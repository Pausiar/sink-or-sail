// Música (PLAN.md M12.4): secuenciador por compases en Re dórico a 96 bpm, con lookahead de 100 ms sobre `currentTime`.
// Capas por intensidad: 0 calma (bajo), 1 isla con peligro (+ acordeón), 2 tormenta (+ percusión), 3 kraken (+ drone
// disonante). Los cambios de intensidad se aplican en el siguiente compás, así que un cambio tarda como mucho un
// compás (2,5 s a 96 bpm).
import type { Own } from './ledger';
import { MIN_ENVELOPE_S } from './mix';

export type Intensity = 0 | 1 | 2 | 3;

export const BPM = 96;
export const STEPS_PER_BAR = 16;
export const STEP_S = 60 / BPM / 4;
export const BAR_S = STEP_S * STEPS_PER_BAR;
export const LOOKAHEAD_S = 0.1;
const TICK_MS = 25;

/** Capa mínima de intensidad para sonar. */
export const LAYER_MIN: Record<'bass' | 'accordion' | 'percussion' | 'kraken', Intensity> = {
  bass: 0,
  accordion: 1,
  percussion: 2,
  kraken: 3,
};

/** Acordes de cada compás (4 compases): Dm, Dm, C, Am. Frecuencias de la raíz (Hz). */
const CHORDS: readonly { root: number; third: number; fifth: number }[] = [
  { root: 146.83, third: 174.61, fifth: 220 },
  { root: 146.83, third: 174.61, fifth: 220 },
  { root: 130.81, third: 164.81, fifth: 196 },
  { root: 110, third: 130.81, fifth: 164.81 },
];

export interface MusicState {
  readonly bpm: number;
  /** Compás actual (contador desde el inicio). */
  readonly bar: number;
  /** Intensidad aplicada y pendiente (se aplica al siguiente compás). */
  readonly intensity: Intensity;
  readonly pending: Intensity;
  /** Tiempo de contexto (s) en que se aplicó la última intensidad. */
  readonly appliedAtS: number;
}

export class Sequencer {
  private step = 0;
  private bar = 0;
  private nextTime = 0;
  private intensity: Intensity = 0;
  private pending: Intensity = 0;
  private appliedAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly krakenBus: GainNode;
  private readonly krakenNodes: AudioNode[] = [];

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
    private readonly own: Own,
    private readonly free: (n: AudioNode) => void,
    private readonly noiseBuf: AudioBuffer,
  ) {
    // Drone del kraken: dos osciladores disonantes con trémolo, siempre activos y con la ganancia a 0 hasta la capa 3.
    this.krakenBus = this.own(ctx.createGain());
    this.krakenBus.gain.value = 0;
    this.krakenBus.connect(out);
    const lfo = this.own(ctx.createOscillator());
    lfo.frequency.value = 4;
    const lfoGain = this.own(ctx.createGain());
    lfoGain.gain.value = 0.03;
    const low = this.own(ctx.createOscillator());
    low.type = 'sawtooth';
    low.frequency.value = 36;
    const high = this.own(ctx.createOscillator());
    high.type = 'sawtooth';
    high.frequency.value = 38.5;
    const g = this.own(ctx.createGain());
    g.gain.value = 0.05;
    lfo.connect(lfoGain);
    lfoGain.connect(g.gain);
    low.connect(g);
    high.connect(g);
    g.connect(this.krakenBus);
    lfo.start();
    low.start();
    high.start();
    this.krakenNodes.push(lfo, lfoGain, low, high, g);
  }

  /** Arranca el secuenciador (timer de 25 ms que rellena las notas de los próximos 100 ms). */
  start(): void {
    if (this.timer !== null) return;
    this.nextTime = this.ctx.currentTime + 0.05;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  /** Pide una intensidad. Se aplica en el siguiente compás (nunca a mitad de compás). */
  setIntensity(i: Intensity): void {
    this.pending = i;
  }

  state(): MusicState {
    return { bpm: BPM, bar: this.bar, intensity: this.intensity, pending: this.pending, appliedAtS: this.appliedAt };
  }

  private tick(): void {
    while (this.nextTime < this.ctx.currentTime + LOOKAHEAD_S) {
      this.scheduleStep(this.nextTime);
      this.nextTime += STEP_S;
      this.step = (this.step + 1) % STEPS_PER_BAR;
      if (this.step === 0) this.bar += 1;
    }
  }

  private scheduleStep(t: number): void {
    if (this.step === 0) {
      // Compás nuevo: aplicar la intensidad pendiente y ajustar el drone.
      if (this.pending !== this.intensity) {
        this.intensity = this.pending;
        this.appliedAt = t;
      }
      this.krakenBus.gain.setValueAtTime(this.intensity >= LAYER_MIN.kraken ? 1 : 0, t);
    }
    const chord = CHORDS[this.bar % CHORDS.length]!;
    const s = this.step;
    if (s % 4 === 0 && this.intensity >= LAYER_MIN.bass) this.bassNote(t, chord.root / 2);
    if (s === 0 && this.intensity >= LAYER_MIN.accordion) this.accordionChord(t, chord);
    if (this.intensity >= LAYER_MIN.percussion) this.percussion(t, s);
  }

  private bassNote(t: number, freq: number): void {
    const osc = this.own(this.ctx.createOscillator());
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const g = this.own(this.ctx.createGain());
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.25, t + MIN_ENVELOPE_S);
    g.gain.linearRampToValueAtTime(0, t + STEP_S * 3.5);
    osc.connect(g);
    g.connect(this.out);
    osc.start(t);
    osc.stop(t + STEP_S * 3.5 + 0.02);
    this.release(osc, [g]);
  }

  private accordionChord(t: number, c: { root: number; third: number; fifth: number }): void {
    const dur = BAR_S * 0.95;
    const f = this.own(this.ctx.createBiquadFilter());
    f.type = 'lowpass';
    f.frequency.value = 1200;
    const g = this.own(this.ctx.createGain());
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.02);
    g.gain.linearRampToValueAtTime(0, t + dur);
    f.connect(g);
    g.connect(this.out);
    const oscs: OscillatorNode[] = [];
    for (const hz of [c.root, c.third, c.fifth]) {
      const o = this.own(this.ctx.createOscillator());
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 0.02);
      oscs.push(o);
    }
    this.release(oscs[oscs.length - 1]!, [f, g, ...oscs.slice(0, -1)]);
  }

  private percussion(t: number, s: number): void {
    if (s === 0 || s === 8) {
      // Bombo: seno que cae de 120 a 40 Hz.
      const o = this.own(this.ctx.createOscillator());
      o.frequency.setValueAtTime(120, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
      const g = this.own(this.ctx.createGain());
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.4, t + MIN_ENVELOPE_S);
      g.gain.linearRampToValueAtTime(0, t + 0.16);
      o.connect(g);
      g.connect(this.out);
      o.start(t);
      o.stop(t + 0.17);
      this.release(o, [g]);
    } else if (s === 4 || s === 12) {
      this.noiseHit(t, 'bandpass', 1800, 0.12, 0.25);
    } else if (s % 2 === 0) {
      this.noiseHit(t, 'highpass', 7000, 0.03, 0.06);
    }
  }

  private noiseHit(t: number, type: BiquadFilterType, hz: number, durS: number, gain: number): void {
    const src = this.own(this.ctx.createBufferSource());
    src.buffer = this.noiseBuf;
    const f = this.own(this.ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = hz;
    const g = this.own(this.ctx.createGain());
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + MIN_ENVELOPE_S);
    g.gain.linearRampToValueAtTime(0, t + durS);
    src.connect(f);
    f.connect(g);
    g.connect(this.out);
    src.start(t, 0, durS + 0.01);
    src.stop(t + durS + 0.02);
    this.release(src, [f, g]);
  }

  /** Libera los nodos de una nota cuando su fuente principal termina. */
  private release(main: AudioScheduledSourceNode, rest: AudioNode[]): void {
    main.onended = () => {
      this.free(main);
      for (const n of rest) this.free(n);
    };
  }

  /** Para el reloj y el drone (al cerrar el motor). */
  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const n of this.krakenNodes) {
      try {
        (n as AudioScheduledSourceNode).stop?.();
      } catch {
        // Ya parada.
      }
      this.free(n);
    }
    this.free(this.krakenBus);
  }
}
