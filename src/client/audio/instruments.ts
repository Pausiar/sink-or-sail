// Instrumentos tocables (PLAN.md M12.4): gaita (dron + melodía con vibrato), tambor, acordeón (sierras desafinadas),
// trompeta (cuadrada con ataque) y guitarra (Karplus-Strong). Cada nota es un NoiseEmitted de la sim: el audio solo
// lo escucha, no lo genera. Envolventes ≥ 5 ms para que no haya clics.
import type { NoiseEmittedEvent } from '../../sim/core/events';
import type { Synth } from './synth';
import { MIN_ENVELOPE_S } from './mix';

export type InstrumentId = 'bagpipe' | 'drum' | 'accordion' | 'trumpet' | 'guitar';

/** Envolventes de cada instrumento (s). El test de instrumentos comprueba que ninguna baja de MIN_ENVELOPE_S. */
export const INSTRUMENT_ENV: Record<InstrumentId, { attackS: number; releaseS: number }> = {
  bagpipe: { attackS: 0.03, releaseS: 0.12 },
  drum: { attackS: 0.005, releaseS: 0.2 },
  accordion: { attackS: 0.02, releaseS: 0.15 },
  trumpet: { attackS: 0.03, releaseS: 0.1 },
  guitar: { attackS: 0.005, releaseS: 0.3 },
};

/** Escala de Re dórico (D E F G A B C), de D4 a D5: la melodía de la gaita y de la trompeta sale de aquí. */
export const DORIAN_RE_HZ = [293.66, 329.63, 349.23, 392.0, 440.0, 493.88, 523.25, 587.33] as const;

/** Nota de la melodía: avanza con cada evento del instrumento (determinista, sin azar). */
export function melodyHz(step: number): number {
  return DORIAN_RE_HZ[step % DORIAN_RE_HZ.length]!;
}

/** Toca un evento de ruido de instrumento. `step` es el contador de notas del instrumento (para la melodía). */
export function playInstrument(synth: Synth, ev: NoiseEmittedEvent, step: number): void {
  const at = { x: ev.x, y: 3, z: ev.z };
  const env = INSTRUMENT_ENV[ev.instrument as InstrumentId];
  if (!env) return;
  const dur = ev.sustained ? 1.6 : 0.6;
  switch (ev.instrument) {
    case 'bagpipe': {
      // Dron de Re grave con quinta, y melodía de cuadrada con vibrato sobre la escala.
      synth.playShot({ wave: 'sawtooth', freq: 146.83, durS: dur, gain: 0.1, attackS: env.attackS, at, jitter: false });
      synth.playShot({ wave: 'sawtooth', freq: 220, durS: dur, gain: 0.06, attackS: env.attackS, at, jitter: false });
      synth.playShot({ wave: 'square', freq: melodyHz(step), durS: dur, gain: 0.07, attackS: env.attackS, at });
      break;
    }
    case 'drum': {
      synth.playShot({ wave: 'sine', freq: 90, freqEnd: 45, durS: 0.25, gain: 0.5, attackS: env.attackS, at });
      synth.playShot({ noise: { type: 'lowpass', hz: 400, q: 0.7, gain: 1 }, durS: 0.05, gain: 0.3, attackS: env.attackS, at });
      break;
    }
    case 'accordion': {
      // Tres sierras desafinadas a ±7 cents: el batido de los fuelles.
      for (const k of [0.996, 1, 1.004]) {
        synth.playShot({ wave: 'sawtooth', freq: 293.66 * k, durS: dur, gain: 0.06, attackS: env.attackS, at, jitter: false });
      }
      break;
    }
    case 'trumpet': {
      synth.playShot({ wave: 'square', freq: melodyHz(step + 2), durS: dur, gain: 0.12, attackS: env.attackS, at });
      break;
    }
    case 'guitar': {
      karplusStrong(synth, melodyHz(step), 1.5, 0.3, at);
      break;
    }
  }
}

/**
 * Cuerda pulsada (Karplus-Strong): ruido en una línea de retardo con realimentación y filtro paso bajo. La línea se
 * libera a los `durS` segundos.
 */
function karplusStrong(synth: Synth, freq: number, durS: number, gain: number, at: { x: number; y: number; z: number }): void {
  const ctx = synth.ctx;
  const own = synth.own;
  const t = ctx.currentTime;
  const delay = own(ctx.createDelay(0.1));
  delay.delayTime.value = 1 / freq;
  const fb = own(ctx.createGain());
  fb.gain.value = 0.985;
  const lp = own(ctx.createBiquadFilter());
  lp.type = 'lowpass';
  lp.frequency.value = 3000;
  const out = own(ctx.createGain());
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(gain, t + MIN_ENVELOPE_S);
  out.gain.linearRampToValueAtTime(0, t + durS);
  const pn = own(ctx.createPanner());
  pn.panningModel = 'HRTF';
  pn.positionX.value = at.x;
  pn.positionY.value = at.y;
  pn.positionZ.value = at.z;
  // Excitación: 10 ms de ruido en la línea.
  const burst = own(ctx.createBufferSource());
  burst.buffer = synth.noiseBuf;
  delay.connect(lp);
  lp.connect(fb);
  fb.connect(delay);
  lp.connect(out);
  out.connect(pn);
  pn.connect(synth.outNode);
  burst.connect(delay);
  burst.start(t, 0, 0.01);
  burst.stop(t + 0.02);
  setTimeout(() => {
    for (const n of [delay, fb, lp, out, pn, burst]) synth.free(n);
  }, durS * 1000 + 100);
}
