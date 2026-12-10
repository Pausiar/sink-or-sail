import { describe, it, expect } from 'vitest';
import { Weather } from '../../src/sim/world/weather';
import { DT } from '../../src/sim/core/clock';
import { wrapAngle } from '../../src/shared/math';
import { WEATHER_TUNING } from '../../src/shared/tuningWeather';

const DEG = Math.PI / 180;
const TICKS_30_MIN = 108000;
const MIN_SPEED = 3;
const MAX_SPEED = 13.75;
const MAX_TURN_RATE = 2 * DEG;
const EPS = 1e-9;

describe('Weather (M3.1)', () => {
  it('fuera de tormenta la fuerza queda en [3, 13,75] m/s y la dirección cambia como máximo 2°/s en 30 min', () => {
    for (const seed of [1, 42, 9001]) {
      const w = Weather.create(seed, { courseToPortRad: 0.7 });
      let prevDir = w.wind().dirRad;
      let maxRate = 0;
      for (let i = 0; i < TICKS_30_MIN; i++) {
        w.step(DT);
        const { dirRad, speed } = w.wind();
        if (w.stormAt(w.timeS) === null) {
          expect(speed).toBeGreaterThanOrEqual(MIN_SPEED - EPS);
          expect(speed).toBeLessThanOrEqual(MAX_SPEED + EPS);
        }
        const change = Math.abs(wrapAngle(dirRad - prevDir));
        maxRate = Math.max(maxRate, change / DT);
        prevDir = dirRad;
      }
      expect(maxRate).toBeLessThanOrEqual(MAX_TURN_RATE + EPS);
    }
  });

  it('la dirección realmente se mueve (paseo activo) en 30 min', () => {
    const w = Weather.create(7, { courseToPortRad: 0 });
    const start = w.wind().dirRad;
    let maxDev = 0;
    for (let i = 0; i < TICKS_30_MIN; i++) {
      w.step(DT);
      maxDev = Math.max(maxDev, Math.abs(wrapAngle(w.wind().dirRad - start)));
    }
    expect(maxDev).toBeGreaterThan(5 * DEG);
    expect(maxDev).toBeLessThanOrEqual(WEATHER_TUNING.wind.walkAmplitudeDeg * DEG + EPS);
  });

  it('misma semilla produce la misma serie; semillas distintas, series distintas', () => {
    const series = (seed: number): number[] => {
      const w = Weather.create(seed, { courseToPortRad: 1.2 });
      const out: number[] = [];
      for (let i = 0; i < 6000; i++) {
        w.step(DT);
        const { dirRad, speed } = w.wind();
        out.push(dirRad, speed);
      }
      return out;
    };
    expect(series(5)).toEqual(series(5));
    expect(series(5)).not.toEqual(series(6));
  });

  it('la dirección base nunca queda a menos de 40° del rumbo al puerto (viento de frente)', () => {
    const courses = [0, 1, 2.5, -2, Math.PI];
    for (const course of courses) {
      for (let seed = 1; seed <= 300; seed++) {
        const w = Weather.create(seed, { courseToPortRad: course });
        // En t = 0 el paseo vale 0: wind().dirRad es la base.
        const fromRad = w.wind().dirRad + Math.PI;
        const d = Math.abs(wrapAngle(fromRad - course));
        expect(d).toBeGreaterThanOrEqual(WEATHER_TUNING.wind.portNoGoDeg * DEG - EPS);
      }
    }
  });

  it('el calendario de tormentas es determinista y respeta §2.2', () => {
    let withTwo = 0;
    let withOne = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const a = Weather.create(seed, { courseToPortRad: 0 }).calendar;
      const b = Weather.create(seed, { courseToPortRad: 0 }).calendar;
      expect(a).toEqual(b);
      expect(a.length === 1 || a.length === 2).toBe(true);
      if (a.length === 2) withTwo++;
      else withOne++;
      for (const s of a) {
        expect(s.startS).toBeGreaterThanOrEqual(WEATHER_TUNING.storms.startMinS);
        expect(s.startS).toBeLessThanOrEqual(WEATHER_TUNING.storms.startMaxS);
        expect(s.durationS).toBeGreaterThanOrEqual(WEATHER_TUNING.storms.durationMinS);
        expect(s.durationS).toBeLessThanOrEqual(WEATHER_TUNING.storms.durationMaxS);
        expect(s.windSpeed).toBeGreaterThanOrEqual(WEATHER_TUNING.storms.windSpeedMinMs);
        expect(s.windSpeed).toBeLessThanOrEqual(WEATHER_TUNING.storms.windSpeedMaxMs);
        expect(s.waveScale).toBe(2.8);
      }
      if (a.length === 2) {
        const [s1, s2] = a as [(typeof a)[number], (typeof a)[number]];
        expect(s1.startS + s1.durationS).toBeLessThanOrEqual(s2.startS);
      }
    }
    expect(withOne).toBeGreaterThan(0);
    expect(withTwo).toBeGreaterThan(0);
  });

  it('stormAt devuelve la tormenta del calendario dentro de su intervalo y null fuera', () => {
    const w = Weather.create(3, { courseToPortRad: 0 });
    for (const s of w.calendar) {
      expect(w.stormAt(s.startS)).toBe(s);
      expect(w.stormAt(s.startS + s.durationS / 2)).toBe(s);
      expect(w.stormAt(s.startS + s.durationS)).toBeNull();
    }
    expect(w.stormAt(0)).toBeNull();
  });

  it('step rechaza dt negativo o no finito', () => {
    const w = Weather.create(1, { courseToPortRad: 0 });
    expect(() => w.step(-1)).toThrow();
    expect(() => w.step(Number.NaN)).toThrow();
  });
});
