import { describe, expect, it } from 'vitest';
import { RngStreams } from '../../src/sim/core/rng';
import { createKraken, hitTentacle, stepKraken, tentacleHitbox, type KrakenEvent } from '../../src/sim/enemies/kraken';
import { hullHalfWidthAt, SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';

// Kraken (PLAN.md M10.3): ignorado 80 s → 10–14 golpes; aviso siempre ≥ 1,2 s; 2 activos a la vez; tentáculos fuera de
// la cubierta; un golpeador con remo (14 de daño) recibe pocos golpes y el kraken se retira antes de 60 s.
const K = TUNING.kraken;
const DT = 1 / 60;
const ZS = [-4, -1.5, 1.5, 4];

function run(seed: number, onTick?: (k: ReturnType<typeof createKraken>, t: number) => void) {
  const rng = new RngStreams(seed).stream('kraken');
  const k = createKraken(ZS, [0, 1, 2, 3]);
  const events: { t: number; ev: KrakenEvent }[] = [];
  for (let i = 0; i < 60 * 120 && k.phase === 'active'; i++) {
    const t = i * DT;
    onTick?.(k, t);
    for (const ev of stepKraken(k, DT, rng)) events.push({ t, ev });
  }
  return { k, events };
}

describe('kraken (M10.3)', () => {
  it('ignorado 80 s: entre 10 y 14 golpes, y se retira a 80 s', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { k, events } = run(seed);
      const strikes = events.filter((e) => e.ev.type === 'strike').length;
      expect(strikes, `semilla ${seed}`).toBeGreaterThanOrEqual(10);
      expect(strikes, `semilla ${seed}`).toBeLessThanOrEqual(14);
      expect(k.phase).toBe('gone');
      const retreat = events.find((e) => e.ev.type === 'retreat');
      expect(retreat!.t).toBeGreaterThanOrEqual(K.retreatS - DT);
      expect(retreat!.t).toBeLessThanOrEqual(K.retreatS + DT);
    }
  });

  it('todo golpe va precedido de un aviso de 1,2 s en el mismo tentáculo', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { events } = run(seed);
      for (const { t, ev } of events) {
        if (ev.type !== 'strike') continue;
        const warn = events.find((w) => w.ev.type === 'warn' && w.ev.tentacleId === ev.tentacleId && w.t <= t && t - w.t >= 1.2 - DT);
        expect(warn, `semilla ${seed} golpe a ${t.toFixed(2)} s`).toBeDefined();
      }
    }
  });

  it('nunca hay más de 2 tentáculos alzados a la vez', () => {
    for (let seed = 1; seed <= 10; seed++) {
      run(seed, (k) => {
        const up = k.tentacles.filter((t) => t.state === 'warn' || t.state === 'retract').length;
        expect(up).toBeLessThanOrEqual(K.maxActive);
      });
    }
  });

  it('los tentáculos quedan fuera de la cubierta: su hitbox nunca cae sobre el casco', () => {
    for (let seed = 1; seed <= 10; seed++) {
      run(seed, (k) => {
        for (const t of k.tentacles) {
          const hb = tentacleHitbox(t);
          expect(Math.abs(hb.x) - hb.r).toBeGreaterThanOrEqual(hullHalfWidthAt(SHIP_SHAPE.deckY, t.z));
          expect(hb.y).toBeGreaterThanOrEqual(SHIP_SHAPE.deckY);
        }
      });
    }
  });

  it('un golpeador con remo (14 de daño) recibe ≤ 6 golpes y el kraken se retira antes de 60 s', () => {
    for (let seed = 1; seed <= 30; seed++) {
      let lastSwing = -Infinity;
      const { k, events } = run(seed, (kr, t) => {
        // Cada segundo, remo sobre el tentáculo alzado más cercano al barco (z = 0 por convenio): primero el de z más pequeño en |z|.
        if (t - lastSwing < 1) return;
        const up = kr.tentacles.filter((q) => q.state === 'warn' || q.state === 'retract').sort((a, b) => Math.abs(a.z) - Math.abs(b.z));
        const target = up[0];
        if (target) {
          hitTentacle(kr, target.id, 14);
          lastSwing = t;
        }
      });
      const strikes = events.filter((e) => e.ev.type === 'strike').length;
      expect(strikes, `semilla ${seed}`).toBeLessThanOrEqual(6);
      expect(k.phase).toBe('gone');
      const retreat = events.find((e) => e.ev.type === 'retreat');
      expect(retreat!.t, `semilla ${seed}`).toBeLessThan(60);
    }
  });

  it('solo se golpea un tentáculo alzado; oculto no recibe daño', () => {
    const k = createKraken(ZS, [0, 1, 2, 3]);
    expect(hitTentacle(k, 0, 14).hit).toBe(false);
    k.tentacles[0]!.state = 'warn';
    expect(hitTentacle(k, 0, 14).hit).toBe(true);
    expect(k.tentacles[0]!.hp).toBe(K.hp - 14);
  });
});
