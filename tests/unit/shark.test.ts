import { describe, expect, it } from 'vitest';
import { RngStreams } from '../../src/sim/core/rng';
import { damageShark, edgeDistanceM, spawnShark, startAttack, stepShark, type Shark, type SharkWorld } from '../../src/sim/enemies/shark';
import { TUNING } from '../../src/shared/tuning';

// Tiburón (PLAN.md M10.2): máx. 3 embestidas por ataque, 35 % de agujero en 2000 embestidas, nunca a < 150 m de una
// isla, huye con ≥ 10 de daño, muerde a nadadores a alcance.
const K = TUNING.shark;
const DT = 1 / 60;
const ISLANDS = [{ x: 0, z: -400, r: 60 }];

function world(shipX = 0, shipZ = 0, swimmers: { x: number; z: number }[] = []): SharkWorld {
  return { ship: { x: shipX, z: shipZ }, islands: ISLANDS, swimmers };
}

function shark(x: number, z: number): Shark {
  return { id: 1, x, z, hp: K.hp, state: 'circling', angle: 0, ramsLeft: 0, timerS: 0, dmgSinceFlee: 0, biteCdS: 0 };
}

describe('tiburón (M10.2)', () => {
  it('máximo 3 embestidas por ataque, y después se va', () => {
    const rng = new RngStreams(5).stream('shark');
    const w = world();
    const sh = spawnShark(1, 0, w)!;
    expect(sh).not.toBeNull();
    expect(startAttack(sh)).toBe(true);
    let rams = 0;
    let gone = false;
    for (let i = 0; i < 60 * 600 && !gone; i++) {
      for (const e of stepShark(sh, DT, w, rng)) {
        if (e.type === 'ram') rams += 1;
        if (e.type === 'gone') gone = true;
      }
    }
    expect(rams).toBe(K.maxRamsPerAttack);
    expect(gone).toBe(true);
  });

  it('probabilidad de agujero del 35 % ±3 % en 2000 embestidas', () => {
    const rng = new RngStreams(11).stream('shark');
    const w = world();
    let holes = 0;
    for (let i = 0; i < 2000; i++) {
      const sh = shark(0, K.ramReachM * 0.5);
      sh.state = 'charging';
      sh.ramsLeft = 1;
      const ev = stepShark(sh, DT, w, rng);
      const ram = ev.find((e) => e.type === 'ram');
      expect(ram).toBeDefined();
      if (ram && ram.type === 'ram' && ram.hole) holes += 1;
    }
    expect(holes / 2000).toBeGreaterThanOrEqual(0.32);
    expect(holes / 2000).toBeLessThanOrEqual(0.38);
  });

  it('huye al acumular ≥ 10 de daño y no antes', () => {
    const sh = shark(100, 0);
    damageShark(sh, 9);
    expect(sh.state).toBe('circling');
    damageShark(sh, 1);
    expect(sh.state).toBe('fleeing');
  });

  it('nunca entra a menos de 150 m de una isla, aunque el barco navegue junto a ella', () => {
    const rng = new RngStreams(3).stream('shark');
    let minEdge = Infinity;
    for (let seed = 0; seed < 40; seed++) {
      // Barco cerca de la isla: el círculo de ronda caería dentro de la franja prohibida.
      const shipX = 230 + seed;
      const w = world(shipX, -400 - 60 - 170 + seed * 0.5);
      const a = seed * 0.4;
      const sh = spawnShark(1, a, w);
      if (!sh) continue;
      startAttack(sh);
      for (let i = 0; i < 60 * 90; i++) {
        stepShark(sh, DT, w, rng);
        const e = edgeDistanceM(sh.x, sh.z, ISLANDS);
        if (sh.state !== 'gone') minEdge = Math.min(minEdge, e);
      }
    }
    expect(minEdge).toBeGreaterThanOrEqual(K.islandMinM);
  });

  it('muerde a un nadador a alcance (18 de daño, enfriamiento de 2 s)', () => {
    const rng = new RngStreams(4).stream('shark');
    const w = world(0, 0, [{ x: 50, z: 50 }]);
    const sh = shark(50, 51);
    const ev = stepShark(sh, DT, w, rng);
    const bite = ev.find((e) => e.type === 'bite');
    expect(bite).toBeDefined();
    expect(bite && bite.type === 'bite' ? bite.dmg : 0).toBe(K.biteDmg);
    expect(sh.biteCdS).toBeGreaterThan(0);
  });
});
