// Datos de las armas cuerpo a cuerpo (PLAN.md §2.7, M8.1). Las cifras viven en itemDefs; aquí se leen y se
// convierten a ticks. Sin estado: puro y determinista.
import { ITEM_DEFS, type ItemDefId } from '../items/itemDefs';
import { TICK_HZ } from '../core/clock';
import { TUNING } from '../../shared/tuning';

/** Estadísticas de un arma tal como las usa el combate. Valores por defecto para lo que el arma no declara. */
export interface WeaponStats {
  readonly id: ItemDefId;
  readonly damage: number;
  readonly swingS: number;
  readonly reachM: number;
  readonly pushMs: number;
  /** Objetivos que puede golpear en un mismo swing (remo: 2). */
  readonly targets: number;
  /** Aturdimiento: segundos y probabilidad (sartén). 0 si no aturde. */
  readonly stunS: number;
  readonly stunChance: number;
  /** Golpes antes de romperse (guitarra: 6). 0 = no se rompe. */
  readonly breakHits: number;
  /** Arma que queda al romperse (guitarra → mástil), o null. */
  readonly brokenInto: ItemDefId | null;
}

/** Armas que el combate reconoce como tales (los puños son el arma por defecto, sin objeto). */
const BROKEN_INTO: Partial<Record<ItemDefId, ItemDefId>> = { guitar: 'guitarNeck' };

/** Estadísticas de un arma a partir de su definición en itemDefs. Lanza si el id no es un arma. */
export function weaponStats(id: ItemDefId): WeaponStats {
  const def = ITEM_DEFS[id];
  if (!def || def.type !== 'weapon') throw new Error(`weaponStats: ${id} no es un arma`);
  const d = def.data;
  const num = (key: string, fallback: number): number => d[key] ?? fallback;
  return {
    id,
    damage: num('damage', 0),
    swingS: num('swingS', 0.5),
    reachM: num('reachM', 1),
    pushMs: num('pushMs', 0),
    targets: Math.max(1, Math.round(num('targets', 1))),
    stunS: num('stunS', 0),
    stunChance: num('stunChance', 0),
    breakHits: Math.round(num('breakHits', 0)),
    brokenInto: BROKEN_INTO[id] ?? null,
  };
}

/** Tiempos de un swing en ticks: espera hasta la ventana activa, ventana activa y recuperación. */
export interface SwingTiming {
  readonly totalTicks: number;
  readonly windupTicks: number;
  readonly activeTicks: number;
  readonly recoverTicks: number;
}

/**
 * Ticks de un swing de `swingS` segundos. La ventana activa dura `activeS` y empieza al `activeStartFrac` del swing
 * (PLAN.md §2.7). Redondeo al tick más cercano; la recuperación es lo que sobra.
 */
export function swingTiming(swingS: number): SwingTiming {
  const C = TUNING.combat;
  const total = Math.max(1, Math.round(swingS * TICK_HZ));
  const windup = Math.round(total * C.activeStartFrac);
  const active = Math.max(1, Math.round(C.activeS * TICK_HZ));
  const recover = Math.max(0, total - windup - active);
  return { totalTicks: windup + active + recover, windupTicks: windup, activeTicks: active, recoverTicks: recover };
}
