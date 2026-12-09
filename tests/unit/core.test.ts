import { describe, it, expect } from 'vitest';
import { TICK_HZ, DT } from '../../src/sim/core/clock';
import { EventBus } from '../../src/sim/core/events';
import { EntityIds } from '../../src/sim/core/entityIds';
import { createInitialState, fnv1a, hashState } from '../../src/sim/core/state';
import type { EventBase } from '../../src/shared/types';

interface TestEvent extends EventBase {
  value: number;
}

describe('clock', () => {
  it('TICK_HZ=60 y DT=1/60', () => {
    expect(TICK_HZ).toBe(60);
    expect(DT).toBeCloseTo(1 / 60, 12);
  });
});

describe('EventBus', () => {
  it('asigna seq incremental y conserva el orden', () => {
    const bus = new EventBus<TestEvent>();
    bus.emit({ type: 'a', value: 1 });
    bus.emit({ type: 'b', value: 2 });
    bus.emit({ type: 'a', value: 3 });
    const events = bus.drain();
    expect(events.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(events.map((e) => e.value)).toEqual([1, 2, 3]);
    expect(events.map((e) => e.type)).toEqual(['a', 'b', 'a']);
  });

  it('drain vacía la cola', () => {
    const bus = new EventBus<TestEvent>();
    bus.emit({ type: 'a', value: 1 });
    expect(bus.drain()).toHaveLength(1);
    expect(bus.drain()).toHaveLength(0);
  });

  it('on entrega solo los eventos de su tipo, al drenar', () => {
    const bus = new EventBus<TestEvent>();
    const seen: number[] = [];
    bus.on('a', (e) => seen.push(e.value));
    bus.emit({ type: 'b', value: 9 });
    bus.emit({ type: 'a', value: 5 });
    expect(seen).toEqual([]);
    bus.drain();
    expect(seen).toEqual([5]);
  });

  it('la función devuelta por on desuscribe', () => {
    const bus = new EventBus<TestEvent>();
    const seen: number[] = [];
    const off = bus.on('a', (e) => seen.push(e.value));
    off();
    bus.emit({ type: 'a', value: 1 });
    bus.drain();
    expect(seen).toEqual([]);
  });
});

describe('EntityIds', () => {
  it('genera ids incrementales deterministas', () => {
    const a = new EntityIds();
    const b = new EntityIds();
    const seqA = [a.create(), a.create(), a.create()];
    const seqB = [b.create(), b.create(), b.create()];
    expect(seqA).toEqual([1, 2, 3]);
    expect(seqB).toEqual(seqA);
  });
});

describe('estado y hash', () => {
  it('createInitialState devuelve un estado mínimo con la semilla', () => {
    const s = createInitialState(42);
    expect(s.seed).toBe(42);
    expect(s.tick).toBe(0);
    expect(s.timeS).toBe(0);
    expect(s.players).toEqual([]);
    expect(s.ship).toBeNull();
  });

  it('fnv1a coincide con vectores conocidos', () => {
    expect(fnv1a('')).toBe(0x811c9dc5);
    expect(fnv1a('a')).toBe(0xe40c292c);
  });

  it('hashState es igual para las mismas claves en distinto orden', () => {
    const a = { x: 1, y: 2, nested: { p: 3, q: 'hola' } };
    const b = { nested: { q: 'hola', p: 3 }, y: 2, x: 1 };
    expect(hashState(a)).toBe(hashState(b));
  });

  it('hashState cambia si un número cambia en 0.001', () => {
    expect(hashState({ x: 1.0 })).not.toBe(hashState({ x: 1.001 }));
    expect(hashState({ v: [0, 5.5] })).not.toBe(hashState({ v: [0, 5.501] }));
  });

  it('hashState ignora diferencias menores que 1e-4', () => {
    expect(hashState({ x: 1.0 })).toBe(hashState({ x: 1.00001 }));
  });

  it('hashState omite claves undefined', () => {
    expect(hashState({ a: 1, b: undefined })).toBe(hashState({ a: 1 }));
  });
});
