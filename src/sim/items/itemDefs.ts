// Definiciones de objetos (PLAN.md §2.8 y M6.3). Solo las mínimas: cubo, pila de tablas, brea y remo.
// Un objeto "de mano" ocupa una ranura; un "contador" (tablas, brea) se suma a su contador y no ocupa ranura.

/** Identificador de definición de objeto. */
export type ItemDefId = 'bucket' | 'plankStack' | 'tar' | 'oar';

/** De mano (ocupa una ranura) o contador (se suma al contador del jugador). */
export type ItemKind = 'held' | 'counter';

/** Definición de un objeto: nombre visible y tipo. */
export interface ItemDef {
  readonly id: ItemDefId;
  readonly label: string;
  readonly kind: ItemKind;
}

/** Todas las definiciones, indexadas por id. */
export const ITEM_DEFS: Readonly<Record<ItemDefId, ItemDef>> = {
  bucket: { id: 'bucket', label: 'Cubo', kind: 'held' },
  plankStack: { id: 'plankStack', label: 'Pila de tablas', kind: 'counter' },
  tar: { id: 'tar', label: 'Brea', kind: 'counter' },
  oar: { id: 'oar', label: 'Remo', kind: 'held' },
};

/** Definición de un id (lanza si no existe: los ids vienen del código, no de la red). */
export function itemDef(id: ItemDefId): ItemDef {
  const def = ITEM_DEFS[id];
  if (!def) throw new Error(`itemDef: no existe ${id}`);
  return def;
}
