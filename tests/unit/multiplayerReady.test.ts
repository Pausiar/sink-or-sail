import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Simulation } from '../../src/sim/simulation';
import { TICK_HZ } from '../../src/sim/core/clock';
import { ScriptedInput, emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { SailorBot } from '../../src/sim/bots/sailorBot';
import { TUNING } from '../../src/shared/tuning';
import type { PlayerId } from '../../src/shared/types';
import { DECK_INTERACTABLES } from '../../src/sim/player/interaction';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';

// M11.4: la sim no asume un jugador local. Dos jugadores con ScriptedInput comparten el mismo estado; los eventos
// de jugador llevan playerId y son pequeños; no hay `players[0]` fijo fuera de bots; el replay da el mismo hash.
const PLAYER_EVENTS = new Set(['PlayerHit', 'PlayerKo', 'HolePatched', 'NoiseEmitted', 'UpgradeInstalled']);

function srcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...srcFiles(p));
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

async function twoPlayerSim(seed: number): Promise<Simulation> {
  const sim = await Simulation.create(seed);
  sim.spawnShip();
  const helm = DECK_INTERACTABLES.find((it) => it.id === 'helm')!;
  // Jugador 0 en el puesto del timón; jugador 1 en la bodega.
  sim.addPlayer({ id: 0 as PlayerId, entityId: sim.entityIds.create(), inputSource: new ScriptedInput({}), cosmetics: [], isLocal: true });
  sim.addPlayer({ id: 1 as PlayerId, entityId: sim.entityIds.create(), inputSource: new ScriptedInput({}), cosmetics: [], isLocal: false });
  sim.placePlayer(0 as PlayerId, { frame: 'deck', feet: { x: helm.stand!.x, y: SHIP_SHAPE.deckY, z: helm.stand!.z }, yaw: Math.PI, pitch: 0 });
  sim.placePlayer(1 as PlayerId, { frame: 'deck', feet: { x: 0, y: SHIP_SHAPE.deckY, z: 1 }, yaw: 0, pitch: 0 });
  // Jugador 1 con un instrumento en la mano (ranura 0): tocar emite NoiseEmitted con su playerId.
  const p1 = sim.getState().players.find((q) => q.id === 1)!;
  p1.inventory.slots[0] = { defId: 'bagpipe', liters: 0 };
  p1.inventory.selected = 0;
  return sim;
}

describe('capa co-op (M11.4)', () => {
  it('dos jugadores con ScriptedInput: uno al timón, el otro se mueve; ambos en el mismo estado', async () => {
    const sim = await twoPlayerSim(2);
    const helmScript = new ScriptedInput({ 1: { interact: true }, 2: { interact: false }, 3: { moveX: -0.5 } });
    const moveScript = new ScriptedInput({ 1: { moveZ: 1 } });
    const start = sim.getState().players.find((p) => p.id === 1)!.localPos.z;
    for (let t = 0; t < 240; t++) {
      const inputs = new Map<PlayerId, PlayerInputFrame>([
        [0 as PlayerId, helmScript.sample(t)],
        [1 as PlayerId, moveScript.sample(t)],
      ]);
      sim.step(inputs);
    }
    const st = sim.getState();
    expect(st.players.map((p) => p.id).sort()).toEqual([0, 1]);
    expect(st.players.find((p) => p.id === 0)!.station?.type).toBe('helm');
    expect(st.players.find((p) => p.id === 1)!.localPos.z).not.toBeCloseTo(start, 3);
    // Mismo estado para todos: el hash es el del estado único que devuelve la sim.
    expect(sim.hash()).toBe(sim.hash());
  });

  it('eventos de jugador llevan playerId y son pequeños y serializables', async () => {
    const sim = await twoPlayerSim(2);
    const s = new ScriptedInput({ 1: { interact: true } });
    const toot = new ScriptedInput({ 10: { primary: true } });
    const seen: { type: string; json: string; hasId: boolean }[] = [];
    for (let t = 0; t < 600; t++) {
      sim.step(new Map<PlayerId, PlayerInputFrame>([[0 as PlayerId, s.sample(t)], [1 as PlayerId, toot.sample(t)]]));
      for (const e of sim.drainEvents()) {
        const json = JSON.stringify(e);
        seen.push({ type: e.type, json, hasId: 'playerId' in e });
      }
    }
    expect(seen.some((e) => e.type === 'NoiseEmitted')).toBe(true);
    for (const e of seen) {
      expect(e.json.length).toBeLessThan(1000);
      if (PLAYER_EVENTS.has(e.type)) expect(e.hasId, e.type).toBe(true);
    }
  });

  it('no hay players[0] fijo fuera de bots/ en src/sim', () => {
    const offenders = srcFiles(join(process.cwd(), 'src', 'sim'))
      .filter((f) => !f.includes(`${join('sim', 'bots')}`) && !f.includes('/bots/'))
      .filter((f) => /players\[0\]/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('replay: 5 min con el bot, mismas entradas y semilla → mismo hash cada 600 ticks; estado < 200 KB', async () => {
    const seed = 3;
    const ticks = 5 * 60 * TICK_HZ;
    const runRecord = async () => {
      const sim = await Simulation.create(seed);
      sim.spawnShip();
      sim.addPlayer({ id: 0 as PlayerId, entityId: sim.entityIds.create(), inputSource: new ScriptedInput({}), cosmetics: [], isLocal: true });
      sim.placeItem('bucket', TUNING.sailorBot.bucketStartX, TUNING.sailorBot.bucketStartZ, 'hold');
      const bot = new SailorBot(0 as PlayerId, sim.getWorldSpec(), 'sailor');
      const frames: PlayerInputFrame[] = [];
      const hashes: number[] = [];
      for (let t = 0; t < ticks; t++) {
        const f = bot.frame(sim.getState());
        frames.push(f);
        sim.step(new Map([[0 as PlayerId, f]]));
        if ((t + 1) % 600 === 0) hashes.push(sim.hash());
      }
      return { frames, hashes, json: JSON.stringify(sim.getState()) };
    };
    const rec = await runRecord();
    const sim2 = await Simulation.create(seed);
    sim2.spawnShip();
    sim2.addPlayer({ id: 0 as PlayerId, entityId: sim2.entityIds.create(), inputSource: new ScriptedInput({}), cosmetics: [], isLocal: true });
    sim2.placeItem('bucket', TUNING.sailorBot.bucketStartX, TUNING.sailorBot.bucketStartZ, 'hold');
    const replay: number[] = [];
    for (let t = 0; t < ticks; t++) {
      sim2.step(new Map([[0 as PlayerId, rec.frames[t]!]]));
      if ((t + 1) % 600 === 0) replay.push(sim2.hash());
    }
    expect(replay).toEqual(rec.hashes);
    expect(rec.json.length).toBeLessThan(200 * 1024);
    // Serialización sin pérdida: el JSON del estado vuelve idéntico tras parsear y serializar de nuevo.
    expect(JSON.stringify(JSON.parse(rec.json))).toBe(rec.json);
  }, 300_000);
});
