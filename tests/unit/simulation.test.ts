import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, ScriptedInput, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import { TUNING } from '../../src/shared/tuning';

/** Entradas de prueba fijas: un jugador que se mueve y salta en ticks concretos. */
function scriptedInputs(tick: number): Map<number, PlayerInputFrame> {
  const source = new ScriptedInput({ 10: { moveX: 1, jump: true }, 200: { slot: 2 } });
  return new Map([[0, source.sample(tick)]]);
}

function makeSlot(id: number): PlayerSlot {
  return {
    id,
    entityId: 100 + id,
    inputSource: new ScriptedInput({}),
    cosmetics: [],
    isLocal: id === 0,
  };
}

async function run(seed: number, ticks: number): Promise<Simulation> {
  const sim = await Simulation.create(seed);
  sim.addPlayer(makeSlot(0));
  for (let t = 1; t <= ticks; t++) {
    sim.step(scriptedInputs(t));
  }
  return sim;
}

describe('emptyInputFrame y ScriptedInput', () => {
  it('emptyInputFrame no tiene acciones pulsadas', () => {
    const f = emptyInputFrame();
    expect(f.moveX).toBe(0);
    expect(f.moveZ).toBe(0);
    expect(f.jump).toBe(false);
    expect(f.slot).toBe(-1);
  });

  it('ScriptedInput devuelve el frame indicado y vacío en el resto de ticks', () => {
    const src = new ScriptedInput({ 5: { moveX: 1, jump: true } });
    expect(src.sample(5)).toEqual({ ...emptyInputFrame(), moveX: 1, jump: true });
    expect(src.sample(6)).toEqual(emptyInputFrame());
  });
});

describe('Simulation', () => {
  it('600 pasos dan timeS === 10 y tick 600', async () => {
    const sim = await run(1, 600);
    expect(sim.getState().tick).toBe(600);
    expect(Math.abs(sim.getState().timeS - 10)).toBeLessThan(1e-9);
  });

  it('el spinner gira a TUNING.spinnerSpeedRadPerS', async () => {
    const sim = await run(1, 60); // 1 segundo
    expect(sim.getState().spinAngle).toBeCloseTo(TUNING.spinnerSpeedRadPerS, 9);
  });

  it('misma semilla e inputs dan el mismo hash tras 600 pasos', async () => {
    const a = await run(42, 600);
    const b = await run(42, 600);
    expect(a.hash()).toBe(b.hash());
  });

  it('semillas distintas dan hash distinto (la semilla está en el estado)', async () => {
    const a = await run(42, 600);
    const b = await run(43, 600);
    expect(a.getState().seed).not.toBe(b.getState().seed);
    expect(a.hash()).not.toBe(b.hash());
  });

  it('addPlayer rechaza un id repetido', async () => {
    const sim = await Simulation.create(1);
    sim.addPlayer(makeSlot(0));
    expect(() => sim.addPlayer(makeSlot(0))).toThrow();
  });
});
