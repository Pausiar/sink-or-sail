import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { TICK_HZ } from '../../src/sim/core/clock';
import { emptyInputFrame } from '../../src/sim/players/inputFrame';
import { SailorBot } from '../../src/sim/bots/sailorBot';
import { TUNING } from '../../src/shared/tuning';
import type { PlayerId } from '../../src/shared/types';

// M10.5: el bot de navegación defiende el barco del kraken desde cubierta. Semilla 5: el kraken llega a los 740 s y
// el bot golpea tentáculos alzados (EnemyHit con enemyKind 'kraken'). Si no golpeara nunca, esta prueba falla.
describe('bot sailor contra el kraken (M10.5)', () => {
  it('golpea a un tentáculo alzado desde cubierta antes de 16 min de sim (semilla 5)', async () => {
    const sim = await Simulation.create(5);
    sim.spawnShip();
    const id = 0 as PlayerId;
    sim.addPlayer({ id, entityId: sim.entityIds.create(), inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
    sim.placeItem('bucket', TUNING.sailorBot.bucketStartX, TUNING.sailorBot.bucketStartZ, 'hold');
    const bot = new SailorBot(id, sim.getWorldSpec(), 'sailor');
    const inputs = new Map<PlayerId, ReturnType<typeof emptyInputFrame>>();
    let hits = 0;
    const max = Math.round(16 * 60 * TICK_HZ);
    for (let i = 0; i < max && hits === 0; i++) {
      inputs.set(id, bot.frame(sim.getState()));
      sim.step(inputs);
      for (const e of sim.drainEvents()) {
        if (e.type === 'EnemyHit' && e.enemyKind === 'kraken') hits += 1;
      }
      if (sim.getState().phase !== 'playing') break;
    }
    expect(hits).toBeGreaterThan(0);
  }, 180_000);
});
