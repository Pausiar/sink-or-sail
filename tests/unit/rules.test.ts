// Reglas de victoria y derrota (PLAN.md §2.1, §2.4 y M6.5). Usa Simulation con guiones de entrada.
import { describe, expect, it } from 'vitest';
import { Simulation, type SimEvent } from '../../src/sim/simulation';
import { ScriptedInput, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import { DT } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';
import { inVictoryZone } from '../../src/sim/director/rules';

const TPS = 60;

/** Sim con barco en calma en la salida, sin viento, y un jugador (id 0) con su guion. */
async function setup(script: Record<number, Partial<PlayerInputFrame>> = {}): Promise<{ sim: Simulation; src: ScriptedInput }> {
  const sim = await Simulation.create(3);
  sim.setWeather(0, 0);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWind(0, 0);
  const src = new ScriptedInput(script);
  const slot: PlayerSlot = { id: 0, entityId: 100, inputSource: src, cosmetics: [], isLocal: true };
  sim.addPlayer(slot);
  return { sim, src };
}

/** Avanza un tick con la entrada del guion en `tick` y devuelve los eventos del tick. */
function tick(sim: Simulation, src: ScriptedInput, t: number): SimEvent[] {
  sim.step(new Map([[0, src.sample(t)]]));
  return sim.drainEvents();
}

describe('M6.5 reglas de victoria y derrota', () => {
  it('la partida empieza en "playing"', async () => {
    const { sim } = await setup();
    expect(sim.getState().phase).toBe('playing');
  });

  it('teletransportar el barco a la zona de la bocana → won, con evento Victory', async () => {
    const { sim, src } = await setup();
    const port = sim.getWorldSpec().port;
    // Fuera de la zona (120 m): sigue jugando.
    sim.placeShipForTest(port.x, port.z - 120, 0, 0);
    tick(sim, src, 1);
    expect(sim.getState().phase).toBe('playing');
    // Dentro de la zona (30 m de la bocana, en mar abierto frente al muelle): gana.
    sim.placeShipForTest(port.x, port.z - 30, 0, 0);
    const events = tick(sim, src, 2);
    expect(sim.getState().phase).toBe('won');
    expect(events.filter((e) => e.type === 'Victory')).toHaveLength(1);
    expect(events.some((e) => e.type === 'Defeat')).toBe(false);
  });

  it('la zona de victoria es un círculo de radio victoryRadiusM alrededor de la bocana', async () => {
    const { sim } = await setup();
    const port = sim.getWorldSpec().port;
    const r = TUNING.rules.victoryRadiusM;
    expect(r).toBe(80);
    expect(inVictoryZone(port.x, port.z + r - 0.01, port)).toBe(true);
    expect(inVictoryZone(port.x, port.z + r + 0.01, port)).toBe(false);
  });

  it('forzar 6000 L → lost tras 6 s desde el inicio del hundimiento', async () => {
    const { sim, src } = await setup();
    sim.getState().hull.floodL = TUNING.flood.sinkL;
    tick(sim, src, 1);
    const hull = sim.getState().hull;
    expect(hull.sinking).toBe(true);
    const start = hull.sinkStartS!;
    let lostAt = -1;
    for (let t = 2; t <= 2 + 8 * TPS && lostAt < 0; t++) {
      const events = tick(sim, src, t);
      if (events.some((e) => e.type === 'Defeat')) lostAt = sim.getState().timeS;
    }
    expect(sim.getState().phase).toBe('lost');
    const elapsed = lostAt - start;
    expect(Math.abs(elapsed - TUNING.rules.sinkDelayS)).toBeLessThanOrEqual(DT + 1e-9);
  });

  it('estructura a 0 → lost inmediato, con motivo structure', async () => {
    const { sim, src } = await setup();
    sim.getState().hull.structure = 0;
    const events = tick(sim, src, 1);
    expect(sim.getState().phase).toBe('lost');
    expect(events).toContainEqual(expect.objectContaining({ type: 'Defeat', reason: 'structure' }));
  });

  it('el hundimiento da la derrota con motivo sinking, no structure', async () => {
    const { sim, src } = await setup();
    sim.getState().hull.floodL = TUNING.flood.sinkL;
    const events: SimEvent[] = [];
    for (let t = 1; t <= 8 * TPS && sim.getState().phase === 'playing'; t++) events.push(...tick(sim, src, t));
    expect(events).toContainEqual(expect.objectContaining({ type: 'Defeat', reason: 'sinking' }));
  });

  it('tras la victoria la sim sigue corriendo, ignora las órdenes de los jugadores y no vuelve a emitir fin', async () => {
    // Moverse hacia +z durante 2 s con la partida ya ganada no mueve al jugador.
    const moves: Record<number, Partial<PlayerInputFrame>> = {};
    for (let t = 10; t < 10 + 2 * TPS; t++) moves[t] = { moveZ: 1 };
    const { sim, src } = await setup(moves);
    const port = sim.getWorldSpec().port;
    sim.placeShipForTest(port.x, port.z - 30, 0, 0);
    tick(sim, src, 1);
    expect(sim.getState().phase).toBe('won');
    const tickAtEnd = sim.getState().tick;
    const z0 = sim.getState().players[0]!.localPos.z;
    const shipAtEnd = sim.getState().ship!.pos;
    let victoriesAfter = 0;
    for (let t = 2; t < 10 + 2 * TPS + 60; t++) {
      victoriesAfter += tick(sim, src, t).filter((e) => e.type === 'Victory' || e.type === 'Defeat').length;
    }
    expect(victoriesAfter).toBe(0);
    expect(sim.getState().phase).toBe('won');
    // La sim sigue: avanza el reloj y el barco se mueve con las olas.
    expect(sim.getState().tick).toBeGreaterThan(tickAtEnd);
    const shipNow = sim.getState().ship!.pos;
    expect(Math.hypot(shipNow.x - shipAtEnd.x, shipNow.y - shipAtEnd.y, shipNow.z - shipAtEnd.z)).toBeGreaterThan(0);
    // El jugador no se mueve con su guion (moveZ = 1 durante 2 s daría unos 8 m).
    expect(Math.abs(sim.getState().players[0]!.localPos.z - z0)).toBeLessThan(0.05);
  });

  it('es determinista: mismo guion, misma fase y mismo hash', async () => {
    const run = async (): Promise<{ phase: string; hash: number }> => {
      const { sim, src } = await setup();
      sim.getState().hull.floodL = TUNING.flood.sinkL;
      for (let t = 1; t <= 7 * TPS; t++) tick(sim, src, t);
      return { phase: sim.getState().phase, hash: sim.hash() };
    };
    const a = await run();
    const b = await run();
    expect(a).toEqual(b);
    expect(a.phase).toBe('lost');
  });
});
