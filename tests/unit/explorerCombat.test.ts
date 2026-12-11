import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { SailorBot } from '../../src/sim/bots/sailorBot';
import { buildIslandField, sampleIslandHeight } from '../../src/sim/world/islands';
import type { PlayerId } from '../../src/shared/types';

// Combate del explorador fuera del barco (PLAN.md M9.6): golpea a un enemigo a menos de 2 m. Aislado de la navegación:
// el jugador empieza en el centro de la isla más cercana al inicio. La retirada ante el aviso del esqueleto no tiene
// prueba todavía: el jugador no se desplaza en esta preparación (ver NOTES.md M9.6).

async function setup(seed: number): Promise<{ sim: Simulation; bot: SailorBot }> {
  const sim = await Simulation.create(seed);
  sim.spawnShip();
  sim.addPlayer({ id: 0, entityId: sim.entityIds.create(), inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
  const world = sim.getWorldSpec();
  const isl = world.islands.reduce((a, b) =>
    Math.hypot(a.x - world.start.x, a.z - world.start.z) <= Math.hypot(b.x - world.start.x, b.z - world.start.z) ? a : b,
  );
  const groundY = sampleIslandHeight(buildIslandField(isl), isl.x, isl.z);
  sim.placePlayer(0 as PlayerId, { frame: 'world', feet: { x: isl.x, y: groundY, z: isl.z }, yaw: 0, pitch: 0 });
  sim.step(new Map());
  const bot = new SailorBot(0 as PlayerId, world, 'explorer');
  return { sim, bot };
}

describe('explorador: combate fuera del barco (M9.6)', () => {
  it('con un enemigo a menos de 2 m le golpea: hay golpes del jugador sobre un enemigo', async () => {
    const { sim, bot } = await setup(1);
    sim.spawnEnemyNearPlayer('skeleton', 0 as PlayerId, 1.5);
    const inputs = new Map<PlayerId, PlayerInputFrame>();
    let meleeOnEnemy = 0;
    for (let i = 0; i < 600 && meleeOnEnemy === 0; i++) {
      inputs.set(0, bot.frame(sim.getState()));
      sim.step(inputs);
      for (const e of sim.drainEvents()) if (e.type === 'MeleeHit' && e.targetKind === 'enemy') meleeOnEnemy += 1;
    }
    expect(meleeOnEnemy).toBeGreaterThan(0);
  });
});
