import { describe, expect, it } from 'vitest';
import { Director } from '../../src/sim/director/director';
import { Weather } from '../../src/sim/world/weather';
import { RngStreams } from '../../src/sim/core/rng';

// Director (PLAN.md M10.1): kraken 50 % sobre 1000 semillas, tormenta nunca a ±60 s del kraken, calendario por semilla.
describe('director (M10.1)', () => {
  it('el kraken sale en el 50 % ±3 % de 1000 semillas', () => {
    let n = 0;
    for (let s = 1; s <= 1000; s++) if (Director.create(s).krakenRolled) n += 1;
    expect(n / 1000).toBeGreaterThanOrEqual(0.47);
    expect(n / 1000).toBeLessThanOrEqual(0.53);
  });

  it('ninguna tormenta toca el intervalo ±60 s del kraken (1000 semillas con kraken)', () => {
    let checked = 0;
    for (let s = 1; s <= 1000; s++) {
      const d = Director.create(s);
      const win = d.stormAvoidWindow();
      if (!win) continue;
      checked += 1;
      const cal = Weather.create(s, { courseToPortRad: 0, stormAvoid: win }).calendar;
      for (const st of cal) {
        const overlaps = st.startS < win.toS && st.startS + st.durationS > win.fromS;
        expect(overlaps, `semilla ${s}`).toBe(false);
      }
    }
    expect(checked).toBeGreaterThan(400);
  });

  it('sin kraken no hay ventana de tormenta y el calendario de M3.1 no cambia', () => {
    for (let s = 1; s <= 200; s++) {
      const d = Director.create(s);
      if (d.krakenRolled) continue;
      expect(d.stormAvoidWindow()).toBeNull();
      const a = Weather.create(s, { courseToPortRad: 0 }).calendar;
      const b = Weather.create(s, { courseToPortRad: 0, stormAvoid: null }).calendar;
      expect(a).toEqual(b);
    }
  });

  it('mismo seed, mismo calendario', () => {
    const a = Director.create(42);
    const b = Director.create(42);
    expect(a.krakenRolled).toBe(b.krakenRolled);
    expect(a.sharkAttackTimesS).toEqual(b.sharkAttackTimesS);
  });

  it('el kraken aparece a 720 s una sola vez, y solo si salió', () => {
    const s = (() => {
      for (let x = 1; ; x++) if (Director.create(x).krakenRolled) return x;
    })();
    const d = Director.create(s);
    expect(d.advanceTo(719).filter((e) => e.type === 'KrakenAppear')).toHaveLength(0);
    const at = d.advanceTo(721).filter((e) => e.type === 'KrakenAppear');
    expect(at).toHaveLength(1);
    expect(at[0]!.timeS).toBe(720);
    expect(d.advanceTo(2000).filter((e) => e.type === 'KrakenAppear')).toHaveLength(0);
    const n = (() => {
      for (let x = 1; ; x++) if (!Director.create(x).krakenRolled) return x;
    })();
    expect(Director.create(n).advanceTo(2000).filter((e) => e.type === 'KrakenAppear')).toHaveLength(0);
  });

  it('los ataques de tiburón empiezan a partir del minuto 3 y se separan 70–120 s', () => {
    const d = Director.create(7);
    expect(d.sharkAttackTimesS[0]!).toBeGreaterThanOrEqual(180 + 70);
    for (let i = 1; i < d.sharkAttackTimesS.length; i++) {
      const gap = d.sharkAttackTimesS[i]! - d.sharkAttackTimesS[i - 1]!;
      expect(gap).toBeGreaterThanOrEqual(70);
      expect(gap).toBeLessThanOrEqual(120);
    }
  });

  it('stream propio: el calendario sale de RngStreams(seed).stream("director")', () => {
    const rng = new RngStreams(9).stream('director');
    expect(Director.create(9).krakenRolled).toBe(rng.chance(0.5));
  });
});
