import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame } from '../../src/sim/players/inputFrame';
import type { CombatEvent } from '../../src/sim/core/events';

// Integración de M10.1–M10.3 en la sim: el kraken aparece con aviso, sus golpes abren agujeros bajo flotación y bajan la
// estructura, y el director dispara los ataques de tiburón. Las semillas se eligen con el propio director.
async function krakenSeed(want: boolean): Promise<number> {
  const { Director } = await import('../../src/sim/director/director');
  for (let s = 1; ; s++) if (Director.create(s).krakenRolled === want) return s;
}

async function newSim(seed: number) {
  const sim = await Simulation.create(seed);
  sim.spawnShip();
  sim.addPlayer({ id: 0, entityId: sim.entityIds.create(), inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
  return sim;
}

describe('amenazas del mar en la sim (M10.1–M10.3)', () => {
  it('el kraken avisa a 720 s y llega a 740 s, solo si salió en el dado', async () => {
    const sim = await newSim(await krakenSeed(true));
    sim.setTime(719);
    expect(sim.drainEvents().some((e) => e.type === 'KrakenWarning')).toBe(false);
    sim.setTime(720.5);
    const warn = sim.drainEvents().filter((e) => e.type === 'KrakenWarning');
    expect(warn).toHaveLength(1);
    expect(sim.getState().kraken).toBeNull();
    sim.setTime(741);
    expect(sim.getState().kraken).not.toBeNull();
    expect(sim.getState().kraken!.tentacles).toHaveLength(4);
  });

  it('sin kraken en el dado, la partida no tiene kraken a ningún tiempo', async () => {
    const sim = await newSim(await krakenSeed(false));
    sim.setTime(1200);
    expect(sim.getState().kraken).toBeNull();
    expect(sim.drainEvents().some((e) => e.type === 'KrakenWarning')).toBe(false);
  });

  it('un golpe de tentáculo abre un agujero grande bajo flotación y resta 10 de estructura', async () => {
    const sim = await newSim(await krakenSeed(true));
    sim.setTime(741);
    let strike: CombatEvent | null = null;
    let drop = 0;
    for (let i = 0; i < 60 * 40 && !strike; i++) {
      const before = sim.getState().hull.structure;
      sim.step(new Map());
      for (const e of sim.drainEvents()) if (e.type === 'TentacleStrike') strike = e;
      if (strike) drop = before - sim.getState().hull.structure;
    }
    expect(strike).not.toBeNull();
    expect(drop).toBe(10);
    const large = sim.getState().hull.holes.filter((h) => h.size === 'large');
    expect(large.length).toBeGreaterThanOrEqual(1);
    const slot = sim.getState().hull.holes.find((h) => h.size === 'large')!.slotId;
    const { SHIP_SHAPE } = await import('../../src/sim/ship/shipShape');
    expect(SHIP_SHAPE.holeSlots.find((q) => q.id === slot)!.belowWaterline).toBe(true);
  });

  it('el director dispara ataques de tiburón: el primero aparece con un tiburón circulando', async () => {
    const seed = 3;
    const { Director } = await import('../../src/sim/director/director');
    const t0 = Director.create(seed).sharkAttackTimesS[0]!;
    const sim = await newSim(seed);
    sim.setTime(t0 + 0.5);
    const sharks = sim.getState().sharks;
    expect(sharks.length).toBeGreaterThanOrEqual(1);
    expect(sharks.some((s) => s.state === 'charging' || s.state === 'circling')).toBe(true);
  });

  it('la tormenta de M3.1 activa el viento de tormenta (≥ 18 m/s) durante su intervalo', async () => {
    const sim = await newSim(3);
    const { Weather } = await import('../../src/sim/world/weather');
    const { Director } = await import('../../src/sim/director/director');
    const cal = Weather.create(3, { courseToPortRad: 0, stormAvoid: Director.create(3).stormAvoidWindow() }).calendar;
    const st = cal[0]!;
    sim.setTime(st.startS + 1);
    sim.step(new Map());
    expect(sim.getState().controls.wind.speed).toBeGreaterThanOrEqual(st.windSpeed - 0.01);
  });
});
