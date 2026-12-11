import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { swimFeetTargetY } from '../../src/sim/player/swim';
import { TUNING } from '../../src/shared/tuning';
import type { PlayerId } from '../../src/shared/types';

// Nado sobre un lomo de arena (PLAN.md M9.6, bug de M4.5): la altura de nado no puede hundir los pies bajo el lecho.
// Semilla 3, junto a la isla que el explorador usa en su ruta: el lecho sube a -0,4 m (0,4 m bajo la superficie) y el
// cuerpo nadando a -1,55 m de los pies quedaba contra el lomo, con velocidad cero y el avance mantenido.

async function swimFrom(x: number, z: number, ticks: number): Promise<{ moved: number; endZ: number }> {
  const sim = await Simulation.create(3);
  sim.setWeather(0, 0);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWind(0, 0);
  sim.addPlayer({ id: 0, entityId: 100, inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
  sim.placePlayer(0 as PlayerId, { frame: 'world', feet: { x, y: swimFeetTargetY(0), z }, yaw: 0, pitch: 0 });
  const inputs = new Map<PlayerId, PlayerInputFrame>();
  for (let i = 0; i < ticks; i++) {
    inputs.set(0, { ...emptyInputFrame(), moveZ: 1 });
    sim.step(inputs);
  }
  const p = sim.getState().players[0]!;
  return { moved: Math.hypot(p.worldPos.x - x, p.worldPos.z - z), endZ: p.worldPos.z };
}

describe('nado sobre un lomo de arena (M9.6)', () => {
  it('nadando hacia la isla desde (-95, -975), con el lecho a -0,4 m, avanza más de 5 m en 4 s', async () => {
    const r = await swimFrom(-95, -975, 240);
    expect(r.moved).toBeGreaterThan(5);
  });

  it('desde (-100, -980) (lecho a -4 m) también avanza más de 5 m: el cambio no toca el agua profunda', async () => {
    const r = await swimFrom(-100, -980, 240);
    expect(r.moved).toBeGreaterThan(5);
  });

  it('desde (-91, -971), con los pies bajo el lecho (-0,4 m), sale del empotramiento y avanza más de 5 m (depenetración)', async () => {
    const r = await swimFrom(-91, -971, 240);
    expect(r.moved).toBeGreaterThan(5);
  });
});
