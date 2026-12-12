import { describe, expect, it } from 'vitest';
import {
  breakerGain,
  creakIntensity,
  creakRatePerS,
  dbToGain,
  MAX_VOICES,
  mulberry32,
  VoicePool,
  whistleGain,
  windCutoffHz,
  windGainFromSpeed,
} from '../../src/client/audio/mix';

describe('mapeos de viento y olas', () => {
  it('la ganancia del viento sube con el viento aparente y es 0 en calma', () => {
    expect(windGainFromSpeed(0)).toBe(0);
    expect(windGainFromSpeed(5)).toBeLessThan(windGainFromSpeed(10));
    expect(windGainFromSpeed(10)).toBeLessThan(windGainFromSpeed(20));
    expect(windGainFromSpeed(60)).toBeCloseTo(windGainFromSpeed(20), 9);
  });

  it('la frecuencia de corte del viento sube con la velocidad y queda acotada', () => {
    expect(windCutoffHz(0)).toBe(300);
    expect(windCutoffHz(10)).toBeGreaterThan(windCutoffHz(5));
    expect(windCutoffHz(100)).toBe(2000);
  });

  it('el silbido de jarcia no suena hasta 12 m/s y está lleno a 20 m/s', () => {
    expect(whistleGain(0)).toBe(0);
    expect(whistleGain(12)).toBe(0);
    expect(whistleGain(16)).toBeGreaterThan(0);
    expect(whistleGain(20)).toBeCloseTo(0.12, 9);
    expect(whistleGain(30)).toBeCloseTo(0.12, 9);
  });

  it('las rompientes crecen al acercarse a la orilla y no suenan lejos ni sin isla', () => {
    expect(breakerGain(null)).toBe(0);
    expect(breakerGain(400)).toBe(0);
    expect(breakerGain(10)).toBeGreaterThan(breakerGain(150));
    expect(breakerGain(0)).toBeCloseTo(0.35, 9);
  });

  it('la intensidad de crujido está en 0..1 y sube con la escora y los tirones', () => {
    expect(creakIntensity(0, 0)).toBe(0);
    expect(creakIntensity(0.1, 0)).toBeGreaterThan(creakIntensity(0.02, 0));
    expect(creakIntensity(0, 2)).toBeGreaterThan(creakIntensity(0, 0.5));
    expect(creakIntensity(10, 10)).toBe(1);
    expect(creakRatePerS(0)).toBeCloseTo(0.05, 9);
    expect(creakRatePerS(1)).toBeCloseTo(0.65, 9);
  });

  it('dBFS a lineal: -1 dBFS es 0,891 y 0 dB es 1', () => {
    expect(dbToGain(0)).toBeCloseTo(1, 9);
    expect(dbToGain(-1)).toBeCloseTo(0.8913, 3);
  });
});

describe('pool de voces', () => {
  it('admite hasta 32 voces y no más', () => {
    const pool = new VoicePool();
    expect(MAX_VOICES).toBe(32);
    for (let i = 0; i < MAX_VOICES; i++) {
      const got = pool.acquire(0.5);
      expect(got).not.toBeNull();
      expect(got!.stolen).toBeNull();
    }
    expect(pool.count()).toBe(MAX_VOICES);
    // Pasado el tope, cada voz nueva roba una y el recuento no sube.
    for (let i = 0; i < 10; i++) {
      const got = pool.acquire(0.9);
      expect(got?.stolen).not.toBeNull();
      expect(pool.count()).toBe(MAX_VOICES);
    }
  });

  it('al llegar al tope roba la voz más silenciosa, si la nueva suena más', () => {
    const pool = new VoicePool(3);
    const a = pool.acquire(0.2)!;
    pool.acquire(0.6);
    pool.acquire(0.9);
    const got = pool.acquire(0.5)!;
    expect(got.stolen).toBe(a.id);
    expect(pool.count()).toBe(3);
  });

  it('una voz más floja que todas las activas no suena (no roba)', () => {
    const pool = new VoicePool(2);
    pool.acquire(0.6);
    pool.acquire(0.7);
    expect(pool.acquire(0.1)).toBeNull();
    expect(pool.count()).toBe(2);
  });

  it('liberar una voz deja sitio', () => {
    const pool = new VoicePool(1);
    const a = pool.acquire(0.5)!;
    expect(pool.acquire(0.4)).toBeNull();
    pool.release(a.id);
    expect(pool.acquire(0.4)).not.toBeNull();
  });
});

describe('generador determinista', () => {
  it('la misma semilla da la misma secuencia y en 0..1', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    for (let i = 0; i < 100; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
