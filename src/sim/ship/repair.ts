// Parchear y achicar (PLAN.md §2.4, M6.4). Puro: sin Rapier, sin DOM, sin azar.
// Mantener E con tablas mirando un agujero lo parchea: el progreso cuenta ticks seguidos con E y se reinicia al
// soltar. El cubo se llena en la bodega (con agua ≥ bucketFillMinL) y se vacía por un imbornal o por la borda.
// Las tablas y la brea se gastan al terminar, no al empezar.

import { TUNING } from '../../shared/tuning';
import { DT } from '../core/clock';
import type { HoleSize, HoleState, HullState, ItemInstance, PlayerState, WorkState } from '../core/state';
import { lookRay, floorLevelAt } from '../items/pickups';
import { raySphereT } from '../player/interaction';
import { handItem, takePlanks } from '../player/inventory';
import type { PlayerInputFrame } from '../players/inputFrame';
import { SHIP_SHAPE, waterlineHalfBeamAt } from '../ship/shipShape';
import type { HullEventInput } from './hull';

const R = TUNING.repair;
const HOLD_FLOOR = SHIP_SHAPE.hold.floorY;
const INTER = TUNING.interaction;

/** Ticks de simulación que dura `seconds` (al menos 1). */
export function ticksFor(seconds: number): number {
  return Math.max(1, Math.round(seconds / DT));
}

/** Agujero que apunta el rayo de la mirada (alcance repair.reachM), el más cercano; null si no hay ninguno. */
export function aimedHole(p: PlayerState, hull: HullState): HoleState | null {
  if (p.frame !== 'deck') return null;
  const { eye, dir } = lookRay(p);
  let best: HoleState | null = null;
  let bestT = Infinity;
  for (const h of hull.holes) {
    const slot = SHIP_SHAPE.holeSlots[h.slotId];
    if (!slot) throw new Error(`aimedHole: no hay ranura ${h.slotId}`);
    const t = raySphereT(eye, dir, slot.position, R.holeRadiusM);
    if (t !== null && t <= R.reachM && t < bestT) {
      best = h;
      bestT = t;
    }
  }
  return best;
}

/**
 * Avanza el trabajo `kind` un tick. Devuelve true cuando termina (y limpia el trabajo). Si cambia el agujero, el
 * método o el tipo de trabajo, empieza de cero.
 */
function advance(p: PlayerState, kind: WorkState['kind'], slotId: number, method: WorkState['method'], needTicks: number): boolean {
  const w = p.work;
  const same = w !== null && w.kind === kind && w.slotId === slotId && w.method === method;
  const ticks = same ? w.ticks + 1 : 1;
  if (ticks >= needTicks) {
    p.work = null;
    return true;
  }
  p.work = { kind, slotId, method, ticks, needTicks };
  return false;
}

/** Cómo se parchea un agujero de tamaño `size` con lo que tiene el jugador, o null si no puede. */
function patchMethod(size: HoleSize, p: PlayerState): { method: 'planks' | 'tar'; needTicks: number } | null {
  if (p.inventory.planks >= R.planks[size]) return { method: 'planks', needTicks: ticksFor(R.patchS[size]) };
  // Sin tablas: la brea cierra un pequeño o reduce un mediano a pequeño (no sirve para uno grande).
  if (p.inventory.tar > 0 && size !== 'large') return { method: 'tar', needTicks: ticksFor(R.tarS) };
  return null;
}

/** Parche de un agujero mientras E está pulsada. Al terminar gasta tablas o brea y cierra o reduce el agujero. */
function stepPatch(p: PlayerState, hull: HullState, hole: HoleState, out: HullEventInput[]): void {
  const w = p.work;
  const sameHole = w !== null && w.kind === 'patch' && w.slotId === hole.slotId;
  const plan = sameHole ? { method: w.method as 'planks' | 'tar', needTicks: w.needTicks } : patchMethod(hole.size, p);
  if (!plan) {
    p.work = null;
    return;
  }
  if (!advance(p, 'patch', hole.slotId, plan.method, plan.needTicks)) return;
  // Termina: el recurso se gasta ahora. Si ya no está, no termina.
  const idx = hull.holes.indexOf(hole);
  if (plan.method === 'planks') {
    if (p.inventory.planks < R.planks[hole.size]) return;
    takePlanks(p.inventory, R.planks[hole.size]);
    hull.holes.splice(idx, 1);
    out.push({ type: 'HolePatched', holeId: hole.slotId, playerId: p.id, closed: true });
    return;
  }
  if (p.inventory.tar < 1) return;
  p.inventory.tar -= 1;
  if (hole.size === 'small') {
    hull.holes.splice(idx, 1);
    out.push({ type: 'HolePatched', holeId: hole.slotId, playerId: p.id, closed: true });
  } else {
    hull.holes[idx] = { slotId: hole.slotId, size: 'small' };
    out.push({ type: 'HolePatched', holeId: hole.slotId, playerId: p.id, closed: false });
  }
}

/** Imbornal que el rayo apunta en la bodega, o null. Los imbornales están en el suelo de la bodega. */
function aimedScupper(p: PlayerState): boolean {
  const { eye, dir } = lookRay(p);
  for (const s of SHIP_SHAPE.scuppers) {
    const t = raySphereT(eye, dir, s, R.scupperRadiusM);
    if (t !== null && t <= INTER.rangeM) return true;
  }
  return false;
}

/** true si los pies están junto a la borda (en cubierta), a `railReachM` del casco. */
function atRail(p: PlayerState): boolean {
  return waterlineHalfBeamAt(p.localPos.z) - Math.abs(p.localPos.x) <= R.railReachM;
}

/**
 * Cubo en la mano con E pulsada (M6.4). Lleno: se vacía en un imbornal (en la bodega, mirándolo) o por la borda
 * (en cubierta, junto a ella). Vacío: se llena en la bodega si el agua llega a bucketFillMinL. Las dos acciones
 * tardan lo que dice `repair` y el agua que sale del cubo lleno se va por el imbornal o por la borda.
 */
function stepBucket(p: PlayerState, hull: HullState): void {
  const hand = handItem(p.inventory);
  if (!hand || hand.defId !== 'bucket') {
    p.work = null;
    return;
  }
  const inHold = floorLevelAt(p.localPos.y) === HOLD_FLOOR;
  if (hand.liters >= R.bucketCapacityL) {
    const canEmpty = inHold ? aimedScupper(p) : atRail(p);
    if (!canEmpty) {
      p.work = null;
      return;
    }
    if (advance(p, 'empty', -1, 'none', ticksFor(R.bucketEmptyS))) setHand(p, { defId: 'bucket', liters: 0 });
    return;
  }
  if (!inHold || hull.floodL < R.bucketFillMinL) {
    p.work = null;
    return;
  }
  if (advance(p, 'fill', -1, 'none', ticksFor(R.bucketFillS))) {
    const amount = Math.min(R.bucketCapacityL - hand.liters, hull.floodL);
    hull.floodL -= amount;
    setHand(p, { defId: 'bucket', liters: hand.liters + amount });
  }
}

/** Cambia el objeto de la mano (la ranura activa). */
function setHand(p: PlayerState, item: ItemInstance): void {
  p.inventory.slots[p.inventory.selected] = item;
}

/**
 * Avanza un tick el parche y el cubo (M6.4) del jugador `p` con su entrada `f`. Muta `hull` y el inventario.
 * Solo a pie en cubierta o bodega y sin puesto. Soltar E reinicia el trabajo. Devuelve los eventos de reparación.
 */
export function stepRepair(p: PlayerState, f: PlayerInputFrame, hull: HullState): HullEventInput[] {
  const out: HullEventInput[] = [];
  if (p.frame !== 'deck' || p.station !== null || !f.interact) {
    p.work = null;
    return out;
  }
  const hole = aimedHole(p, hull);
  if (hole) {
    stepPatch(p, hull, hole, out);
    return out;
  }
  if (p.work?.kind === 'patch') p.work = null;
  stepBucket(p, hull);
  return out;
}
