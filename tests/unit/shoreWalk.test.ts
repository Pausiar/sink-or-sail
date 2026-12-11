// Playa seca (M9.6): el jugador en el mundo, con los pies sobre la arena que sobresale del agua, conserva el control
// horizontal. Antes, con los pies por encima de la superficie menos swimEntryDepthM, caía sin control y se quedaba quieto.
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { buildIslandField, sampleIslandHeight } from '../../src/sim/world/islands';
import type { PlayerId } from '../../src/shared/types';

describe('playa seca (M9.6)', () => {
  it('camina hacia fuera sobre arena que sobresale del agua', async () => {
    const sim = await Simulation.create(3);
    sim.spawnShip({ keelYM: -1 });
    sim.setWeather(0, 0);
    sim.setWind(0, 0);
    sim.addPlayer({ id: 0, entityId: sim.entityIds.create(), inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
    const isl = sim.getWorldSpec().islands[0]!;
    const field = buildIslandField(isl);
    // Busca hacia fuera del centro un tramo de arena seca de 3 m: sobre el agua (y < 0) y por encima de 0,4 m.
    let start: { x: number; z: number; y: number } | null = null;
    let yaw = 0;
    for (let a = 0; a < 16 && !start; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const dx = Math.sin(ang);
      const dz = Math.cos(ang);
      for (let r = isl.r * 0.5; r < isl.r + 8 && !start; r += 0.5) {
        const x = isl.x + dx * r;
        const z = isl.z + dz * r;
        const y = sampleIslandHeight(field, x, z);
        const y3 = sampleIslandHeight(field, x + dx * 3, z + dz * 3);
        if (y > 0.4 && y3 > 0.4 && y < 2) {
          start = { x, z, y };
          yaw = Math.atan2(dx, dz);
        }
      }
    }
    expect(start).not.toBeNull();
    sim.placePlayer(0 as PlayerId, { frame: 'world', feet: start!, yaw, pitch: 0 });
    const inputs = new Map<PlayerId, PlayerInputFrame>();
    const f: PlayerInputFrame = { ...emptyInputFrame(), moveZ: 1 };
    inputs.set(0, f);
    for (let i = 0; i < 180; i++) sim.step(inputs);
    const p = sim.getState().players[0]!;
    const moved = Math.hypot(p.worldPos.x - start!.x, p.worldPos.z - start!.z);
    expect(moved).toBeGreaterThan(1.5);
  });
});
