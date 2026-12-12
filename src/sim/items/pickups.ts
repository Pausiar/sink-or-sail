// Objetos sueltos y acciones de mano (PLAN.md §2.5 y M6.3). Puro: sin Rapier, sin DOM, sin azar.
// Coger (E, rayo desde los ojos como interaction.ts), soltar (G), lanzar (Q) y caja de tablas de la bodega.
// Decisión M6.3: el objeto lanzado es una partícula balística en coordenadas locales del barco. Cae hasta el suelo
// de su nivel (cubierta o suelo de la bodega) y se queda quieto. No choca con el casco ni rueda, y si sale del
// perfil del barco se queda en el último punto válido (en la borda). No se modela el balanceo del suelo.

import { TUNING } from '../../shared/tuning';
import { DT } from '../core/clock';
import type { PlayerState, WorldItemState, ItemInstance, ChestState, WorldObjectState, ShipPose, InventoryState } from '../core/state';
import type { Rng } from '../core/rng';
import type { Vec3 } from '../physics/buoyancy';
import { isOverDeckVolume, worldToShip } from '../player/boarding';
import { pickInteractable, raySphereT } from '../player/interaction';
import { addPlanks, addTar, addToSlots, selectSlot, takeHand } from '../player/inventory';
import type { PlayerInputFrame } from '../players/inputFrame';
import { SHIP_SHAPE, waterlineHalfBeamAt } from '../ship/shipShape';
import { sampleIslandHeight, type IslandField } from '../world/islands';
import type { WorldSpec } from '../world/worldGen';
import { aimedChest, worldLookRay } from './chests';
import { itemDef } from './itemDefs';
import { rollLoot } from './lootTables';

const I = TUNING.inventory;
const P = TUNING.player;
const INTER = TUNING.interaction;
const DECK_Y = SHIP_SHAPE.deckY;
const HOLD_FLOOR = SHIP_SHAPE.hold.floorY;
const HALF_LEN = SHIP_SHAPE.lengthM / 2;

/** Suelo de un nivel del barco según la altura de los pies: la bodega si están bajo la cubierta (m local). */
export function floorLevelAt(feetY: number): number {
  return feetY < (DECK_Y + HOLD_FLOOR) / 2 ? HOLD_FLOOR : DECK_Y;
}

/** Ojo y dirección de la mirada en coordenadas locales (igual que `pickInteractable`). */
export function lookRay(p: PlayerState): { eye: Vec3; dir: Vec3 } {
  const cp = Math.cos(p.pitch);
  return {
    eye: { x: p.localPos.x, y: p.localPos.y + P.eyeHeightM, z: p.localPos.z },
    dir: { x: Math.sin(p.yaw) * cp, y: Math.sin(p.pitch), z: Math.cos(p.yaw) * cp },
  };
}

/** Objeto suelto nuevo. `resting` = en reposo sobre `floorY`. */
function makeWorldItem(
  id: number,
  item: ItemInstance,
  pos: Vec3,
  floorY: number,
  resting: boolean,
  vel: Vec3 = { x: 0, y: 0, z: 0 },
): WorldItemState {
  return { id, item, pos: { ...pos }, vel: { ...vel }, resting, floorY };
}

/** Objeto en reposo en `pos` (x, z) sobre el suelo del nivel `floorY`. Lo usa `Simulation.placeItem`. */
export function restingWorldItem(id: number, item: ItemInstance, x: number, z: number, floorY: number): WorldItemState {
  return makeWorldItem(id, item, { x, y: floorY, z }, floorY, true);
}

/** Objeto suelto más cercano que corta el rayo (alcance `interaction.rangeM`). Null si no hay ninguno. */
export function pickWorldItem(items: readonly WorldItemState[], eye: Vec3, dir: Vec3): WorldItemState | null {
  let best: WorldItemState | null = null;
  let bestT = Infinity;
  for (const w of items) {
    const center = { x: w.pos.x, y: w.pos.y + I.itemRadiusM, z: w.pos.z };
    const t = raySphereT(eye, dir, center, I.itemRadiusM);
    if (t !== null && t <= INTER.rangeM && t < bestT) {
      best = w;
      bestT = t;
    }
  }
  return best;
}

/** true si (x, z) está dentro del perfil del casco (eslora y semimanga de la flotación). */
function insideHullPlan(x: number, z: number): boolean {
  return Math.abs(z) <= HALF_LEN && Math.abs(x) <= waterlineHalfBeamAt(z);
}

/**
 * Avanza un tick los objetos en el aire: velocidad con la gravedad local del barco, posición, y reposo al tocar
 * `floorY`. Un objeto que saldría del perfil del barco se queda en su último punto (decisión M6.3).
 */
export function stepWorldItems(items: WorldItemState[], gravity: Vec3): void {
  for (const w of items) {
    if (w.resting) continue;
    const vel = { x: w.vel.x + gravity.x * DT, y: w.vel.y + gravity.y * DT, z: w.vel.z + gravity.z * DT };
    const next = { x: w.pos.x + vel.x * DT, y: w.pos.y + vel.y * DT, z: w.pos.z + vel.z * DT };
    if (!insideHullPlan(next.x, next.z)) {
      w.vel = { x: 0, y: 0, z: 0 };
      w.resting = true;
      continue;
    }
    if (next.y <= w.floorY) {
      w.pos = { x: next.x, y: w.floorY, z: next.z };
      w.vel = { x: 0, y: 0, z: 0 };
      w.resting = true;
      continue;
    }
    w.pos = next;
    w.vel = vel;
  }
}

/**
 * Caja de tablas (E en la bodega, M6.3): da `plankBoxBatch` tablas, con tope. Solo con los pies bajo la cubierta.
 * Devuelve las tablas que entraron (0 si está lleno o el jugador está en cubierta).
 */
function useChest(p: PlayerState, takeFromBox: (n: number) => number): number {
  if (floorLevelAt(p.localPos.y) !== HOLD_FLOOR) return 0;
  // Solo se saca lo que cabe en el inventario: con la caja mágica (M11.2) las tablas no se pierden.
  const room = Math.max(0, I.plankMax - p.inventory.planks);
  const want = Math.min(I.plankBoxBatch, room);
  return addPlanks(p.inventory, takeFromBox(want));
}

/** Opciones de `stepPlayerItems`: el agua que sale con un cubo lleno, y si el jugador apunta a un agujero. */
export interface PlayerItemOptions {
  /** Saca hasta n tablas de la caja (M11.2): sin caja mágica da n. Por defecto, sin límite. */
  readonly takePlanks?: (n: number) => number;
  /** Vierte `liters` (L) al soltar o lanzar un cubo lleno: en la bodega vuelven al agua (M6.4). */
  readonly spill: (liters: number, level: 'deck' | 'hold') => void;
  /** true si el rayo apunta a un agujero: E es del parche (repair.ts) y no coge objetos. */
  readonly aimsHole: boolean;
  /** Objetos del mundo (islas y mar) y cofres: el jugador a pie en 'world' los coge, suelta y lanza (M7.4). */
  readonly worldObjects: WorldObjectState[];
  readonly chests: readonly ChestState[];
}

/**
 * Acciones de objetos de un jugador en este tick (M6.3). Orden: ranura (1–5), soltar (G), lanzar (Q) y uso (E).
 * Cada tecla usa su flanco (`dropHeld`, `throwHeld`, `useHeld`), así que sirve tanto para pulsos como para
 * teclas sostenidas. E sobre un puesto o escotilla no coge nada: lo gestiona `interaction.ts`. Los flancos se
 * actualizan siempre, también en un puesto o fuera de cubierta.
 * `newId` da el id del objeto nuevo (lanzado o soltado).
 */
export function stepPlayerItems(
  p: PlayerState,
  f: PlayerInputFrame,
  items: WorldItemState[],
  newId: () => number,
  opts: PlayerItemOptions,
): void {
  const dropPressed = f.drop && !p.dropHeld;
  const throwPressed = f.throw && !p.throwHeld;
  const usePressed = f.interact && !p.useHeld;
  p.dropHeld = f.drop;
  p.throwHeld = f.throw;
  p.useHeld = f.interact;
  if (f.slot >= 0) selectSlot(p.inventory, f.slot);
  if (p.frame === 'world') {
    stepSeaHand(p, dropPressed, throwPressed, usePressed, opts.worldObjects, opts.chests, newId);
    return;
  }
  if (p.frame !== 'deck' || p.station !== null) return;

  const floor = floorLevelAt(p.localPos.y);
  if (dropPressed) {
    const item = takeHand(p.inventory);
    if (item) {
      if (item.liters > 0) opts.spill(item.liters, floor === HOLD_FLOOR ? 'hold' : 'deck');
      items.push(makeWorldItem(newId(), item, { x: p.localPos.x, y: floor, z: p.localPos.z }, floor, true));
    }
  }
  if (throwPressed) {
    const item = takeHand(p.inventory);
    if (item) {
      if (item.liters > 0) opts.spill(item.liters, floor === HOLD_FLOOR ? 'hold' : 'deck');
      const { eye, dir } = lookRay(p);
      const v = I.throwSpeedMs;
      const vel = { x: dir.x * v, y: dir.y * v, z: dir.z * v };
      items.push(makeWorldItem(newId(), item, eye, floor, false, vel));
    }
  }
  if (!usePressed || opts.aimsHole) return;

  const target = pickInteractable(p.localPos, p.yaw, p.pitch);
  if (target) {
    if (target.type === 'plankChest') useChest(p, opts.takePlanks ?? ((n) => n));
    return;
  }
  const { eye, dir } = lookRay(p);
  const w = pickWorldItem(items, eye, dir);
  if (!w) return;
  const def = itemDef(w.item.defId);
  if (def.kind === 'counter') {
    if (addCounterItem(p.inventory, w.item) === 0) return;
  } else if (!addToSlots(p.inventory, w.item)) {
    return;
  }
  items.splice(items.indexOf(w), 1);
}

/**
 * Suma un objeto contador al inventario (tablas, brea o doblones) según sus datos y su cantidad. Devuelve cuánto
 * entró (0 si no cabe). Las tablas y la brea respetan su tope; los doblones no tienen tope (solo puntuación).
 */
export function addCounterItem(inv: InventoryState, item: ItemInstance): number {
  const n = item.count ?? 1;
  if (item.defId === 'tar') return addTar(inv, n);
  if (item.defId === 'doubloons') {
    inv.doubloons += n;
    return n;
  }
  return addPlanks(inv, (itemDef(item.defId).data.planks ?? 0) * n);
}

/** Objeto del mar más cercano que corta el rayo (alcance `interaction.rangeM`). Null si no hay ninguno. */
export function pickWorldObject(objects: readonly WorldObjectState[], eye: Vec3, dir: Vec3): WorldObjectState | null {
  let best: WorldObjectState | null = null;
  let bestT = Infinity;
  for (const o of objects) {
    const center = { x: o.pos.x, y: o.pos.y, z: o.pos.z };
    const t = raySphereT(eye, dir, center, I.itemRadiusM);
    if (t !== null && t <= INTER.rangeM && t < bestT) {
      best = o;
      bestT = t;
    }
  }
  return best;
}

/**
 * Acciones de objetos de un jugador a pie en el mundo (isla o mar, M7.4): G suelta el objeto de la mano a sus pies,
 * Q lo lanza con la velocidad `throwSpeedMs` y E lo coge (si no apunta a un cofre, que E abre). Un cubo lleno vierte
 * su agua en el mar: se pierde. Los objetos sueltos caen y se posan o flotan (stepWorldObjects).
 */
function stepSeaHand(
  p: PlayerState,
  dropPressed: boolean,
  throwPressed: boolean,
  usePressed: boolean,
  objects: WorldObjectState[],
  chests: readonly ChestState[],
  newId: () => number,
): void {
  if (dropPressed) {
    const item = takeHand(p.inventory);
    if (item) objects.push(seaObject(newId(), item, p.worldPos, { x: 0, y: 0, z: 0 }));
  }
  if (throwPressed) {
    const item = takeHand(p.inventory);
    if (item) {
      const { eye, dir } = worldLookRay(p);
      const v = I.throwSpeedMs;
      objects.push(seaObject(newId(), item, eye, { x: dir.x * v, y: dir.y * v, z: dir.z * v }));
    }
  }
  if (!usePressed || aimedChest(p, chests) !== null) return;
  const { eye, dir } = worldLookRay(p);
  const w = pickWorldObject(objects, eye, dir);
  if (!w) return;
  const def = itemDef(w.item.defId);
  if (def.kind === 'counter') {
    if (addCounterItem(p.inventory, w.item) === 0) return;
  } else if (!addToSlots(p.inventory, w.item)) {
    return;
  }
  objects.splice(objects.indexOf(w), 1);
}

/** Objeto suelto en el mundo, en el aire (M7.4): cae o se lanza desde `pos`. */
function seaObject(id: number, item: ItemInstance, pos: Vec3, vel: Vec3): WorldObjectState {
  return { id, item, pos: { ...pos }, vel: { ...vel }, mode: 'air' };
}

/**
 * Objetos y cofres de las islas de un mundo (PLAN.md M7.2). Se crean al empezar la sim, en orden de islas y de su
 * lista de botín, con tiradas del stream 'loot'. Un objeto suelto se posa con su centro a medio alto sobre el suelo
 * exacto del heightfield (`sampleIslandHeight`); un cofre, con su base sobre el suelo. Sin tiradas de mejora previas
 * (ninguna mejora obtenida al empezar). Puro: `newId` da los ids.
 */
export function createIslandLoot(
  spec: WorldSpec,
  fields: readonly IslandField[],
  rng: Rng,
  newId: () => number,
): { objects: WorldObjectState[]; chests: ChestState[] } {
  const objects: WorldObjectState[] = [];
  const chests: ChestState[] = [];
  spec.islands.forEach((isl, islandId) => {
    const field = fields[islandId];
    if (!field) throw new Error(`createIslandLoot: falta el relieve de la isla ${islandId}`);
    for (const l of isl.loot) {
      const ground = sampleIslandHeight(field, l.x, l.z);
      if (l.lootTableId === 'loose') {
        for (const roll of rollLoot(rng, 'loose')) {
          const h = itemDef(roll.defId).heightM;
          objects.push({
            id: newId(),
            item: { defId: roll.defId, liters: 0, count: roll.count },
            pos: { x: l.x, y: ground + h / 2, z: l.z },
            vel: { x: 0, y: 0, z: 0 },
            mode: 'rest',
          });
        }
      } else {
        chests.push({
          id: newId(),
          islandId,
          tier: l.lootTableId,
          pos: { x: l.x, y: ground, z: l.z },
          contents: rollLoot(rng, l.lootTableId),
          opened: false,
        });
      }
    }
  });
  return { objects, chests };
}

/** Superficie que pisa un objeto suelto en (x, z): altura del relieve si hay isla debajo, o del mar (m). */
export interface Surface {
  readonly y: number;
  readonly land: boolean;
}

/** Superficie en un punto (x, z) del mundo. */
export type SurfaceAt = (x: number, z: number) => Surface;

/**
 * Avanza un tick los objetos sueltos del mundo (M7.3 y M7.4). En el aire caen con la gravedad `gravityY` y, al llegar a
 * la superficie, se posan con su centro a medio alto sobre ella (`surfaceAt`): sobre tierra quedan en 'rest'; sobre el
 * mar, en 'float'. Un objeto a flote (M7.4) sigue la altura del agua con un muelle amortiguado (flotación de 1 punto,
 * `floatStiffnessPerS2` y `floatDampingPerS`) y deriva a `drift` (m/s). Si la deriva lo lleva a tierra, se posa.
 * La comparación se hace contra la altura del punto de llegada en cada tick, así que no atraviesa el suelo.
 */
export function stepWorldObjects(objects: WorldObjectState[], gravityY: number, surfaceAt: SurfaceAt, drift: Vec3): void {
  const K = TUNING.loot.floatStiffnessPerS2;
  const C = TUNING.loot.floatDampingPerS;
  for (const o of objects) {
    const h = itemDef(o.item.defId).heightM;
    if (o.mode === 'air') {
      const vel = { x: o.vel.x, y: o.vel.y + gravityY * DT, z: o.vel.z };
      const next = { x: o.pos.x + vel.x * DT, y: o.pos.y + vel.y * DT, z: o.pos.z + vel.z * DT };
      const s = surfaceAt(next.x, next.z);
      const restY = s.y + h / 2;
      if (next.y <= restY) {
        o.pos = { x: next.x, y: restY, z: next.z };
        o.vel = { x: 0, y: 0, z: 0 };
        o.mode = s.land ? 'rest' : 'float';
        continue;
      }
      o.pos = next;
      o.vel = vel;
    } else if (o.mode === 'float') {
      const nx = o.pos.x + drift.x * DT;
      const nz = o.pos.z + drift.z * DT;
      const s = surfaceAt(nx, nz);
      if (s.land) {
        o.pos = { x: nx, y: s.y + h / 2, z: nz };
        o.vel = { x: 0, y: 0, z: 0 };
        o.mode = 'rest';
        continue;
      }
      // Centro a la altura del agua: muelle hacia el nivel del mar con amortiguamiento (semi-implícito, estable).
      const vy = o.vel.y + (K * (s.y - o.pos.y) - C * o.vel.y) * DT;
      o.pos = { x: nx, y: o.pos.y + vy * DT, z: nz };
      o.vel = { x: drift.x, y: vy, z: drift.z };
    }
  }
}

/**
 * Pasa al mundo del barco los objetos del mar que caen dentro del volumen de cubierta (M7.4): se quitan de `objects`
 * y entran en `items` en coordenadas locales, posados sobre la cubierta. Así se mueven con el barco.
 */
export function transferObjectsToDeck(
  objects: WorldObjectState[],
  items: WorldItemState[],
  ship: ShipPose,
  deckY: number,
): void {
  for (let i = objects.length - 1; i >= 0; i--) {
    const o = objects[i]!;
    if (o.mode === 'rest') continue;
    const local = worldToShip(ship, o.pos);
    if (!isOverDeckVolume(local)) continue;
    objects.splice(i, 1);
    items.push(makeWorldItem(o.id, o.item, { x: local.x, y: deckY, z: local.z }, deckY, true));
  }
}
