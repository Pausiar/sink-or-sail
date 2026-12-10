// Liberación de la simulación (M6.8): dispose() libera los mundos Rapier, es idempotente y usarla después lanza un
// error claro. Así el cliente puede reiniciar con R sin fugar memoria WASM (ver NOTES.md, M6.5).
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';

describe('Simulation.dispose (M6.8)', () => {
  it('crea y libera 20 simulaciones seguidas sin errores', async () => {
    for (let i = 0; i < 20; i++) {
      const sim = await Simulation.create(1 + (i % 3));
      sim.spawnShip({ keelYM: -1 });
      sim.step(new Map());
      sim.dispose();
      expect(sim.isDisposed()).toBe(true);
    }
  }, 60_000);

  it('es idempotente: una segunda llamada no lanza', async () => {
    const sim = await Simulation.create(1);
    sim.dispose();
    expect(() => sim.dispose()).not.toThrow();
  });

  it('usar la simulación tras dispose lanza un error claro', async () => {
    const sim = await Simulation.create(1);
    sim.dispose();
    expect(() => sim.step(new Map())).toThrowError(/dispose/);
    expect(() => sim.getState()).toThrowError(/dispose/);
    expect(() => sim.spawnShip({ keelYM: -1 })).toThrowError(/dispose/);
  });

  it('una simulación nueva funciona después de liberar otra', async () => {
    const a = await Simulation.create(2);
    a.dispose();
    const b = await Simulation.create(2);
    b.spawnShip({ keelYM: -1 });
    b.step(new Map());
    expect(b.getState().tick).toBe(1);
    b.dispose();
  });
});
