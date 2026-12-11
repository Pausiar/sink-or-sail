// Cofres y consumibles (PLAN.md M7.3) con la sim completa (Rapier). Mar y barco en calma, sin viento.
import { beforeEach, describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import type { ChestState, PlayerState } from '../../src/sim/core/state';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { buildIslandField, sampleIslandHeight } from '../../src/sim/world/islands';
import { CHEST_HEIGHT_M, itemDef } from '../../src/sim/items/itemDefs';
import { DT } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';

const P = TUNING.player;
const L = TUNING.loot;
const SEED = 3;

/** Ticks que dura `s` segundos. */
const ticks = (s: number): number => Math.round(s / DT);

/** Sim con el barco en calma y un jugador (id 0) en cubierta. */
async function setup(): Promise<Simulation> {
  const sim = await Simulation.create(SEED);
  sim.setWeather(0, 0);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWind(0, 0);
  sim.addPlayer({ id: 0, entityId: 100, inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true } satisfies PlayerSlot);
  return sim;
}

/** Un tick con la entrada dada. */
function step(sim: Simulation, input: Partial<PlayerInputFrame> = {}): void {
  sim.step(new Map([[0, { ...emptyInputFrame(), ...input }]]));
}

/** Pasos sin entrada. */
function idle(sim: Simulation, n: number): void {
  for (let i = 0; i < n; i++) step(sim);
}

function player(sim: Simulation): PlayerState {
  return sim.getState().players[0]!;
}

/** Coloca al jugador a pie en la isla, a `distM` del cofre, mirándolo. Asienta el personaje antes de devolver. */
function standNearChest(sim: Simulation, chest: ChestState, distM = 1.2): void {
  const spec = sim.getWorldSpec();
  const isl = spec.islands[chest.islandId]!;
  const field = buildIslandField(isl);
  // Pies en la dirección de la salida de la isla, a distM del cofre, sobre el relieve exacto.
  const a = Math.atan2(isl.landing.x - chest.pos.x, isl.landing.z - chest.pos.z);
  const fx = chest.pos.x + distM * Math.sin(a);
  const fz = chest.pos.z + distM * Math.cos(a);
  const fy = sampleIslandHeight(field, fx, fz) + 0.02;
  const eyeY = fy + P.eyeHeightM;
  const dx = chest.pos.x - fx;
  const dz = chest.pos.z - fz;
  const dy = chest.pos.y + CHEST_HEIGHT_M / 2 - eyeY;
  sim.placePlayer(0, {
    frame: 'world',
    feet: { x: fx, y: fy, z: fz },
    yaw: Math.atan2(dx, dz),
    pitch: Math.atan2(dy, Math.hypot(dx, dz)),
  });
  idle(sim, ticks(0.5));
}

/** Cofre de la semilla con el número de tiradas dado (para no depender del orden exacto). */
function chestOf(sim: Simulation, tier: 'chestSmall' | 'chestLarge'): ChestState {
  const c = sim.getState().chests.find((q) => q.tier === tier);
  if (!c) throw new Error(`no hay cofre ${tier} en la semilla ${SEED}`);
  return c;
}

describe('abrir cofres (M7.3)', () => {
  let sim: Simulation;
  beforeEach(async () => {
    sim = await setup();
  });

  it('soltar E antes de 1,0 s no abre el cofre, y el progreso se reinicia', () => {
    const c = chestOf(sim, 'chestSmall');
    standNearChest(sim, c);
    // 0,9 s con E, suelta un tick, otros 0,9 s con E: ninguno llega a 1,0 s.
    for (let i = 0; i < ticks(0.9); i++) step(sim, { interact: true });
    step(sim);
    expect(c.opened).toBe(false);
    for (let i = 0; i < ticks(0.9); i++) step(sim, { interact: true });
    expect(c.opened).toBe(false);
    expect(player(sim).useWork).not.toBeNull();
  });

  it('mantener E 1,0 s abre el cofre y tira su tirada', () => {
    const c = chestOf(sim, 'chestLarge');
    standNearChest(sim, c);
    const before = sim.getState().worldObjects.length;
    for (let i = 0; i < ticks(L.chestOpenS) - 1; i++) step(sim, { interact: true });
    expect(c.opened).toBe(false);
    step(sim, { interact: true });
    expect(c.opened).toBe(true);
    expect(player(sim).useWork).toBeNull();
    const out = sim.getState().worldObjects.slice(before);
    expect(out.map((o) => o.item.defId)).toEqual(c.contents.map((r) => r.defId));
    expect(out.map((o) => o.item.count ?? 1)).toEqual(c.contents.map((r) => r.count));
  });

  it('un cofre abierto no se vuelve a abrir ni tira otra vez su contenido', () => {
    const c = chestOf(sim, 'chestSmall');
    standNearChest(sim, c);
    for (let i = 0; i < ticks(L.chestOpenS) + 5; i++) step(sim, { interact: true });
    // Con el cofre abierto, E ya no lo abre: si el rayo corta un objeto suelto, E lo recoge (M7.4). Lo que importa es
    // que ningún objeto nuevo aparezca: un reabrir tiraría contenido con ids nuevos, mayores que todos los anteriores.
    const maxId = Math.max(...sim.getState().worldObjects.map((o) => o.id));
    idle(sim, ticks(1));
    for (let i = 0; i < ticks(L.chestOpenS) + 5; i++) step(sim, { interact: true });
    expect(sim.getState().worldObjects.filter((o) => o.id > maxId).length).toBe(0);
    expect(sim.getState().chests.find((q) => q.id === c.id)!.opened).toBe(true);
  });

  it('los objetos que salen del cofre se posan sobre el relieve y nunca lo atraviesan', () => {
    const c = chestOf(sim, 'chestLarge');
    standNearChest(sim, c);
    const nBefore = sim.getState().worldObjects.length;
    for (let i = 0; i < ticks(L.chestOpenS); i++) step(sim, { interact: true });
    const field = buildIslandField(sim.getWorldSpec().islands[c.islandId]!);
    // Solo los objetos que acaba de tirar el cofre (los de isla ya estaban en reposo).
    const popped = sim.getState().worldObjects.slice(nBefore);
    expect(popped.length).toBe(c.contents.length);
    let minClearance = Infinity;
    for (let i = 0; i < ticks(4); i++) {
      step(sim);
      for (const o of popped) {
        const ground = sampleIslandHeight(field, o.pos.x, o.pos.z);
        const h = itemDef(o.item.defId).heightM;
        minClearance = Math.min(minClearance, o.pos.y - h / 2 - ground);
      }
    }
    // Ningún objeto queda bajo el suelo (tolerancia de redondeo de un tick).
    expect(minClearance).toBeGreaterThanOrEqual(-1e-6);
    for (const o of popped) {
      const ground = sampleIslandHeight(field, o.pos.x, o.pos.z);
      expect(o.mode).toBe('rest');
      expect(o.pos.y).toBeCloseTo(ground + itemDef(o.item.defId).heightM / 2, 9);
    }
  });
});

describe('consumibles con clic derecho (M7.3)', () => {
  let sim: Simulation;
  beforeEach(async () => {
    sim = await setup();
  });

  /** Pone un objeto en la ranura activa del jugador 0 (solo pruebas). */
  function giveHand(defId: 'banana' | 'rum' | 'carpenterKit'): void {
    const p = player(sim);
    p.inventory.slots[p.inventory.selected] = { defId, liters: 0 };
  }

  it('el plátano cura 25 sin pasar de 100 y se gasta', () => {
    const p = player(sim);
    p.health = 90;
    giveHand('banana');
    step(sim, { consume: true });
    expect(p.health).toBe(100);
    expect(p.inventory.slots[p.inventory.selected]).toBeNull();
  });

  it('el plátano cura 25 completos cuando cabe', () => {
    const p = player(sim);
    p.health = 60;
    giveHand('banana');
    step(sim, { consume: true });
    expect(p.health).toBe(85);
  });

  it('una pulsación del clic derecho consume una sola vez aunque siga pulsado', () => {
    const p = player(sim);
    p.health = 50;
    giveHand('banana');
    step(sim, { consume: true });
    step(sim, { consume: true });
    expect(p.health).toBe(75);
  });

  it('el ron cura 40 sin pasar de 100 y activa la cámara borracha 10 s', () => {
    const p = player(sim);
    p.health = 80;
    giveHand('rum');
    step(sim, { consume: true });
    expect(p.health).toBe(100);
    expect(p.drunkS).toBeCloseTo(itemDef('rum').data.drunkS!, 9);
    idle(sim, ticks(3));
    expect(p.drunkS).toBeCloseTo(itemDef('rum').data.drunkS! - 3, 2);
    idle(sim, ticks(8));
    expect(p.drunkS).toBe(0);
  });

  it('el kit en el banco suma 25 de estructura tras 4 s de clic mantenido', () => {
    const hull = sim.getState().hull;
    hull.structure = 50;
    const bench = SHIP_SHAPE.bench.center;
    sim.placePlayer(0, {
      frame: 'deck',
      feet: { x: bench.x, y: SHIP_SHAPE.hold.floorY, z: bench.z - 1.0 },
      yaw: 0,
      pitch: 0,
    });
    giveHand('carpenterKit');
    idle(sim, ticks(0.5));
    for (let i = 0; i < ticks(itemDef('carpenterKit').data.benchS!) - 1; i++) step(sim, { consume: true });
    expect(hull.structure).toBe(50);
    step(sim, { consume: true });
    expect(hull.structure).toBe(75);
    expect(player(sim).inventory.slots[player(sim).inventory.selected]).toBeNull();
  });

  it('el kit no sube la estructura por encima de 100', () => {
    const hull = sim.getState().hull;
    hull.structure = 90;
    const bench = SHIP_SHAPE.bench.center;
    sim.placePlayer(0, {
      frame: 'deck',
      feet: { x: bench.x, y: SHIP_SHAPE.hold.floorY, z: bench.z - 1.0 },
      yaw: 0,
      pitch: 0,
    });
    giveHand('carpenterKit');
    idle(sim, ticks(0.5));
    for (let i = 0; i < ticks(itemDef('carpenterKit').data.benchS!) + 2; i++) step(sim, { consume: true });
    expect(hull.structure).toBe(100);
  });

  it('el kit fuera del banco no hace nada', () => {
    const hull = sim.getState().hull;
    hull.structure = 50;
    giveHand('carpenterKit');
    idle(sim, ticks(0.5));
    for (let i = 0; i < ticks(10); i++) step(sim, { consume: true });
    expect(hull.structure).toBe(50);
    expect(player(sim).inventory.slots[player(sim).inventory.selected]).not.toBeNull();
  });
});
