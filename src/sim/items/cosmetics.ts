// Cosméticos del jugador (PLAN.md M11.3). Se equipan en el espejo de la bodega, en una de tres ranuras: cabeza,
// cara y manos. Cada jugador guarda lo suyo en `PlayerState.equipped`; la sim no sabe nada de cómo se pinta.
// Reglas: con el cosmético en la mano y el jugador en el espejo, la ranura que pide `cosmeticSlot` lo equipa (si
// coincide con su ranura) y el que estaba puesto vuelve a la mano. Sin cosmético en la mano, la ranura pedida se
// vacía y su objeto vuelve a la mano. Cualquier otro caso no hace nada.

import type { PlayerState } from '../core/state';
import type { ItemDefId } from './itemDefs';
import type { PlayerInputFrame } from '../players/inputFrame';
import type { CosmeticChangedEvent } from '../core/events';
import { handItem } from '../player/inventory';

/** Ranuras cosméticas, en el orden de `PlayerInputFrame.cosmeticSlot`. */
export const COSMETIC_SLOTS = ['head', 'face', 'hands'] as const;
export type CosmeticSlot = (typeof COSMETIC_SLOTS)[number];

/** Ranura de cada cosmético (sus ids están en itemDefs.ts). Lo que no está aquí no es cosmético. */
const SLOT_OF: Partial<Record<ItemDefId, CosmeticSlot>> = {
  tricorn: 'head',
  woolHat: 'head',
  chickenHat: 'head',
  redScarf: 'face',
  eyePatch: 'face',
  fakeBeard: 'face',
  kitchenGloves: 'hands',
  stripedSleeves: 'hands',
  rubberHook: 'hands',
};

/** Ranura del cosmético `id`, o null si no es un cosmético. */
export function cosmeticSlotOf(id: ItemDefId): CosmeticSlot | null {
  return SLOT_OF[id] ?? null;
}

/** Ranura que pide un valor de `cosmeticSlot` (0..2), o null si está fuera de rango. */
export function slotFromIndex(index: number): CosmeticSlot | null {
  return Number.isInteger(index) && index >= 0 && index < COSMETIC_SLOTS.length ? COSMETIC_SLOTS[index]! : null;
}

/**
 * Paso del espejo para un jugador este tick (M11.3). `atMirror`: el jugador está en el radio del espejo. Devuelve el
 * cambio que se ha hecho, o null si no hubo ninguno. Muta el inventario y `equipped` del jugador.
 */
export function stepCosmetics(p: PlayerState, f: PlayerInputFrame, atMirror: boolean): Omit<CosmeticChangedEvent, 'seq'> | null {
  const slot = slotFromIndex(f.cosmeticSlot);
  if (!atMirror || slot === null) return null;
  const inv = p.inventory;
  const hand = handItem(inv);
  const current = p.equipped[slot];
  if (hand && cosmeticSlotOf(hand.defId) === slot) {
    // Equipar: el cosmético de la mano pasa a la ranura; lo que había puesto vuelve a la mano.
    p.equipped[slot] = hand.defId;
    inv.slots[inv.selected] = current ? { defId: current, liters: 0 } : null;
    return { type: 'CosmeticChanged', playerId: p.id, slot, itemId: hand.defId };
  }
  if (!hand && current) {
    // Quitar: la ranura se vacía y el cosmético vuelve a la mano.
    p.equipped[slot] = null;
    inv.slots[inv.selected] = { defId: current, liters: 0 };
    return { type: 'CosmeticChanged', playerId: p.id, slot, itemId: null };
  }
  return null;
}
