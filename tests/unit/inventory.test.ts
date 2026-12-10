// Objetos de mano, inventario y caja de tablas (PLAN.md §2.5 y M6.3). Usa Simulation con un jugador a pie.
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import type { PlayerState } from '../../src/sim/core/state';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';

const P = TUNING.player;
const I = TUNING.inventory;
const DEG_LIMIT = TUNING.camera.pitchLimitDeg;
/** Punto de aparición en cubierta (local al barco). */
const SPAWN = { x: P.spawnLocal.x, y: SHIP_SHAPE.deckY, z: P.spawnLocal.z };
/** Objeto a 0,6 m de los pies del jugador, en cubierta. */
const ITEM_DECK = { x: SPAWN.x, z: SPAWN.z + 0.6 };
/** Caja de tablas: su centro en la bodega. El jugador se planta a 1,5 m de su plano frontal. */
const CHEST = SHIP_SHAPE.plankBox.center;
const HOLD_FEET = { x: CHEST.x, y: SHIP_SHAPE.hold.floorY, z: CHEST.z - 1.0 };

/** Sim con barco en calma y un jugador (id 0) en cubierta. */
async function setup(): Promise<Simulation> {
  const sim = await Simulation.create(3);
  sim.setWeather(0, 0);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWind(0, 0);
  const slot: PlayerSlot = {
    id: 0,
    entityId: 100,
    inputSource: { sample: () => emptyInputFrame() },
    cosmetics: [],
    isLocal: true,
  };
  sim.addPlayer(slot);
  return sim;
}

/** Un tick con la entrada dada para el jugador 0. */
function step(sim: Simulation, f: Partial<PlayerInputFrame> = {}): void {
  sim.step(new Map([[0, { ...emptyInputFrame(), ...f }]]));
}

/** Estado del jugador 0. */
function me(sim: Simulation): PlayerState {
  const p = sim.getState().players.find((q) => q.id === 0);
  if (!p) throw new Error('no hay jugador 0');
  return p;
}

/** Pone al jugador en `feet` mirando al punto `target` (coordenadas locales), con el centro de la mirada. */
function lookAt(sim: Simulation, feet: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }): void {
  const eyeY = feet.y + P.eyeHeightM;
  const dx = target.x - feet.x;
  const dz = target.z - feet.z;
  const dy = target.y - eyeY;
  const yaw = Math.atan2(dx, dz);
  const pitch = Math.max(-DEG_LIMIT, Math.min(DEG_LIMIT, Math.atan2(dy, Math.hypot(dx, dz))));
  sim.placePlayer(0, { frame: 'deck', feet, yaw, pitch });
}

/** Pone al jugador junto a un objeto de cubierta, mirándolo. El objeto centra su esfera a 0,3 m de la cubierta. */
function aimAtDeckItem(sim: Simulation): void {
  lookAt(sim, SPAWN, { x: ITEM_DECK.x, y: SHIP_SHAPE.deckY + I.itemRadiusM, z: ITEM_DECK.z });
}

describe('M6.3 objetos de mano y caja de tablas', () => {
  it('contador de tablas: 6 al inicio y nunca más de 20 con la caja de la bodega', async () => {
    const sim = await setup();
    sim.placePlayer(0, { frame: 'deck', feet: HOLD_FEET, yaw: 0, pitch: 0 });
    // Mira a la caja: su centro está a 0,3 m del suelo de la bodega y a 1,5 m de los pies.
    lookAt(sim, HOLD_FEET, { x: CHEST.x, y: CHEST.y, z: CHEST.z });
    const seen: number[] = [me(sim).inventory.planks];
    for (let i = 0; i < 5; i++) {
      step(sim, { interact: true });
      seen.push(me(sim).inventory.planks);
      step(sim);
    }
    expect(seen[0]).toBe(I.startPlanks);
    expect(seen[0]).toBe(6);
    expect(Math.max(...seen)).toBeLessThanOrEqual(I.plankMax);
    expect(seen.at(-1)).toBe(I.plankMax);
    // Cada uso da tablas hasta el tope: 6 → 12 → 18 → 20.
    expect(seen).toEqual([6, 12, 18, 20, 20, 20]);
  });

  it('coger cubo (E), cambiar a ranura 2 y volver: el cubo vuelve a la mano', async () => {
    const sim = await setup();
    const id = sim.placeItem('bucket', ITEM_DECK.x, ITEM_DECK.z, 'deck');
    aimAtDeckItem(sim);
    step(sim, { interact: true });
    expect(me(sim).inventory.slots[0]?.defId).toBe('bucket');
    expect(sim.getState().items.some((w) => w.id === id)).toBe(false);
    step(sim);
    step(sim, { slot: 1 });
    expect(me(sim).inventory.selected).toBe(1);
    expect(me(sim).inventory.slots[1]).toBeNull();
    step(sim, { slot: 0 });
    expect(me(sim).inventory.selected).toBe(0);
    expect(me(sim).inventory.slots[0]?.defId).toBe('bucket');
  });

  it('G suelta el objeto de la mano a los pies y la ranura queda vacía', async () => {
    const sim = await setup();
    sim.placeItem('oar', ITEM_DECK.x, ITEM_DECK.z, 'deck');
    aimAtDeckItem(sim);
    step(sim, { interact: true });
    step(sim);
    expect(me(sim).inventory.slots[0]?.defId).toBe('oar');
    step(sim, { drop: true });
    const dropped = sim.getState().items.at(-1);
    expect(dropped?.item.defId).toBe('oar');
    expect(dropped?.resting).toBe(true);
    expect(dropped?.pos.x).toBeCloseTo(SPAWN.x, 6);
    expect(dropped?.pos.z).toBeCloseTo(SPAWN.z, 6);
    expect(me(sim).inventory.slots[0]).toBeNull();
  });

  it('Q lanza el objeto de la mano: vuela hacia la mirada y cae al suelo de cubierta', async () => {
    const sim = await setup();
    sim.placeItem('oar', ITEM_DECK.x, ITEM_DECK.z, 'deck');
    aimAtDeckItem(sim);
    step(sim, { interact: true });
    step(sim);
    // Mirada a proa y horizontal (pitch 0): el remo vuela hacia +z desde la altura de los ojos.
    sim.placePlayer(0, { frame: 'deck', feet: SPAWN, yaw: 0, pitch: 0 });
    step(sim, { throw: true });
    const thrown = sim.getState().items.at(-1)!;
    expect(thrown.item.defId).toBe('oar');
    expect(thrown.resting).toBe(false);
    for (let i = 0; i < 120 && !thrown.resting; i++) step(sim);
    expect(thrown.resting).toBe(true);
    expect(thrown.pos.y).toBeCloseTo(SHIP_SHAPE.deckY, 6);
    expect(thrown.pos.z - SPAWN.z).toBeGreaterThan(2);
    expect(me(sim).inventory.slots[0]).toBeNull();
  });

  it('una pila de tablas y la brea suman a sus contadores sin ocupar ranura', async () => {
    const sim = await setup();
    sim.placeItem('plankStack', ITEM_DECK.x, ITEM_DECK.z, 'deck');
    aimAtDeckItem(sim);
    step(sim, { interact: true });
    expect(me(sim).inventory.planks).toBe(I.startPlanks + I.plankStackPlanks);
    expect(me(sim).inventory.slots.every((s) => s === null)).toBe(true);
    expect(sim.getState().items).toHaveLength(0);
    step(sim);
    sim.placeItem('tar', ITEM_DECK.x, ITEM_DECK.z, 'deck');
    aimAtDeckItem(sim);
    step(sim, { interact: true });
    expect(me(sim).inventory.tar).toBe(1);
    expect(me(sim).inventory.slots.every((s) => s === null)).toBe(true);
  });

  it('el mismo guion da el mismo hash', async () => {
    const run = async (): Promise<number> => {
      const sim = await setup();
      sim.placeItem('bucket', ITEM_DECK.x, ITEM_DECK.z, 'deck');
      aimAtDeckItem(sim);
      step(sim, { interact: true });
      step(sim, { slot: 1 });
      step(sim, { slot: 0 });
      step(sim, { drop: true });
      for (let i = 0; i < 30; i++) step(sim);
      return sim.hash();
    };
    expect(await run()).toBe(await run());
  });
});
