// Objetos sueltos y acciones de mano (PLAN.md §2.5 y M6.3). Puro: sin Rapier, sin DOM, sin azar.
// Coger (E, rayo desde los ojos como interaction.ts), soltar (G), lanzar (Q) y caja de tablas de la bodega.
// Decisión M6.3: el objeto lanzado es una partícula balística en coordenadas locales del barco. Cae hasta el suelo
// de su nivel (cubierta o suelo de la bodega) y se queda quieto. No choca con el casco ni rueda, y si sale del
// perfil del barco se queda en el último punto válido (en la borda). No se modela el balanceo del suelo.

import { TUNING } from '../../shared/tuning';
import { DT } from '../core/clock';
import type { PlayerState, WorldItemState, ItemInstance } from '../core/state';
import type { Vec3 } from '../physics/buoyancy';
import { pickInteractable, raySphereT } from '../player/interaction';
import { addPlanks, addTar, addToSlots, selectSlot, takeHand } from '../player/inventory';
import type { PlayerInputFrame } from '../players/inputFrame';
import { SHIP_SHAPE, waterlineHalfBeamAt } from '../ship/shipShape';
import { itemDef } from './itemDefs';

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
function useChest(p: PlayerState): number {
  if (floorLevelAt(p.localPos.y) !== HOLD_FLOOR) return 0;
  return addPlanks(p.inventory, I.plankBoxBatch);
}

/** Opciones de `stepPlayerItems`: el agua que sale con un cubo lleno, y si el jugador apunta a un agujero. */
export interface PlayerItemOptions {
  /** Vierte `liters` (L) al soltar o lanzar un cubo lleno: en la bodega vuelven al agua (M6.4). */
  readonly spill: (liters: number, level: 'deck' | 'hold') => void;
  /** true si el rayo apunta a un agujero: E es del parche (repair.ts) y no coge objetos. */
  readonly aimsHole: boolean;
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
    if (target.type === 'plankChest') useChest(p);
    return;
  }
  const { eye, dir } = lookRay(p);
  const w = pickWorldItem(items, eye, dir);
  if (!w) return;
  const def = itemDef(w.item.defId);
  if (def.kind === 'counter') {
    const added = w.item.defId === 'plankStack' ? addPlanks(p.inventory, I.plankStackPlanks) : addTar(p.inventory, 1);
    if (added === 0) return;
  } else if (!addToSlots(p.inventory, w.item)) {
    return;
  }
  items.splice(items.indexOf(w), 1);
}
