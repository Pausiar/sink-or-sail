import { describe, expect, it } from 'vitest';
import { Rng, RngStreams, hash32 } from '../../src/sim/core/rng';
import { clamp, damp, lerp, wrapAngle } from '../../src/shared/math';

describe('hash32', () => {
  it('usa FNV-1a de 32 bits', () => {
    expect(hash32('')).toBe(0x811c9dc5);
    expect(hash32('a')).toBe(0xe40c292c);
  });
});

describe('Rng', () => {
  it('misma semilla da la misma secuencia', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('next() está en [0,1)', () => {
    const r = new Rng(7);
    for (let i = 0; i < 10000; i++) {
      const x = r.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('media de 100000 next() cerca de 0,5', () => {
    const r = new Rng(123);
    let sum = 0;
    const n = 100000;
    for (let i = 0; i < n; i++) sum += r.next();
    const mean = sum / n;
    expect(mean).toBeGreaterThanOrEqual(0.49);
    expect(mean).toBeLessThanOrEqual(0.51);
  });

  it('int(1,6) cubre 1..6 y no sale de ese rango', () => {
    const r = new Rng(99);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const v = r.int(1, 6);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(6);
      seen.add(v);
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('range(a,b) queda en [a,b)', () => {
    const r = new Rng(5);
    for (let i = 0; i < 1000; i++) {
      const v = r.range(-2, 3);
      expect(v).toBeGreaterThanOrEqual(-2);
      expect(v).toBeLessThan(3);
    }
  });

  it('pick elige de la lista y lanza error si está vacía', () => {
    const r = new Rng(3);
    const items = ['x', 'y', 'z'];
    for (let i = 0; i < 100; i++) expect(items).toContain(r.pick(items));
    expect(() => r.pick([])).toThrow();
  });

  it('weighted respeta pesos (peso 0 nunca sale)', () => {
    const r = new Rng(11);
    const counts: Record<string, number> = { a: 0, b: 0 };
    for (let i = 0; i < 10000; i++) {
      const v = r.weighted([
        { w: 3, v: 'a' as const },
        { w: 1, v: 'b' as const },
        { w: 0, v: 'c' as const },
      ]);
      expect(v).not.toBe('c');
      counts[v] = (counts[v] ?? 0) + 1;
    }
    const ratio = (counts.a ?? 0) / (counts.b ?? 1);
    expect(ratio).toBeGreaterThan(2.5);
    expect(ratio).toBeLessThan(3.5);
  });

  it('chance(0) nunca y chance(1) siempre', () => {
    const r = new Rng(8);
    for (let i = 0; i < 500; i++) {
      expect(r.chance(0)).toBe(false);
      expect(r.chance(1)).toBe(true);
    }
  });
});

describe('RngStreams', () => {
  it('mismo nombre devuelve el mismo Rng cacheado', () => {
    const s = new RngStreams(1);
    expect(s.stream('mapa')).toBe(s.stream('mapa'));
  });

  it('misma semilla y stream dan la misma secuencia', () => {
    const a = new RngStreams(2024).stream('viento');
    const b = new RngStreams(2024).stream('viento');
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('streams distintos dan secuencias distintas', () => {
    const s = new RngStreams(2024);
    const a = s.stream('viento');
    const b = s.stream('fauna');
    const va = Array.from({ length: 20 }, () => a.next());
    const vb = Array.from({ length: 20 }, () => b.next());
    expect(va).not.toEqual(vb);
  });
});

describe('math', () => {
  it('clamp y lerp básicos', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.5, 0, 1)).toBe(0.5);
    expect(lerp(0, 10, 0.25)).toBe(2.5);
  });

  it('damp: dt 0 no mueve, dt grande converge al objetivo', () => {
    expect(damp(0, 10, 5, 0)).toBe(0);
    expect(damp(0, 10, 5, 1000)).toBeCloseTo(10, 6);
  });

  it('damp con lambda*dt = ln2 avanza la mitad', () => {
    expect(damp(0, 10, 1, Math.LN2)).toBeCloseTo(5, 10);
  });

  it('wrapAngle lleva al intervalo [-PI,PI)', () => {
    expect(wrapAngle(0.5)).toBeCloseTo(0.5, 10);
    expect(wrapAngle(Math.PI)).toBeCloseTo(-Math.PI, 10);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(-Math.PI, 10);
    expect(wrapAngle(-Math.PI - 0.1)).toBeCloseTo(Math.PI - 0.1, 10);
    for (let a = -20; a <= 20; a += 0.37) {
      const w = wrapAngle(a);
      expect(w).toBeGreaterThanOrEqual(-Math.PI);
      expect(w).toBeLessThan(Math.PI);
    }
  });
});
