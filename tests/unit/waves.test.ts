import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/sim/core/rng';
import { TUNING } from '../../src/shared/tuning';
import { WAVES, WAVE_SCALE, gerstnerDisplace, waterHeightAt, waterNormalAt } from '../../src/shared/waves';

const SCALES = [WAVE_SCALE.clear, WAVE_SCALE.overcast, WAVE_SCALE.storm, WAVE_SCALE.dusk];
const SUM_AMPLITUDE = WAVES.reduce((s, w) => s + w.amplitude, 0);

/** Fuerza bruta: busca en rejilla densa el punto de reposo cuyo desplazamiento cae en (x, z) y devuelve su altura. */
function bruteForceHeight(x: number, z: number, t: number, ws: number, windDir: number): number {
  const WINDOW = 2.6; // el desplazamiento horizontal total es <= 2,52 m
  const STEP = 0.025;
  const cost = (u: number, v: number): number => {
    const d = gerstnerDisplace(u, v, t, ws, windDir);
    const ex = u + d.x - x;
    const ez = v + d.z - z;
    return ex * ex + ez * ez;
  };
  let best = Infinity;
  let bu = x;
  let bv = z;
  for (let u = x - WINDOW; u <= x + WINDOW; u += STEP) {
    for (let v = z - WINDOW; v <= z + WINDOW; v += STEP) {
      const c = cost(u, v);
      if (c < best) {
        best = c;
        bu = u;
        bv = v;
      }
    }
  }
  // Refinamiento en rejilla fina alrededor del mejor punto.
  const FINE_HALF = 0.025;
  const FINE_STEP = 0.001;
  const cu = bu;
  const cv = bv;
  for (let u = cu - FINE_HALF; u <= cu + FINE_HALF; u += FINE_STEP) {
    for (let v = cv - FINE_HALF; v <= cv + FINE_HALF; v += FINE_STEP) {
      const c = cost(u, v);
      if (c < best) {
        best = c;
        bu = u;
        bv = v;
      }
    }
  }
  return gerstnerDisplace(bu, bv, t, ws, windDir).y;
}

describe('WAVES', () => {
  it('son 4 olas con las longitudes del plan', () => {
    expect(WAVES.map((w) => w.wavelength)).toEqual([38, 21, 13, 7]);
  });

  it('pendiente total <= 0,8 y amplitudes relativas 1, 0,55, 0,3, 0,15 (ola mayor 0,55 m)', () => {
    const steep = WAVES.reduce((s, w) => s + w.steepness, 0);
    expect(steep).toBeLessThanOrEqual(0.8 + 1e-12);
    expect(WAVES[0]?.amplitude).toBeCloseTo(0.55, 12);
    expect(WAVES[1]?.amplitude).toBeCloseTo(0.55 * 0.55, 12);
    expect(WAVES[2]?.amplitude).toBeCloseTo(0.55 * 0.3, 12);
    expect(WAVES[3]?.amplitude).toBeCloseTo(0.55 * 0.15, 12);
  });

  it('velocidad de fase de aguas profundas c = sqrt(g*lambda/(2*PI))', () => {
    for (const w of WAVES) {
      expect(w.speed).toBeCloseTo(Math.sqrt((TUNING.waves.gravityMs2 * w.wavelength) / (2 * Math.PI)), 12);
    }
  });

  it('meteorologia: calma 0,25 m, normal 0,55 m, tormenta 1,55 m en la ola mayor', () => {
    expect(WAVES[0]!.amplitude * WAVE_SCALE.clear).toBeCloseTo(0.25, 12);
    expect(WAVES[0]!.amplitude * WAVE_SCALE.overcast).toBeCloseTo(0.55, 12);
    expect(WAVES[0]!.amplitude * WAVE_SCALE.storm).toBeCloseTo(1.55, 12);
  });
});

describe('gerstnerDisplace / waterHeightAt / waterNormalAt', () => {
  it('waveScale = 0 => altura 0, normal (0,1,0) y sin desplazamiento', () => {
    const rng = new Rng(11);
    for (let i = 0; i < 200; i++) {
      const x = rng.range(-500, 500);
      const z = rng.range(-500, 500);
      const t = rng.range(0, 1000);
      const wd = rng.range(0, 2 * Math.PI);
      expect(waterHeightAt(x, z, t, 0, wd)).toBe(0);
      const n = waterNormalAt(x, z, t, 0, wd);
      expect(n.x).toBeCloseTo(0, 12);
      expect(n.y).toBeCloseTo(1, 12);
      expect(n.z).toBeCloseTo(0, 12);
      const d = gerstnerDisplace(x, z, t, 0, wd);
      expect(d.x).toBe(0);
      expect(d.y).toBe(0);
      expect(d.z).toBe(0);
    }
  });

  it('normal unitaria y altura <= waveScale * suma de amplitudes', () => {
    const rng = new Rng(22);
    for (let i = 0; i < 2000; i++) {
      const x = rng.range(-2000, 2000);
      const z = rng.range(-2000, 2000);
      const t = rng.range(0, 5000);
      const wd = rng.range(0, 2 * Math.PI);
      const ws = SCALES[i % SCALES.length] ?? 1;
      const h = waterHeightAt(x, z, t, ws, wd);
      expect(Math.abs(h)).toBeLessThanOrEqual(ws * SUM_AMPLITUDE + 1e-9);
      const n = waterNormalAt(x, z, t, ws, wd);
      expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 9);
      expect(n.y).toBeGreaterThan(0);
    }
  });

  it('waterHeightAt coincide con fuerza bruta en 1000 puntos (error <= 0,02 m)', () => {
    const rng = new Rng(33);
    let maxErr = 0;
    for (let i = 0; i < 1000; i++) {
      const x = rng.range(-300, 300);
      const z = rng.range(-300, 300);
      const t = rng.range(0, 600);
      const wd = rng.range(0, 2 * Math.PI);
      const ws = SCALES[i % SCALES.length] ?? 1;
      const fast = waterHeightAt(x, z, t, ws, wd);
      const brute = bruteForceHeight(x, z, t, ws, wd);
      maxErr = Math.max(maxErr, Math.abs(fast - brute));
    }
    expect(maxErr).toBeLessThanOrEqual(0.02);
  }, 120_000);
});
