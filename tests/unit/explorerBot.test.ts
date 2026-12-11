// Bot explorador (PLAN.md M7.6): planifica 2 islas cercanas a la ruta, fondea junto a ellas, desembarca, recoge lo
// visible y vuelve a navegar. Pruebas con una semilla y tiempo acotado.
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { SailorBot } from '../../src/sim/bots/sailorBot';
import { TICK_HZ } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';
import type { PlayerId } from '../../src/shared/types';

const SEED = 1;
const SIM_MIN = 35;

async function setup(seed: number): Promise<{ sim: Simulation; bot: SailorBot }> {
  const sim = await Simulation.create(seed);
  sim.spawnShip();
  sim.addPlayer({
    id: 0,
    entityId: sim.entityIds.create(),
    inputSource: { sample: () => emptyInputFrame() },
    cosmetics: [],
    isLocal: true,
  });
  sim.placeItem('bucket', TUNING.sailorBot.bucketStartX, TUNING.sailorBot.bucketStartZ, 'hold');
  const bot = new SailorBot(0 as PlayerId, sim.getWorldSpec(), 'explorer');
  return { sim, bot };
}

describe('explorerBot (M7.6)', () => {
  it('planifica 2 islas cercanas a la ruta, en orden de recorrido, con fondeo fuera de cada isla', async () => {
    const { sim, bot } = await setup(SEED);
    const inputs = new Map<PlayerId, PlayerInputFrame>();
    inputs.set(0, bot.frame(sim.getState()));
    const visits = (bot as unknown as { visits: { island: { x: number; z: number; r: number }; anchor: { x: number; z: number } }[] }).visits;
    expect(visits).toHaveLength(TUNING.sailorBot.explorerIslands);
    const world = sim.getWorldSpec();
    const along = (p: { x: number; z: number }): number => {
      const dx = world.port.x - world.start.x;
      const dz = world.port.z - world.start.z;
      return ((p.x - world.start.x) * dx + (p.z - world.start.z) * dz) / (dx * dx + dz * dz);
    };
    expect(along(visits[0]!.island)).toBeLessThanOrEqual(along(visits[1]!.island));
    for (const v of visits) {
      const d = Math.hypot(v.anchor.x - v.island.x, v.anchor.z - v.island.z);
      expect(d).toBeGreaterThan(v.island.r);
      expect(d).toBeLessThan(v.island.r + TUNING.sailorBot.anchorOffsetM + 30);
    }
  });

  it('desembarca, recoge al menos un objeto o cofre y vuelve a navegar tras cada visita', async () => {
    const { sim, bot } = await setup(SEED);
    const inputs = new Map<PlayerId, PlayerInputFrame>();
    for (let i = 0; i < SIM_MIN * 60 * TICK_HZ; i++) {
      inputs.set(0, bot.frame(sim.getState()));
      sim.step(inputs);
      sim.drainEvents();
      if (sim.getState().phase !== 'playing') break;
    }
    const stats = bot.explorerStats();
    expect(stats.visits).toBeGreaterThanOrEqual(1);
    expect(stats.taken).toBeGreaterThanOrEqual(1);
  }, 120_000);
});
