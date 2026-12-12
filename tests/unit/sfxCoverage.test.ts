import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SFX_EVENT_TYPES, SFX_HANDLERS } from '../../src/client/audio/sfx';
import { INSTRUMENT_ENV, melodyHz, DORIAN_RE_HZ } from '../../src/client/audio/instruments';
import { MIN_ENVELOPE_S, PITCH_JITTER_STEPS, ShuffleBag } from '../../src/client/audio/mix';
import { BAR_S, BPM, LAYER_MIN, STEPS_PER_BAR } from '../../src/client/audio/music';
import { intensityOf, rotateByQuat } from '../../src/client/audio/audioEngine';
import { thunderDelayS, thunderDistanceM, thunderGain } from '../../src/client/audio/weather';
import { mulberry32 } from '../../src/client/audio/mix';

// Cobertura de sonido (PLAN.md M12.3): cada tipo de evento de events.ts tiene un generador registrado. Sin AudioContext.
describe('sfxCoverage', () => {
  it('cada evento de events.ts (y de anchor.ts) tiene un generador en SFX_HANDLERS', () => {
    const files = ['src/sim/core/events.ts', 'src/sim/ship/anchor.ts'];
    const declared = new Set<string>();
    for (const f of files) {
      const src = readFileSync(resolve(__dirname, '../..', f), 'utf8');
      for (const m of src.matchAll(/readonly type: '([A-Za-z]+)'/g)) declared.add(m[1]!);
    }
    expect(declared.size).toBeGreaterThan(20);
    const missing = [...declared].filter((t) => typeof (SFX_HANDLERS as Record<string, unknown>)[t] !== 'function');
    expect(missing).toEqual([]);
  });

  it('la lista SFX_EVENT_TYPES coincide con las claves de SFX_HANDLERS', () => {
    expect(Object.keys(SFX_HANDLERS).sort()).toEqual([...SFX_EVENT_TYPES].sort());
  });
});

describe('instrumentos', () => {
  it('ninguna envolvente baja de 5 ms (sin clics)', () => {
    for (const [name, env] of Object.entries(INSTRUMENT_ENV)) {
      expect(env.attackS, name).toBeGreaterThanOrEqual(MIN_ENVELOPE_S);
      expect(env.releaseS, name).toBeGreaterThanOrEqual(MIN_ENVELOPE_S);
    }
  });

  it('la melodía recorre la escala de Re dórico y se repite', () => {
    expect(melodyHz(0)).toBeCloseTo(DORIAN_RE_HZ[0], 9);
    expect(melodyHz(8)).toBe(melodyHz(0));
  });
});

describe('música', () => {
  it('96 bpm en 4/4: 16 pasos y 2,5 s por compás', () => {
    expect(BPM).toBe(96);
    expect(STEPS_PER_BAR).toBe(16);
    expect(BAR_S).toBeCloseTo(2.5, 9);
  });

  it('cada capa entra en la intensidad que le toca (0 calma, 3 kraken)', () => {
    expect(LAYER_MIN.bass).toBe(0);
    expect(LAYER_MIN.accordion).toBe(1);
    expect(LAYER_MIN.percussion).toBe(2);
    expect(LAYER_MIN.kraken).toBe(3);
  });

  it('la intensidad sigue al kraken (o su aviso), la tormenta y la isla', () => {
    const base = { krakenOn: false, krakenWarn: false, stormOn: false, shoreDistM: null, nearIsland: null };
    expect(intensityOf(base)).toBe(0);
    expect(intensityOf({ ...base, nearIsland: { x: 0, z: 0 }, shoreDistM: 20 })).toBe(1);
    expect(intensityOf({ ...base, stormOn: true })).toBe(2);
    expect(intensityOf({ ...base, stormOn: true, krakenWarn: true })).toBe(3);
    expect(intensityOf({ ...base, krakenOn: true })).toBe(3);
  });
});

describe('utilidades de audio', () => {
  it('la bolsa barajada da cada valor una vez por ciclo', () => {
    const bag = new ShuffleBag([1, 2, 3, 4], mulberry32(3));
    const seen = [bag.next(), bag.next(), bag.next(), bag.next()].sort();
    expect(seen).toEqual([1, 2, 3, 4]);
  });

  it('la variación de tono es ±8 % como mucho', () => {
    expect(Math.max(...PITCH_JITTER_STEPS)).toBeLessThanOrEqual(0.08);
    expect(Math.min(...PITCH_JITTER_STEPS)).toBeGreaterThanOrEqual(-0.08);
  });

  it('rotar por el cuaternión identidad no mueve el punto; por 180° en Y invierte x y z', () => {
    const p = { x: 1, y: 2, z: 3 };
    expect(rotateByQuat(p, { x: 0, y: 0, z: 0, w: 1 })).toEqual(p);
    const r = rotateByQuat(p, { x: 0, y: 1, z: 0, w: 0 });
    expect(r.x).toBeCloseTo(-1, 9);
    expect(r.y).toBeCloseTo(2, 9);
    expect(r.z).toBeCloseTo(-3, 9);
  });
});

describe('truenos', () => {
  it('la distancia del rayo está entre 400 y 3000 m y el retraso es distancia/343', () => {
    for (let k = 0; k < 50; k++) {
      const d = thunderDistanceM(k);
      expect(d).toBeGreaterThanOrEqual(400);
      expect(d).toBeLessThanOrEqual(3000);
      expect(thunderDelayS(k)).toBeCloseTo(d / 343, 9);
    }
  });

  it('el trueno de un rayo cercano es más fuerte que el de uno lejano', () => {
    let near = -1;
    let far = -1;
    for (let k = 0; k < 200; k++) {
      if (thunderDistanceM(k) < 500) near = k;
      if (thunderDistanceM(k) > 2800) far = k;
    }
    expect(near).toBeGreaterThanOrEqual(0);
    expect(far).toBeGreaterThanOrEqual(0);
    expect(thunderGain(near)).toBeGreaterThan(thunderGain(far));
  });
});
