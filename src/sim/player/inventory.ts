// Inventario de un jugador (PLAN.md §2.5, M6.3). Operaciones puras sobre `InventoryState`: ranuras 1–5, la mano
// (objeto de la ranura activa) y los contadores de tablas y brea, que topan en su máximo. Sin DOM ni azar.

import { TUNING } from '../../shared/tuning';
import type { InventoryState, ItemInstance } from '../core/state';

const I = TUNING.inventory;

/** Inventario inicial: ranuras vacías, ranura 1 activa, tablas al inicio (§2.4), sin brea. */
export function createInventory(): InventoryState {
  return {
    selected: 0,
    slots: Array.from({ length: I.slotCount }, () => null),
    planks: I.startPlanks,
    tar: 0,
    doubloons: 0,
  };
}

/** Objeto en la mano (el de la ranura activa), o null. */
export function handItem(inv: InventoryState): ItemInstance | null {
  return inv.slots[inv.selected] ?? null;
}

/** Cambia la ranura activa. Un índice fuera de 0..slotCount-1 no hace nada. */
export function selectSlot(inv: InventoryState, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index >= I.slotCount) return;
  inv.selected = index;
}

/**
 * Pone un objeto de mano en la ranura activa si está vacía; si no, en la primera libre. Devuelve false si no hay
 * ninguna ranura libre (el objeto se queda en el mundo).
 */
export function addToSlots(inv: InventoryState, item: ItemInstance): boolean {
  if (inv.slots[inv.selected] === null) {
    inv.slots[inv.selected] = item;
    return true;
  }
  const free = inv.slots.indexOf(null);
  if (free < 0) return false;
  inv.slots[free] = item;
  return true;
}

/** Saca el objeto de la mano (vacía la ranura activa) y lo devuelve, o null. */
export function takeHand(inv: InventoryState): ItemInstance | null {
  const item = handItem(inv);
  if (item) inv.slots[inv.selected] = null;
  return item;
}

/** Suma `n` a un contador con tope `max`. Devuelve cuánto se sumó realmente (0 si ya está lleno). */
function addCapped(value: number, n: number, max: number): { value: number; added: number } {
  const added = Math.max(0, Math.min(n, max - value));
  return { value: value + added, added };
}

/** Suma tablas (máx. plankMax). Devuelve cuántas entraron. */
export function addPlanks(inv: InventoryState, n: number): number {
  const r = addCapped(inv.planks, n, I.plankMax);
  inv.planks = r.value;
  return r.added;
}

/** Suma brea (máx. tarMax). Devuelve cuánta entró. */
export function addTar(inv: InventoryState, n: number): number {
  const r = addCapped(inv.tar, n, I.tarMax);
  inv.tar = r.value;
  return r.added;
}

/** Quita tablas (no baja de 0). Devuelve cuántas se quitaron. */
export function takePlanks(inv: InventoryState, n: number): number {
  const taken = Math.max(0, Math.min(n, inv.planks));
  inv.planks -= taken;
  return taken;
}
