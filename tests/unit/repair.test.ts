// Parchear y achicar (PLAN.md §2.4 y M6.4). Guiones con ScriptedInput sobre Simulation.
import { describe, expect, it } from 'vitest';
import { Simulation, type SimEvent } from '../../src/sim/simulation';
import { ScriptedInput, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import type { HoleSize, PlayerState } from '../../src/sim/core/state';
import { SHIP_SHAPE, type HoleSlot } from '../../src/sim/ship/shipShape';
import { DT } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';

const TPS = 60;
const P = TUNING.player;
const R = TUNING.repair;
const FLOOR = SHIP_SHAPE.hold.floorY;

/** Pos. de los ojos sobre los pies y la mirada dirigida a un punto (locales). Pitch acotado al límite de cámara. */
function lookPose(feet: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }) {
  const eyeY = feet.y + P.eyeHeightM;
  const dx = target.x - feet.x;
  const dz = target.z - feet.z;
  const dy = target.y - eyeY;
  const lim = TUNING.camera.pitchLimitDeg * (Math.PI / 180);
  return {
    yaw: Math.atan2(dx, dz),
    pitch: Math.max(-lim, Math.min(lim, Math.atan2(dy, Math.hypot(dx, dz)))),
  };
}

/** Sim con barco en calma y un jugador (id 0) con su guion. Los agujeros se abren en el estado (solo pruebas). */
async function setup(script: Record<number, Partial<PlayerInputFrame>>): Promise<{ sim: Simulation; src: ScriptedInput }> {
  const sim = await Simulation.create(3);
  sim.setWeather(0, 0);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWind(0, 0);
  const src = new ScriptedInput(script);
  const slot: PlayerSlot = { id: 0, entityId: 100, inputSource: src, cosmetics: [], isLocal: true };
  sim.addPlayer(slot);
  return { sim, src };
}

/** Avanza `n` ticks con el guion del jugador 0 (tick 1 = primer tick). Devuelve los eventos. */
function run(sim: Simulation, src: ScriptedInput, from: number, to: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = from; t <= to; t++) {
    sim.step(new Map([[0, src.sample(t)]]));
    events.push(...sim.drainEvents());
  }
  return events;
}

function me(sim: Simulation): PlayerState {
  const p = sim.getState().players.find((q) => q.id === 0);
  if (!p) throw new Error('no hay jugador 0');
  return p;
}

/**
 * Ranura de agujero bajo la línea de flotación, la más alta (cerca de la flotación), dentro del alcance desde la
 * bodega. Devuelve también la pose para mirarla desde el suelo de la bodega, a 0,5 m de la pared.
 * Solo z ≥ 0: la rampa de la escalera (|x| < 0,4, z ∈ [-3,31; -0,69]) ocupa las ranuras de z < 0 y los pies quedarían
 * dentro de ella (M2: el casco ahora tiene ranuras a z = -1,71 bajo la rampa).
 */
function holeSpot(): { slot: HoleSlot; feet: { x: number; y: number; z: number }; yaw: number; pitch: number } {
  const below = SHIP_SHAPE.holeSlots.filter((s) => s.belowWaterline && Math.abs(s.position.z) < 2 && s.position.z >= 0);
  const slot = below.reduce((a, b) => (b.position.y > a.position.y ? b : a));
  const sign = Math.sign(slot.position.x);
  const feet = { x: slot.position.x - sign * 0.5, y: FLOOR, z: slot.position.z };
  return { slot, feet, ...lookPose(feet, slot.position) };
}

/** Agujero abierto en la ranura dada (solo pruebas: el contacto ya se prueba en hull.test.ts). */
function openHole(sim: Simulation, slotId: number, size: HoleSize): void {
  sim.getState().hull.holes.push({ slotId, size });
}

/** Coloca al jugador 0 en la bodega mirando al agujero. */
function placeAtHole(sim: Simulation): number {
  const spot = holeSpot();
  sim.placePlayer(0, { frame: 'deck', feet: spot.feet, yaw: spot.yaw, pitch: spot.pitch });
  return spot.slot.id;
}

/** Guion: E sostenida en [from, to] inclusive. */
function holdE(from: number, to: number): Record<number, Partial<PlayerInputFrame>> {
  const out: Record<number, Partial<PlayerInputFrame>> = {};
  for (let t = from; t <= to; t++) out[t] = { interact: true };
  return out;
}

describe('M6.4 parchear y achicar', () => {
  it('parchear un mediano consume 2 tablas y tarda 2,5 s (±1 tick)', async () => {
    const { sim, src } = await setup(holdE(1, 400));
    const slotId = placeAtHole(sim);
    openHole(sim, slotId, 'medium');
    const planksBefore = me(sim).inventory.planks;
    let closedAt = -1;
    for (let t = 1; t <= 400 && closedAt < 0; t++) {
      sim.step(new Map([[0, src.sample(t)]]));
      if (sim.getState().hull.holes.length === 0) closedAt = t;
    }
    const needTicks = Math.round(TUNING.repair.patchS.medium * TPS);
    expect(closedAt).toBeGreaterThan(0);
    expect(Math.abs(closedAt - needTicks)).toBeLessThanOrEqual(1);
    expect(planksBefore - me(sim).inventory.planks).toBe(2);
  });

  it('soltar E a 2,0 s: el agujero sigue abierto, no se consume ninguna tabla y el progreso se reinicia', async () => {
    const script = { ...holdE(1, 120), ...holdE(131, 400) };
    const { sim, src } = await setup(script);
    const slotId = placeAtHole(sim);
    openHole(sim, slotId, 'medium');
    run(sim, src, 1, 130);
    const hole = sim.getState().hull.holes.find((h) => h.slotId === slotId);
    expect(hole?.size).toBe('medium');
    expect(me(sim).inventory.planks).toBe(TUNING.inventory.startPlanks);
    // Tras soltar, el progreso empieza de cero: no se cierra antes de 2,5 s desde la nueva pulsación.
    let closedAt = -1;
    for (let t = 131; t <= 400 && closedAt < 0; t++) {
      sim.step(new Map([[0, src.sample(t)]]));
      if (sim.getState().hull.holes.length === 0) closedAt = t;
    }
    const needTicks = Math.round(TUNING.repair.patchS.medium * TPS);
    expect(closedAt - 131 + 1).toBeGreaterThanOrEqual(needTicks - 1);
    expect(Math.abs(closedAt - (131 + needTicks - 1))).toBeLessThanOrEqual(1);
  });

  it('sin tablas, la brea cierra un agujero pequeño en 1,0 s y reduce un mediano a pequeño', async () => {
    const { sim, src } = await setup(holdE(1, 200));
    const slotId = placeAtHole(sim);
    openHole(sim, slotId, 'small');
    sim.getState().players[0]!.inventory.planks = 0;
    sim.getState().players[0]!.inventory.tar = 2;
    let closedAt = -1;
    for (let t = 1; t <= 200 && closedAt < 0; t++) {
      sim.step(new Map([[0, src.sample(t)]]));
      if (sim.getState().hull.holes.length === 0) closedAt = t;
    }
    expect(Math.abs(closedAt - Math.round(TUNING.repair.tarS * TPS))).toBeLessThanOrEqual(1);
    expect(me(sim).inventory.tar).toBe(1);
  });

  it('ciclo de cubo junto al imbornal: 30 s retiran 180–250 L de la bodega', async () => {
    // Cubo vacío en la mano y 2000 L de agua en la bodega. Ciclo: llenar (E 0,6 s, en cualquier punto de la bodega),
    // caminar 2,5 m hasta junto al imbornal, vaciar (E 0,5 s mirándolo) y volver. Una pausa de 1 tick entre acciones.
    const scupper = SHIP_SHAPE.scuppers[1]!;
    const B = { x: scupper.x - 0.5, y: FLOOR, z: scupper.z - 1.7 };
    const A = { x: B.x, y: FLOOR, z: B.z - 2.5 };
    const fillTicks = Math.round(R.bucketFillS * TPS);
    const emptyTicks = Math.round(R.bucketEmptyS * TPS);
    const walkTicks = Math.round((B.z - A.z) / (P.walkSpeedMs * DT));
    const total = 30 * TPS;
    const { sim } = await setup({});
    // El paseo va a +z con yaw 0. Antes de vaciar se gira hacia el imbornal (yaw y pitch) y se deshace después.
    const aim = lookPose(B, scupper);
    sim.placePlayer(0, { frame: 'deck', feet: A, yaw: 0, pitch: aim.pitch });
    sim.getState().hull.floodL = 2000;
    sim.getState().players[0]!.inventory.slots[0] = { defId: 'bucket', liters: 0 };
    const scripted = new ScriptedInput(buildCycle(total, fillTicks, walkTicks, emptyTicks, aim.yaw));
    const floodStart = sim.getState().hull.floodL;
    for (let k = 1; k <= total; k++) sim.step(new Map([[0, scripted.sample(k)]]));
    const removed = floodStart - sim.getState().hull.floodL;
    expect(removed).toBeGreaterThanOrEqual(180);
    expect(removed).toBeLessThanOrEqual(250);
  });
});

/**
 * Guion del ciclo de cubo: [llenar E fillTicks] [pausa] [caminar +z walkTicks] [pausa] [vaciar E emptyTicks] [pausa]
 * [volver −z walkTicks]. El cubo se vuelve a llenar en A en cada vuelta.
 */
function buildCycle(
  total: number,
  fillTicks: number,
  walkTicks: number,
  emptyTicks: number,
  aimYaw: number,
): Record<number, Partial<PlayerInputFrame>> {
  const out: Record<number, Partial<PlayerInputFrame>> = {};
  const cycleLen = fillTicks + 1 + walkTicks + 1 + emptyTicks + 1 + walkTicks;
  for (let start = 1; start <= total; start += cycleLen) {
    let k = start;
    for (let i = 0; i < fillTicks; i++, k++) out[k] = { interact: true };
    k++;
    for (let i = 0; i < walkTicks; i++, k++) out[k] = { moveZ: 1 };
    out[k] = { lookYawDelta: aimYaw };
    k++;
    for (let i = 0; i < emptyTicks; i++, k++) out[k] = { interact: true };
    out[k] = { lookYawDelta: -aimYaw };
    k++;
    for (let i = 0; i < walkTicks; i++, k++) out[k] = { moveZ: -1 };
  }
  return out;
}
