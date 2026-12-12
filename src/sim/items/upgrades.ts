/**
 * Mejoras del barco (PLAN.md M11.2, §2.8). `shipStats = base ⊕ upgrades[]`: una capa de modificadores que se calcula
 * cada vez desde la base de tuning. Nunca se muta TUNING: la base se copia, y las mejoras solo leen `data` de su
 * definición (`ITEM_DEFS`). Reglas de `data`: `*Factor` multiplica, `thresholdAddMs` suma, el resto reemplaza.
 * Instalar: llevar la mejora en la mano, E sostenido sobre el punto de montaje (`upgradeMount`) durante INSTALL_S.
 */
import { TUNING } from '../../shared/tuning';
import { TICK_HZ } from '../core/clock';
import type { PlayerState } from '../core/state';
import { ITEM_DEFS, type ItemDefId } from './itemDefs';
import { handItem, takeHand } from '../player/inventory';
import type { PlayerInputFrame } from '../players/inputFrame';

/** Tiempo de instalación con E sostenido (s). */
export const INSTALL_S = 2;

export interface ShipStats {
  readonly sailAreaFactor: number;
  readonly steerRateFactor: number;
  readonly turnRadiusFactor: number;
  readonly structureDamageFactor: number;
  readonly sharkAttackFactor: number;
  readonly thresholdAddMs: number;
  readonly bailLps: number;
  readonly raiseAnchorS: number;
  readonly markRangeM: number;
  readonly lightRangeM: number;
  readonly plankEveryS: number | null;
  readonly maxInBox: number;
}

/** Base sin mejoras: copia de tuning (factores neutros y valores de §2.8 sin mejora). */
export function baseShipStats(): ShipStats {
  const b = TUNING.upgradeBase;
  return Object.freeze({
    sailAreaFactor: 1,
    steerRateFactor: 1,
    turnRadiusFactor: 1,
    structureDamageFactor: 1,
    sharkAttackFactor: 1,
    thresholdAddMs: 0,
    bailLps: b.bailLps,
    raiseAnchorS: b.raiseAnchorS,
    markRangeM: b.markRangeM,
    lightRangeM: b.lightRangeM,
    plankEveryS: b.plankEveryS,
    maxInBox: b.maxInBox,
  });
}

/** Estadísticas del barco con las mejoras instaladas, en orden. Pura: no toca TUNING ni `installed`. */
export function shipStatsFor(installed: readonly ItemDefId[]): ShipStats {
  const out: Record<string, number | null> = { ...(baseShipStats() as unknown as Record<string, number | null>) };
  for (const id of installed) {
    const def = ITEM_DEFS[id];
    if (!def || def.type !== 'upgrade') continue;
    for (const [key, value] of Object.entries(def.data)) {
      if (key === 'thresholdAddMs') out[key] = (out[key] as number) + value;
      else if (key.endsWith('Factor')) out[key] = (out[key] as number) * value;
      else out[key] = value;
    }
  }
  return out as unknown as ShipStats;
}

/** Puede instalarse: es mejora y no está ya en el barco (no se repiten). */
export function canInstall(installed: readonly ItemDefId[], id: ItemDefId): boolean {
  return ITEM_DEFS[id].type === 'upgrade' && !installed.includes(id);
}

/**
 * Progreso de instalación de un jugador este tick. `atMount`: está en el radio del punto de montaje.
 * Devuelve el id instalado este tick, o null. Si suelta E, el progreso se pierde (como los cofres).
 */
export function stepInstall(p: PlayerState, f: PlayerInputFrame, installed: ItemDefId[], atMount: boolean): ItemDefId | null {
  const item = handItem(p.inventory);
  const working = f.interact && p.station === null && atMount && item !== null && canInstall(installed, item.defId);
  if (!working) {
    if (p.useWork?.kind === 'install') p.useWork = null;
    return null;
  }
  const w = p.useWork;
  const needTicks = Math.round(INSTALL_S * TICK_HZ);
  const ticks = w !== null && w.kind === 'install' ? w.ticks + 1 : 1;
  if (ticks >= needTicks) {
    const taken = takeHand(p.inventory);
    p.useWork = null;
    if (!taken) return null;
    installed.push(taken.defId);
    return taken.defId;
  }
  p.useWork = { kind: 'install', slotId: -1, method: 'none', ticks, needTicks };
  return null;
}
