import { describe, expect, it } from 'vitest';
import { RngStreams } from '../../src/sim/core/rng';
import { makeEnemy, type Enemy } from '../../src/sim/enemies/enemyCommon';
import type { Shark } from '../../src/sim/enemies/shark';
import {
  ACCORDION_SLEEP_CHANCE,
  DRUM_DANCE_CHANCE,
  SUSTAIN_S,
  TRUMPET_FLEE_S,
  applyNoise,
  noiseRadiusM,
  stepInstrument,
} from '../../src/sim/items/instruments';
import type { PlayerState } from '../../src/sim/core/state';
import { ITEM_DEFS } from '../../src/sim/items/itemDefs';
import { TICK_HZ } from '../../src/sim/core/clock';
import type { PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { emptyInputFrame } from '../../src/sim/players/inputFrame';

const flat = () => 0;
const skeleton = (id: number, x: number, z: number): Enemy => makeEnemy(id, 'skeleton', 0, { x, z }, 20, flat);
const serpent = (id: number, x: number, z: number): Enemy => makeEnemy(id, 'serpent', 0, { x, z }, 20, flat);
const shark = (id: number, x: number, z: number): Shark => ({ id, x, z, hp: 40, state: 'circling', angle: 0, ramsLeft: 0, timerS: 0, dmgSinceFlee: 0, biteCdS: 0 });

describe('instrumentos (M11.1)', () => {
  it('gaita a 50 m de un esqueleto dormido lo pone en aggro', () => {
    const e = skeleton(1, 50, 0);
    expect(e.phase).toBe('idle');
    const r = noiseRadiusM('bagpipe', false);
    applyNoise('bagpipe', { x: 0, z: 0, radiusM: r }, { enemies: [e], sharks: [] }, RngStreams.prototype && new RngStreams(1).stream('noise'));
    expect(e.phase).toBe('aggro');
  });

  it('nota sostenida: 3 s seguidos dan +50 % de radio', () => {
    expect(noiseRadiusM('drum', true)).toBeCloseTo(noiseRadiusM('drum', false) * 1.5, 6);
    expect(noiseRadiusM('bagpipe', false)).toBe((ITEM_DEFS.bagpipe.data.noiseRadiusM as number));
    // Un jugador tocando la gaita: a los 3 s el evento lleva sustained y el radio ya es 90 m.
    const inv = { slots: [{ defId: 'bagpipe', liters: 0 }], selected: 0 };
    const p = { id: 0, inventory: inv, station: null, worldPos: { x: 4, z: 5 }, noteS: 0 } as unknown as PlayerState;
    const f: PlayerInputFrame = { ...emptyInputFrame(), primary: true };
    const dt = 1 / TICK_HZ;
    let first = null as ReturnType<typeof stepInstrument>;
    let sustainedEv = null as ReturnType<typeof stepInstrument>;
    for (let i = 0; i < Math.round(SUSTAIN_S * TICK_HZ) + 2; i++) {
      const ev = stepInstrument(p, f, dt);
      if (ev && first === null) first = ev;
      if (ev && ev.sustained) sustainedEv = ev;
    }
    expect(first?.sustained).toBe(false);
    expect(first?.radiusM).toBe((ITEM_DEFS.bagpipe.data.noiseRadiusM as number));
    expect(sustainedEv?.radiusM).toBeCloseTo((ITEM_DEFS.bagpipe.data.noiseRadiusM as number) * 1.5, 6);
  });

  it('tambor: 50 % ± 5 % de los esqueletos bailan en 1000 pruebas', () => {
    const rng = new RngStreams(7).stream('noise');
    let dance = 0;
    for (let i = 0; i < 1000; i++) {
      const e = skeleton(i, 10, 0);
      applyNoise('drum', { x: 0, z: 0, radiusM: 40 }, { enemies: [e], sharks: [] }, rng);
      if (e.phase === 'stunned') {
        dance += 1;
        expect(e.stunLeftS).toBe(3);
      }
    }
    expect(dance / 1000).toBeGreaterThan(DRUM_DANCE_CHANCE - 0.05);
    expect(dance / 1000).toBeLessThan(DRUM_DANCE_CHANCE + 0.05);
  });

  it('acordeón: serpientes en el radio duermen 5 s con 40 %; el resto aggro', () => {
    const rng = new RngStreams(9).stream('noise');
    let sleep = 0;
    for (let i = 0; i < 1000; i++) {
      const e = serpent(i, 5, 0);
      applyNoise('accordion', { x: 0, z: 0, radiusM: 35 }, { enemies: [e], sharks: [] }, rng);
      if (e.phase === 'stunned') sleep += 1;
      else expect(e.phase).toBe('aggro');
    }
    expect(sleep / 1000).toBeGreaterThan(ACCORDION_SLEEP_CHANCE - 0.05);
    expect(sleep / 1000).toBeLessThan(ACCORDION_SLEEP_CHANCE + 0.05);
  });

  it('trompeta ahuyenta tiburones 30 s y despierta a los esqueletos del radio', () => {
    const sh = shark(1, 20, 0);
    const e = skeleton(2, 25, 0);
    applyNoise('trumpet', { x: 0, z: 0, radiusM: 70 }, { enemies: [e], sharks: [sh] }, new RngStreams(3).stream('noise'));
    expect(sh.state).toBe('fleeing');
    expect(sh.timerS).toBe(TRUMPET_FLEE_S);
    expect(e.phase).toBe('aggro');
  });

  it('gaita: tiburones en el radio atacan de inmediato', () => {
    const sh = shark(1, 30, 0);
    applyNoise('bagpipe', { x: 0, z: 0, radiusM: 60 }, { enemies: [], sharks: [sh] }, new RngStreams(3).stream('noise'));
    expect(sh.state).toBe('charging');
  });

  it('ukelele no tiene efecto; un enemigo fuera del radio no se toca', () => {
    const e = skeleton(3, 80, 0);
    expect(applyNoise('ukulele', { x: 0, z: 0, radiusM: 20 }, { enemies: [e], sharks: [] }, new RngStreams(3).stream('noise'))).toBe(0);
    applyNoise('bagpipe', { x: 0, z: 0, radiusM: 60 }, { enemies: [e], sharks: [] }, new RngStreams(3).stream('noise'));
    expect(e.phase).toBe('idle');
  });
});
