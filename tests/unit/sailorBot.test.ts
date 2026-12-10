// Bot de navegación (PLAN.md M6.8): llega al timón, iza la vela y la nave avanza hacia el puerto. Pruebas cortas
// (2 semillas, 3 min de sim) con tiempo acotado.
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { SailorBot } from '../../src/sim/bots/sailorBot';
import { TICK_HZ } from '../../src/sim/core/clock';
import type { PlayerId } from '../../src/shared/types';

const SEEDS = [1, 2];
const SIM_MIN = 3;
/** Avance mínimo hacia el puerto en SIM_MIN minutos de navegación (m). A 4 m/s son ~700 m; se exige la mitad. */
const MIN_PROGRESS_M = 300;

interface BotRun {
  reachedHelm: boolean;
  maxHoist: number;
  distStartM: number;
  distEndM: number;
  finite: boolean;
}

/** Navega SIM_MIN minutos con el bot como jugador 0 y resume lo que hizo. */
async function runBot(seed: number): Promise<BotRun> {
  const sim = await Simulation.create(seed);
  sim.spawnShip();
  sim.addPlayer({
    id: 0,
    entityId: sim.entityIds.create(),
    inputSource: { sample: () => emptyInputFrame() },
    cosmetics: [],
    isLocal: true,
  });
  const bot = new SailorBot(0 as PlayerId, sim.getWorldSpec());
  const port = sim.getWorldSpec().port;
  const inputs = new Map<PlayerId, PlayerInputFrame>();
  const distTo = (): number => {
    const pos = sim.getState().ship?.pos;
    if (!pos) throw new Error('el barco no existe');
    return Math.hypot(port.x - pos.x, port.z - pos.z);
  };
  const distStartM = distTo();
  let reachedHelm = false;
  let maxHoist = 0;
  let finite = true;
  for (let i = 0; i < SIM_MIN * 60 * TICK_HZ; i++) {
    inputs.set(0, bot.frame(sim.getState()));
    sim.step(inputs);
    sim.drainEvents();
    const st = sim.getState();
    if (st.players[0]?.station?.type === 'helm') reachedHelm = true;
    maxHoist = Math.max(maxHoist, st.controls.hoist);
    if (!Number.isFinite(st.controls.headingRad) || !Number.isFinite(distTo())) finite = false;
  }
  return { reachedHelm, maxHoist, distStartM, distEndM: distTo(), finite };
}

describe('sailorBot (M6.8)', () => {
  it('llega al timón, iza la vela al 100 % y avanza hacia el puerto', async () => {
    for (const seed of SEEDS) {
      const r = await runBot(seed);
      expect(r.finite, `semilla ${seed}: sin NaN`).toBe(true);
      expect(r.reachedHelm, `semilla ${seed}: ocupa el timón`).toBe(true);
      expect(r.maxHoist, `semilla ${seed}: vela izada al 100 %`).toBe(1);
      const progress = r.distStartM - r.distEndM;
      expect(progress, `semilla ${seed}: avance hacia el puerto (m)`).toBeGreaterThan(MIN_PROGRESS_M);
    }
  }, 20_000);
});
