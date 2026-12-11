// Tablas de botín (PLAN.md §2.8, M7.1). Puro: sin DOM, sin reloj. Todo azar sale de un `Rng` (stream 'loot').
// Una entrada de tabla es un objeto concreto o un grupo (arma, instrumento, cosmético, mejora). Los grupos se
// resuelven con una elección uniforme entre sus miembros. Los pesos son los de §2.8; los números de las tablas son
// datos de botín y viven aquí (la tarea M7.1 los pide en este fichero).

import type { Rng, WeightedEntry } from '../core/rng';
import type { LootTableId } from '../world/worldGen';
import type { ItemDefId } from './itemDefs';

/** Grupos de objetos que una entrada de tabla puede nombrar en vez de un objeto concreto. */
export type LootGroup = 'weapon' | 'instrument' | 'cosmetic' | 'upgrade';

/** Entrada de tabla: objeto concreto o grupo, con peso y, si lo tiene, cantidad aleatoria [min, max]. */
export interface LootEntry {
  readonly w: number;
  readonly v: ItemDefId | LootGroup;
  readonly count?: readonly [number, number];
}

/** Un objeto sacado de una tabla: su id y la cantidad (1 salvo doblones). */
export interface ItemRoll {
  readonly defId: ItemDefId;
  readonly count: number;
}

/** Miembros de cada grupo (§2.7 y §2.8). La guitarra es arma e instrumento a la vez. */
export const GROUP_MEMBERS: Readonly<Record<LootGroup, readonly ItemDefId[]>> = {
  weapon: ['oar', 'pan', 'guitar', 'ladle', 'swordfish', 'handAnchor'],
  instrument: ['bagpipe', 'drum', 'accordion', 'trumpet', 'guitar', 'ukulele'],
  cosmetic: [
    'tricorn',
    'redScarf',
    'woolHat',
    'chickenHat',
    'eyePatch',
    'fakeBeard',
    'kitchenGloves',
    'stripedSleeves',
    'rubberHook',
  ],
  upgrade: [
    'sailPatch',
    'hullReinforced',
    'bronzeRudder',
    'greasedCapstan',
    'bilgePump',
    'spyglass',
    'bowLantern',
    'magicPlankBox',
  ],
};

/**
 * Tabla suelta (§2.8). Consumibles y doblones con sus pesos; los instrumentos suman 6 en total (reparto uniforme
 * entre los seis, decisión M7.1). Total 106.
 */
export const LOOSE_TABLE: readonly LootEntry[] = [
  { w: 30, v: 'planks2' },
  { w: 12, v: 'planks3' },
  { w: 14, v: 'tar' },
  { w: 6, v: 'carpenterKit' },
  { w: 14, v: 'banana' },
  { w: 6, v: 'rum' },
  { w: 18, v: 'doubloons', count: [5, 20] },
  { w: 6, v: 'instrument' },
];

/** Tabla de cofres (§2.8): la misma para el pequeño y el grande. Total 100. */
export const CHEST_TABLE: readonly LootEntry[] = [
  { w: 25, v: 'planks3' },
  { w: 15, v: 'tar' },
  { w: 10, v: 'carpenterKit' },
  { w: 15, v: 'instrument' },
  { w: 20, v: 'cosmetic' },
  { w: 15, v: 'weapon' },
];

/** Tiradas de la tabla de cofres por tamaño (§2.8). */
export const CHEST_DRAWS: Readonly<Record<'chestSmall' | 'chestLarge', number>> = { chestSmall: 2, chestLarge: 3 };

/** Probabilidad de mejora extra en el cofre pequeño (§2.8). El grande garantiza una. */
export const CHEST_SMALL_UPGRADE_CHANCE = 0.35;

/** Doblones extra del cofre grande (§2.8): [min, max]. */
export const CHEST_LARGE_DOUBLOONS: readonly [number, number] = [20, 40];

/** Tabla de §2.8 para un id de tabla de botín del WorldSpec. `loose` es la tabla suelta. */
export function tableFor(id: 'loose' | 'chestSmall' | 'chestLarge'): readonly LootEntry[] {
  return id === 'loose' ? LOOSE_TABLE : CHEST_TABLE;
}

/**
 * Una tirada ponderada de la tabla. Si la entrada es un grupo, elige uniformemente entre sus miembros que no estén en
 * `excluded`; si no queda ninguno, devuelve null. La cantidad aleatoria (doblones) sale del mismo Rng.
 */
export function rollEntry(rng: Rng, table: readonly LootEntry[], excluded: ReadonlySet<ItemDefId> = new Set()): ItemRoll | null {
  const entries: WeightedEntry<LootEntry>[] = table.map((e) => ({ w: e.w, v: e }));
  const entry = rng.weighted(entries);
  let defId: ItemDefId;
  if (isGroup(entry.v)) {
    const candidates = GROUP_MEMBERS[entry.v].filter((d) => !excluded.has(d));
    if (candidates.length === 0) return null;
    defId = rng.pick(candidates);
  } else {
    defId = entry.v;
  }
  const count = entry.count ? rng.int(entry.count[0], entry.count[1]) : 1;
  return { defId, count };
}

/** Una mejora uniforme entre las que no están en `owned` (no se repiten). Null si ya están todas. */
export function rollUpgrade(rng: Rng, owned: ReadonlySet<ItemDefId>): ItemDefId | null {
  const candidates = GROUP_MEMBERS.upgrade.filter((d) => !owned.has(d));
  if (candidates.length === 0) return null;
  return rng.pick(candidates);
}

/**
 * Todo lo que contiene un punto de botín (PLAN.md M7.1, §2.8):
 * - `loose`: un objeto de la tabla suelta.
 * - `chestSmall`: 2 tiradas de la tabla de cofres y, con 35 %, una mejora.
 * - `chestLarge`: 3 tiradas, una mejora garantizada y 20–40 doblones.
 * `owned` son las mejoras que el jugador ya tiene: no se repiten.
 */
export function rollLoot(rng: Rng, id: LootTableId, owned: ReadonlySet<ItemDefId> = new Set()): ItemRoll[] {
  if (id === 'loose') {
    const one = rollEntry(rng, LOOSE_TABLE);
    return one ? [one] : [];
  }
  const out: ItemRoll[] = [];
  const draws = CHEST_DRAWS[id];
  for (let k = 0; k < draws; k++) {
    const r = rollEntry(rng, CHEST_TABLE);
    if (r) out.push(r);
  }
  if (id === 'chestSmall') {
    if (rng.chance(CHEST_SMALL_UPGRADE_CHANCE)) {
      const up = rollUpgrade(rng, owned);
      if (up) out.push({ defId: up, count: 1 });
    }
  } else {
    const up = rollUpgrade(rng, owned);
    if (up) out.push({ defId: up, count: 1 });
    out.push({ defId: 'doubloons', count: rng.int(CHEST_LARGE_DOUBLOONS[0], CHEST_LARGE_DOUBLOONS[1]) });
  }
  return out;
}

/** true si la entrada nombra un grupo y no un objeto concreto. */
function isGroup(v: ItemDefId | LootGroup): v is LootGroup {
  return v === 'weapon' || v === 'instrument' || v === 'cosmetic' || v === 'upgrade';
}
