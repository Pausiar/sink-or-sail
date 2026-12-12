// Cosméticos en el espejo (PLAN.md M11.3): equipar, cambiar, quitar, por jugador y solo en el espejo.
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { ScriptedInput, emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { DECK_INTERACTABLES } from '../../src/sim/player/interaction';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { cosmeticSlotOf, slotFromIndex } from '../../src/sim/items/cosmetics';
import type { PlayerId } from '../../src/shared/types';

const P0 = 0 as PlayerId;
const P1 = 1 as PlayerId;

async function mirrorSim(): Promise<Simulation> {
  const sim = await Simulation.create(5);
  sim.spawnShip();
  for (const id of [P0, P1]) sim.addPlayer({ id, entityId: sim.entityIds.create(), inputSource: new ScriptedInput({}), cosmetics: [], isLocal: id === P0 });
  return sim;
}

/** Coloca al jugador en el espejo (bodega, junto al punto del espejo) con `item` en la mano. */
function atMirror(sim: Simulation, id: PlayerId, item: string | null): void {
  const m = DECK_INTERACTABLES.find((it) => it.id === 'mirror')!;
  sim.placePlayer(id, { frame: 'deck', feet: { x: m.pos.x, y: SHIP_SHAPE.hold.floorY, z: m.pos.z }, yaw: 0, pitch: 0 });
  const p = sim.getState().players.find((q) => q.id === id)!;
  p.inventory.slots[0] = item ? { defId: item as never, liters: 0 } : null;
  p.inventory.selected = 0;
}

function pressSlot(sim: Simulation, id: PlayerId, index: number): void {
  const f: PlayerInputFrame = { ...emptyInputFrame(), cosmeticSlot: index };
  sim.step(new Map([[id, f]]));
}

describe('M11.3 · ranuras cosméticas', () => {
  it('cada cosmético tiene una ranura y el índice 0..2 se traduce a cabeza, cara o manos', () => {
    expect(cosmeticSlotOf('chickenHat')).toBe('head');
    expect(cosmeticSlotOf('eyePatch')).toBe('face');
    expect(cosmeticSlotOf('rubberHook')).toBe('hands');
    expect(cosmeticSlotOf('bagpipe')).toBeNull();
    expect([0, 1, 2, 3, -1].map(slotFromIndex)).toEqual(['head', 'face', 'hands', null, null]);
  });
});

describe('M11.3 · equipar en el espejo (en partida)', () => {
  it('con el sombrero en la mano, la ranura de cabeza lo equipa y la mano queda libre', async () => {
    const sim = await mirrorSim();
    atMirror(sim, P0, 'tricorn');
    pressSlot(sim, P0, 0);
    const p = sim.getState().players.find((q) => q.id === P0)!;
    expect(p.equipped.head).toBe('tricorn');
    expect(p.inventory.slots[0]).toBeNull();
  });

  it('un sombrero nuevo sustituye al puesto y el anterior vuelve a la mano', async () => {
    const sim = await mirrorSim();
    atMirror(sim, P0, 'tricorn');
    pressSlot(sim, P0, 0);
    const p = sim.getState().players.find((q) => q.id === P0)!;
    p.inventory.slots[0] = { defId: 'chickenHat', liters: 0 };
    pressSlot(sim, P0, 0);
    expect(p.equipped.head).toBe('chickenHat');
    expect(p.inventory.slots[0]?.defId).toBe('tricorn');
  });

  it('un cosmético de otra ranura no se equipa en la ranura pedida', async () => {
    const sim = await mirrorSim();
    atMirror(sim, P0, 'kitchenGloves');
    pressSlot(sim, P0, 0);
    const p = sim.getState().players.find((q) => q.id === P0)!;
    expect(p.equipped.head).toBeNull();
    expect(p.inventory.slots[0]?.defId).toBe('kitchenGloves');
  });

  it('con la mano vacía, la ranura pedida se quita y el objeto vuelve a la mano', async () => {
    const sim = await mirrorSim();
    atMirror(sim, P0, 'eyePatch');
    pressSlot(sim, P0, 1);
    atMirror(sim, P0, null);
    pressSlot(sim, P0, 1);
    const p = sim.getState().players.find((q) => q.id === P0)!;
    expect(p.equipped.face).toBeNull();
    expect(p.inventory.slots[0]?.defId).toBe('eyePatch');
  });

  it('fuera del espejo no pasa nada', async () => {
    const sim = await mirrorSim();
    atMirror(sim, P0, 'tricorn');
    sim.placePlayer(P0, { frame: 'deck', feet: { x: 0, y: SHIP_SHAPE.deckY, z: 3 }, yaw: 0, pitch: 0 });
    pressSlot(sim, P0, 0);
    expect(sim.getState().players.find((q) => q.id === P0)!.equipped.head).toBeNull();
  });

  it('cada jugador tiene su equipo: el de uno no cambia el del otro', async () => {
    const sim = await mirrorSim();
    atMirror(sim, P0, 'tricorn');
    atMirror(sim, P1, 'woolHat');
    sim.step(
      new Map([
        [P0, { ...emptyInputFrame(), cosmeticSlot: 0 }],
        [P1, emptyInputFrame()],
      ]),
    );
    const [a, b] = [sim.getState().players.find((q) => q.id === P0)!, sim.getState().players.find((q) => q.id === P1)!];
    expect(a.equipped.head).toBe('tricorn');
    expect(b.equipped.head).toBeNull();
  });

  it('emite CosmeticChanged con el jugador y la ranura', async () => {
    const sim = await mirrorSim();
    atMirror(sim, P0, 'redScarf');
    sim.drainEvents();
    pressSlot(sim, P0, 1);
    const ev = sim.drainEvents().find((e) => e.type === 'CosmeticChanged');
    expect(ev).toMatchObject({ type: 'CosmeticChanged', playerId: P0, slot: 'face', itemId: 'redScarf' });
  });
});
