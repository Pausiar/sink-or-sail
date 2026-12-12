// Mejoras en partida (PLAN.md M11.2, §2.8): cada mejora se instala con E en el punto de montaje (`upgradeMount`)
// y se mide su efecto en la sim completa. Cifras medidas en seed 3 (ver NOTES.md M11.2). Sin mejoras, la sim no cambia.
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { ScriptedInput, emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { DECK_INTERACTABLES } from '../../src/sim/player/interaction';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { applyShipContacts, impactHoleSizes } from '../../src/sim/ship/hull';
import { applyDirectorEvents, type ThreatDeps } from '../../src/sim/director/seaThreats';
import { stepLure, stepSkeleton } from '../../src/sim/enemies/skeleton';
import { applyNoise } from '../../src/sim/items/instruments';
import { NavBudget, type NavGrid } from '../../src/sim/enemies/islandNav';
import { makeEnemy, type EnemyCtx } from '../../src/sim/enemies/enemyCommon';
import { baseShipStats, litRadiusM, markedIslands, shipStatsFor, type ShipStats } from '../../src/sim/items/upgrades';
import { RngStreams } from '../../src/sim/core/rng';
import { createHullState, type GameState } from '../../src/sim/core/state';
import { TICK_HZ } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';
import type { PlayerId } from '../../src/shared/types';
import type { ItemDefId } from '../../src/sim/items/itemDefs';

const P0 = 0 as PlayerId;
const DT = 1 / TICK_HZ;
const SEED = 3;

/** Simulación con barco, sin tormenta y con el control del barco directo (vela, timón y ancla por el jugador 0). */
async function shipSim(): Promise<Simulation> {
  const sim = await Simulation.create(SEED);
  sim.spawnShip();
  sim.setWeather(0, 0);
  sim.setDebugDirectControl(true);
  return sim;
}

/** Instala `id` como lo haría un jugador: lo lleva en la mano, va al punto de montaje y mantiene E ~2 s. */
function addP0(sim: Simulation): void {
  sim.addPlayer({ id: P0, entityId: sim.entityIds.create(), inputSource: new ScriptedInput({}), cosmetics: [], isLocal: true });
}

function installViaMount(sim: Simulation, id: ItemDefId): void {
  const mount = DECK_INTERACTABLES.find((it) => it.id === 'upgradeMount')!;
  addP0(sim);
  sim.placePlayer(P0, { frame: 'deck', feet: { x: mount.pos.x, y: SHIP_SHAPE.deckY, z: mount.pos.z }, yaw: 0, pitch: 0 });
  const p = sim.getState().players.find((q) => q.id === P0)!;
  p.inventory.slots[0] = { defId: id, liters: 0 };
  p.inventory.selected = 0;
  const hold = new Map<PlayerId, PlayerInputFrame>([[P0, { ...emptyInputFrame(), interact: true }]]);
  for (let i = 0; i < Math.round(2 * TICK_HZ) + 10; i++) sim.step(hold);
  expect(sim.getState().installedUpgrades).toContain(id);
}

/** Velocidad media (m/s) con viento de través de 8 m/s, vela al 100 %, en los últimos 10 s de 40. */
function beamSpeed(sim: Simulation): number {
  const ws = sim.getWorldSpec();
  const heading = Math.atan2(ws.port.x - ws.start.x, ws.port.z - ws.start.z);
  sim.setWind(-heading, 8);
  const sail = new Map<PlayerId, PlayerInputFrame>([[P0, { ...emptyInputFrame(), sailDelta: 1 }]]);
  const none = new Map<PlayerId, PlayerInputFrame>([[P0, emptyInputFrame()]]);
  for (let i = 0; i < 300; i++) sim.step(sail);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < 40 * TICK_HZ; i++) {
    sim.step(none);
    if (i >= 30 * TICK_HZ) {
      sum += sim.getState().controls.speedMs;
      n++;
    }
  }
  return sum / n;
}

describe('M11.2 · vela remendada XL (en partida)', () => {
  it('instalada con E en el mástil de mejoras, la velocidad en través sube 10–17 % (medido +11,1 %)', async () => {
    const base = beamSpeed(await shipSim());
    const simXl = await shipSim();
    installViaMount(simXl, 'sailPatch');
    const xl = beamSpeed(simXl);
    const ratio = xl / base;
    expect(ratio).toBeGreaterThanOrEqual(1.1);
    expect(ratio).toBeLessThanOrEqual(1.17);
  });
});

describe('M11.2 · timón de bronce (en partida)', () => {
  it('gira la rueda un 30 % más rápido y da un radio de giro menor (medido −13 %; PLAN −20 %)', async () => {
    const measure = async (install: boolean) => {
      const sim = await shipSim();
      if (install) installViaMount(sim, 'bronzeRudder');
      const ws = sim.getWorldSpec();
      sim.setWind(-Math.atan2(ws.port.x - ws.start.x, ws.port.z - ws.start.z), 8);
      const sail = new Map<PlayerId, PlayerInputFrame>([[P0, { ...emptyInputFrame(), sailDelta: 1 }]]);
      for (let i = 0; i < 300; i++) sim.step(sail);
      const steer = new Map<PlayerId, PlayerInputFrame>([[P0, { ...emptyInputFrame(), steerDelta: 1 }]]);
      const none = new Map<PlayerId, PlayerInputFrame>([[P0, emptyInputFrame()]]);
      for (let i = 0; i < 12; i++) sim.step(steer); // 0,2 s: antes de tocar el tope de 30°
      const angle = sim.getState().controls.rudderAngleRad;
      for (let i = 0; i < 60 * TICK_HZ; i++) sim.step(none); // deja que el barco gire
      const h0 = sim.getState().controls.headingRad;
      const v0 = sim.getState().controls.speedMs;
      for (let i = 0; i < 5 * TICK_HZ; i++) sim.step(none);
      const h1 = sim.getState().controls.headingRad;
      const v1 = sim.getState().controls.speedMs;
      const yawRate = Math.abs(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0))) / 5;
      return { angle, radius: ((v0 + v1) / 2) / yawRate };
    };
    const base = await measure(false);
    const bronze = await measure(true);
    expect(bronze.angle / base.angle).toBeCloseTo(1.3, 1);
    const radiusRatio = bronze.radius / base.radius;
    expect(radiusRatio).toBeGreaterThan(0.75);
    expect(radiusRatio).toBeLessThan(0.92);
  });
});

describe('M11.2 · cabrestante engrasado (en partida)', () => {
  it('subir el ancla tarda 2 s con la mejora (4 s sin ella)', async () => {
    const raiseSeconds = async (install: boolean) => {
      const sim = await shipSim();
      if (install) installViaMount(sim, 'greasedCapstan');
      const toggle = new Map<PlayerId, PlayerInputFrame>([[P0, { ...emptyInputFrame(), anchorToggle: true }]]);
      const none = new Map<PlayerId, PlayerInputFrame>([[P0, emptyInputFrame()]]);
      sim.step(toggle); // soltar
      for (let i = 0; i < 4 * TICK_HZ && sim.getState().controls.anchor.phase !== 'down'; i++) sim.step(none);
      sim.step(toggle); // subir
      let ticks = 0;
      while (sim.getState().controls.anchor.phase !== 'up' && ticks < 10 * TICK_HZ) {
        sim.step(none);
        ticks++;
      }
      return ticks * DT;
    };
    expect(await raiseSeconds(false)).toBeCloseTo(4, 0);
    expect(await raiseSeconds(true)).toBeCloseTo(2, 0);
  });
});

describe('M11.2 · bomba de achique (en partida)', () => {
  it('con la mejora y E junto a la bomba en la bodega saca 12 L/s; sin mejora no saca nada', async () => {
    const pumpOneSecond = async (install: boolean) => {
      const sim = await shipSim();
      if (install) installViaMount(sim, 'bilgePump');
      else addP0(sim);
      const pump = DECK_INTERACTABLES.find((it) => it.id === 'bilgePump')!;
      sim.placePlayer(P0, { frame: 'deck', feet: { x: pump.pos.x, y: SHIP_SHAPE.hold.floorY, z: pump.pos.z }, yaw: 0, pitch: 0 });
      sim.getState().hull.floodL = 600;
      const hold = new Map<PlayerId, PlayerInputFrame>([[P0, { ...emptyInputFrame(), interact: true }]]);
      for (let i = 0; i < TICK_HZ; i++) sim.step(hold);
      return 600 - sim.getState().hull.floodL;
    };
    expect(await pumpOneSecond(false)).toBe(0);
    expect(await pumpOneSecond(true)).toBeCloseTo(12, 1);
  });
});

describe('M11.2 · casco reforzado (en partida, mismos contactos)', () => {
  it('sube el umbral +0,8 m/s y el daño estructural baja a ×0,75', async () => {
    const sim = await shipSim();
    const ship = sim.getState().ship!;
    const contact = (vn: number) => ({
      objectHandle: 1,
      colliderKind: 'rock' as const,
      point: { x: ship.pos.x, y: ship.pos.y, z: ship.pos.z + 3 },
      normal: { x: 0, y: 0, z: 1 },
      forceN: 0,
      relVelNormal: -vn,
    });
    const medium = TUNING.hull.mediumMinMs + 0.4;
    expect(impactHoleSizes(medium)).toEqual(['medium']);
    const reinforced: ShipStats = shipStatsFor(['hullReinforced']);
    // Con +0,8 m/s el mismo choque ya no abre un agujero mediano: queda en pequeño.
    expect(impactHoleSizes(medium, reinforced.thresholdAddMs)).toEqual(['small']);

    const h0 = createHullState();
    // Un choque mediano que sigue siendo mediano con el umbral subido: mismo agujero, daño ×0,75.
    const vn = TUNING.hull.mediumMinMs + 0.9;
    expect(impactHoleSizes(vn, 0)).toEqual(['medium']);
    expect(impactHoleSizes(vn, reinforced.thresholdAddMs)).toEqual(['medium']);
    applyShipContacts(h0, [contact(vn)], ship, 0, baseShipStats());
    const h1 = createHullState();
    applyShipContacts(h1, [contact(vn)], ship, 0, reinforced);
    const lossBase = 100 - h0.structure;
    const lossReinforced = 100 - h1.structure;
    expect(lossBase).toBeGreaterThan(0);
    expect(lossReinforced / lossBase).toBeCloseTo(0.75, 6);
  });
});

describe('M11.2 · farol de proa, catalejo y tiburones (en partida)', () => {
  it('el catalejo marca islas hasta 1200 m (sin él, solo hasta 400 m)', async () => {
    const sim = await shipSim();
    const ws = sim.getWorldSpec();
    const ship = sim.getState().ship!;
    const far = ws.islands
      .map((isl, i) => ({ i, d: Math.hypot(isl.x - ship.pos.x, isl.z - ship.pos.z) }))
      .filter((q) => q.d > TUNING.upgradeBase.markRangeM + 20 && q.d < 1150);
    expect(far.length, 'hay islas entre 420 y 1150 m del barco en la semilla').toBeGreaterThan(0);
    expect(sim.markedIslandIndices()).not.toEqual(expect.arrayContaining(far.map((q) => q.i)));
    installViaMount(sim, 'spyglass');
    expect(sim.markedIslandIndices()).toEqual(expect.arrayContaining(far.map((q) => q.i)));
  });

  it('el farol de proa ilumina 40 m solo con tormenta', async () => {
    const sim = await shipSim();
    expect(sim.lanternRadiusM()).toBe(0);
    installViaMount(sim, 'bowLantern');
    expect(sim.lanternRadiusM()).toBe(0); // sin tormenta
    let stormS: number | null = null;
    for (let t = 0; t < 3600 && stormS === null; t++) if (sim.stormAt(t)) stormS = t;
    expect(stormS, 'hay tormenta en la primera hora').not.toBeNull();
    sim.setTime(stormS! + 1);
    expect(sim.lanternRadiusM()).toBe(40);
  });

  it('el farol hace que los tiburones ataquen un 30 % menos (se queda el 70 % de los ataques)', () => {
    const attacksKept = (factor: number): number => {
      const streams = new RngStreams(SEED);
      let newIds = 0;
      const mods: ShipStats = factor === 1 ? baseShipStats() : { ...baseShipStats(), sharkAttackFactor: factor };
      const deps: ThreatDeps = {
        sharkRng: streams.stream('shark'),
        krakenRng: streams.stream('kraken'),
        newId: () => {
          newIds++;
          return newIds;
        },
        islands: [],
        waterY: () => 0,
        emitCombat: () => {},
        emitHull: () => {},
        bite: () => {},
        mods: () => mods,
      };
      const state = { ship: { pos: { x: 0, z: 0 } }, sharks: [] } as unknown as GameState;
      const N = 1000;
      let kept = 0;
      for (let i = 0; i < N; i++) {
        state.sharks = [];
        const before = newIds;
        applyDirectorEvents(state, [{ type: 'SharkAttack', timeS: i }], deps);
        if (newIds > before) kept++;
      }
      return kept / N;
    };
    expect(attacksKept(1)).toBe(1);
    const k = attacksKept(0.7);
    expect(k).toBeGreaterThan(0.65);
    expect(k).toBeLessThan(0.75);
  });
});

describe('M11.2 · caja de tablas mágica (en partida)', () => {
  it('repone 1 tabla cada 90 s hasta 6; sin la mejora no hay límite', async () => {
    const sim = await shipSim();
    expect(sim.getState().plankBoxStock).toBeNull();
    installViaMount(sim, 'magicPlankBox');
    const none = new Map<PlayerId, PlayerInputFrame>([[P0, emptyInputFrame()]]);
    for (let i = 0; i < 95 * TICK_HZ; i++) sim.step(none);
    expect(sim.getState().plankBoxStock).toBe(1);
    // Con la reserva en 5, una tabla más tras 90 s y luego no pasa de 6.
    sim.getState().plankBoxStock = 5;
    for (let i = 0; i < 95 * TICK_HZ; i++) sim.step(none);
    expect(sim.getState().plankBoxStock).toBe(6);
    for (let i = 0; i < 95 * TICK_HZ; i++) sim.step(none);
    expect(sim.getState().plankBoxStock).toBe(6);
  });

  it('E en la caja saca tablas de la reserva', async () => {
    const sim = await shipSim();
    installViaMount(sim, 'magicPlankBox');
    const box = DECK_INTERACTABLES.find((it) => it.id === 'plankChest')!;
    // Mirando a la caja (pitch −0,6 apunta al cofre desde 1,2 m delante).
    sim.placePlayer(P0, { frame: 'deck', feet: { x: box.pos.x, y: SHIP_SHAPE.hold.floorY, z: box.pos.z - 1.2 }, yaw: 0, pitch: -0.6 });
    sim.getState().plankBoxStock = 6;
    const p = sim.getState().players.find((q) => q.id === P0)!;
    p.inventory.planks = 2;
    const use = new Map<PlayerId, PlayerInputFrame>([[P0, { ...emptyInputFrame(), interact: true }]]);
    sim.step(use);
    // 2 tablas en el inventario + 6 de la reserva llena (cabe: máx. 20).
    expect(p.inventory.planks).toBe(8);
    expect(sim.getState().plankBoxStock).toBe(0);
  });
});

function flatGrid(n: number): NavGrid {
  return { cell: 2, x0: -((n - 1) * 2) / 2, z0: -((n - 1) * 2) / 2, nx: n, nz: n, walk: new Uint8Array(n * n).fill(1) };
}

describe('M11.2 · gaita: esqueletos atraídos hacia la fuente', () => {
  it('un esqueleto dormido a 50 m de la gaita pasa a aggro y camina hacia la fuente hasta el señuelo', () => {
    const flat = () => 0;
    const e = makeEnemy(1, 'skeleton', 0, { x: 0, z: 0 }, TUNING.enemies.skeleton.hp, flat);
    const src = { x: 50, z: 0, radiusM: 60 };
    applyNoise('bagpipe', src, { enemies: [e], sharks: [] }, new RngStreams(SEED).stream('noise'));
    expect(e.phase).toBe('aggro');
    expect(e.lure).not.toBeNull();
    const ctx: EnemyCtx = { dt: DT, grid: flatGrid(200), budget: new NavBudget(), player: null, heightAt: flat, canTeleport: false };
    const d0 = Math.hypot(e.pos.x - src.x, e.pos.z - src.z);
    for (let i = 0; i < 10 * TICK_HZ; i++) {
      if (!stepLure(e, ctx)) stepSkeleton(e, ctx);
    }
    const d1 = Math.hypot(e.pos.x - src.x, e.pos.z - src.z);
    // Camina a 3,4 m/s durante 10 s: unos 34 m hacia la fuente.
    expect(d0 - d1).toBeGreaterThan(25);
  });
});

describe('M11.2 · mejoras sin instalar', () => {
  it('shipStats con la lista vacía es la base de TUNING', async () => {
    const sim = await shipSim();
    expect(sim.shipStats()).toEqual(baseShipStats());
    expect(litRadiusM(baseShipStats(), true)).toBe(0);
    expect(markedIslands([{ x: 500, z: 0 }], { x: 0, y: 0, z: 0 }, baseShipStats())).toEqual([]);
  });
});
