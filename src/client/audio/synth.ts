// Síntesis de efectos en WebAudio (PLAN.md M12.3): disparos de un solo golpe con pool de voces, y bucles (agujeros,
// instrumentos sostenidos). Todo sale de osciladores y ruido; ningún archivo. Envolventes de ataque y release ≥ 5 ms.
import type { Own } from './ledger';
import { MIN_ENVELOPE_S, ShuffleBag, VoicePool } from './mix';

export interface Pos {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Un golpe: oscilador (con barrido opcional), parciales inarmónicos y/o ruido filtrado, con envolvente. */
export interface Shot {
  wave?: OscillatorType;
  freq?: number;
  /** Frecuencia final del barrido exponencial (Hz). */
  freqEnd?: number;
  /** Parciales extra (múltiplos de `freq`, no necesariamente enteros) con ganancia 0,3 cada uno. */
  partials?: readonly number[];
  noise?: { type: BiquadFilterType; hz: number; q: number; gain: number };
  durS: number;
  gain: number;
  attackS?: number;
  /** Nivel para el pool (por defecto, `gain`): el más silencioso es el que se roba. */
  level?: number;
  /** Posición del sonido (mundo): panner HRTF. Sin posición, va directo al bus. */
  at?: Pos | null;
  /** Variación de tono ±8 % (por defecto sí). */
  jitter?: boolean;
  /** Retraso de inicio (s), para notas de un arpegio. */
  delayS?: number;
}

export interface Loop {
  stop(): void;
}

export class Synth {
  readonly pool = new VoicePool();
  private readonly voices = new Map<number, () => void>();
  private readonly jitter: ShuffleBag<number>;

  constructor(
    readonly ctx: AudioContext,
    readonly own: Own,
    readonly free: (n: AudioNode) => void,
    private readonly out: AudioNode,
    readonly noiseBuf: AudioBuffer,
    rng: () => number,
    private readonly steps: readonly number[],
  ) {
    this.jitter = new ShuffleBag(steps, rng);
    this.rng = rng;
  }

  private readonly rng: () => number;

  /** Roba una voz: la para y la quita del pool (la usa el pool compartido con los crujidos). */
  stealVoice(id: number): void {
    this.voices.get(id)?.();
    this.voices.delete(id);
  }

  /** Registra una voz de otro generador (crujidos) para poder robarla y contarla en el pool compartido. */
  registerVoice(id: number, stop: () => void): void {
    this.voices.set(id, stop);
  }

  /** Libera una voz registrada (cuando termina). */
  releaseVoice(id: number): void {
    this.voices.delete(id);
    this.pool.release(id);
  }

  /** Salida de los efectos (bus sfx): para que los instrumentos conecten sus cadenas. */
  get outNode(): AudioNode {
    return this.out;
  }

  /** Un golpe. Devuelve false si el pool no lo admite (la voz era más floja que todas las activas). */
  playShot(s: Shot): boolean {
    const got = this.pool.acquire(s.level ?? s.gain);
    if (!got) return false;
    if (got.stolen !== null) this.voices.get(got.stolen)?.();
    const id = got.id;
    const ctx = this.ctx;
    const t = ctx.currentTime + (s.delayS ?? 0);
    const j = s.jitter === false ? 1 : 1 + this.jitter.next();
    const attack = Math.max(MIN_ENVELOPE_S, s.attackS ?? MIN_ENVELOPE_S);
    const end = t + s.durS;
    const env = this.own(ctx.createGain());
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(s.gain, t + attack);
    env.gain.linearRampToValueAtTime(0, end);
    const nodes: AudioNode[] = [env];
    const sources: AudioScheduledSourceNode[] = [];
    const stopAt = end + 0.02;
    let noiseOffset = 0;

    if (s.wave && s.freq) {
      const osc = this.own(ctx.createOscillator());
      osc.type = s.wave;
      osc.frequency.setValueAtTime(s.freq * j, t);
      if (s.freqEnd) osc.frequency.exponentialRampToValueAtTime(s.freqEnd * j, end);
      osc.connect(env);
      sources.push(osc);
      nodes.push(osc);
    }
    if (s.freq && s.partials) {
      for (const p of s.partials) {
        const o = this.own(ctx.createOscillator());
        o.frequency.setValueAtTime(s.freq * p * j, t);
        const g = this.own(ctx.createGain());
        g.gain.value = 0.3;
        o.connect(g);
        g.connect(env);
        sources.push(o);
        nodes.push(o, g);
      }
    }
    if (s.noise) {
      const src = this.own(ctx.createBufferSource());
      src.buffer = this.noiseBuf;
      const f = this.own(ctx.createBiquadFilter());
      f.type = s.noise.type;
      f.frequency.value = s.noise.hz * j;
      f.Q.value = s.noise.q;
      const g = this.own(ctx.createGain());
      g.gain.value = s.noise.gain;
      src.connect(f);
      f.connect(g);
      g.connect(env);
      sources.push(src);
      nodes.push(src, f, g);
      noiseOffset = this.rng() * 0.5;
    }
    let dest: AudioNode = this.out;
    if (s.at) {
      const pn = this.own(ctx.createPanner());
      pn.panningModel = 'HRTF';
      pn.distanceModel = 'inverse';
      pn.refDistance = 20;
      pn.positionX.value = s.at.x;
      pn.positionY.value = s.at.y;
      pn.positionZ.value = s.at.z;
      pn.connect(this.out);
      dest = pn;
      nodes.push(pn);
    }
    env.connect(dest);
    for (const src of sources) {
      if (src instanceof AudioBufferSourceNode) src.start(t, noiseOffset);
      else src.start(t);
      src.stop(stopAt);
    }
    const last = sources[sources.length - 1];
    const cleanup = (): void => {
      this.voices.delete(id);
      this.pool.release(id);
      for (const n of nodes) this.free(n);
    };
    this.voices.set(id, () => {
      for (const src of sources) {
        try {
          src.stop();
        } catch {
          // Ya parada.
        }
      }
    });
    if (last) last.onended = cleanup;
    else setTimeout(cleanup, s.durS * 1000);
    return true;
  }

  /**
   * Bucle de ruido filtrado (p. ej. el chorro de un agujero): sube a `gain` y se para con `stop()` (con rampa de 0,2 s).
   * Va en un panner si hay `at`. No pasa por el pool: lo lleva quien lo llama.
   */
  startNoiseLoop(hz: number, q: number, gain: number, at: Pos | null): Loop {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this.own(ctx.createBufferSource());
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.own(ctx.createBiquadFilter());
    f.type = 'bandpass';
    f.frequency.value = hz;
    f.Q.value = q;
    const g = this.own(ctx.createGain());
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.05);
    src.connect(f);
    f.connect(g);
    let dest: AudioNode = this.out;
    const nodes: AudioNode[] = [src, f, g];
    if (at) {
      const pn = this.own(ctx.createPanner());
      pn.panningModel = 'HRTF';
      pn.distanceModel = 'inverse';
      pn.refDistance = 20;
      pn.positionX.value = at.x;
      pn.positionY.value = at.y;
      pn.positionZ.value = at.z;
      pn.connect(this.out);
      dest = pn;
      nodes.push(pn);
    }
    g.connect(dest);
    src.start(t, this.rng() * 0.5);
    let stopped = false;
    return {
      stop: () => {
        if (stopped) return;
        stopped = true;
        const now = ctx.currentTime;
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(g.gain.value, now);
        g.gain.linearRampToValueAtTime(0, now + 0.2);
        setTimeout(() => {
          try {
            src.stop();
          } catch {
            // Ya parada.
          }
          for (const n of nodes) this.free(n);
        }, 260);
      },
    };
  }
}
