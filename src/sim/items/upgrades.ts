/**
 * Mejoras del barco (PLAN.md M11.2, §2.8). `shipStats = base ⊕ upgrades[]`: una capa de modificadores que se calcula
 * cada vez desde la base de tuning. Nunca se muta TUNING: la base se copia, y las mejoras solo leen `data` de su
 * definición (`ITEM_DEFS`). Reglas de `data`: `*Factor` multiplica, `thresholdAddMs` suma, el resto reemplaza.
 * Instalar: llevar la mejora en la mano, E sostenido sobre el punto de montaje (`upgradeMount`) durante INSTALL_S.
 */
import { TUNING } from '../../shared/tuning';
import { TICK_HZ } from '../core/clock';
import type { PlayerState } from '../core/state';
import type { Vec3 } from '../physics/buoyancy';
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

/**
 * Bomba de achique (M11.2): con la mejora instalada y E sostenido junto a la bomba en la bodega, saca `bailLps` L/s
 * del agua de la bodega. `atPump`: el jugador está en el radio de la bomba. Devuelve los litros sacados este paso.
 */
export function stepBilgePump(
  p: PlayerState,
  f: PlayerInputFrame,
  floodL: number,
  installed: readonly ItemDefId[],
  bailLps: number,
  atPump: boolean,
  dt: number,
): number {
  if (!installed.includes('bilgePump') || !f.interact || p.station !== null || !atPump || !(floodL > 0)) return 0;
  return Math.min(floodL, bailLps * dt);
}

/** Estado de la caja de tablas: `null` = sin caja mágica (tablas sin límite); número = tablas en la caja. */
export interface PlankBoxState {
  plankBoxStock: number | null;
  plankBoxTimerS: number;
}

/**
 * Caja mágica (M11.2): con la mejora, la caja guarda tablas: repone una cada `plankEveryS` hasta `maxInBox`.
 * Sin la mejora no se toca nada. La primera vez que se instala empieza vacía.
 */
export function stepMagicBox(box: PlankBoxState, mods: ShipStats, dt: number): void {
  if (mods.plankEveryS === null) return;
  if (box.plankBoxStock === null) box.plankBoxStock = 0;
  if (box.plankBoxStock >= mods.maxInBox) {
    box.plankBoxTimerS = 0;
    return;
  }
  box.plankBoxTimerS += dt;
  if (box.plankBoxTimerS >= mods.plankEveryS) {
    box.plankBoxTimerS -= mods.plankEveryS;
    box.plankBoxStock += 1;
  }
}

/** Saca hasta `n` tablas de la caja. Sin caja mágica (null) da `n` sin límite. Devuelve las que salen. */
export function takePlankBox(box: PlankBoxState, n: number): number {
  if (box.plankBoxStock === null) return n;
  const taken = Math.max(0, Math.min(n, box.plankBoxStock));
  box.plankBoxStock -= taken;
  return taken;
}

/** Índices de las islas que el catalejo marca en la brújula: a `markRangeM` o menos del barco (M11.2). */
export function markedIslands(islands: readonly { readonly x: number; readonly z: number }[], shipPos: Vec3, mods: ShipStats): number[] {
  const out: number[] = [];
  islands.forEach((isl, i) => {
    if (Math.hypot(isl.x - shipPos.x, isl.z - shipPos.z) <= mods.markRangeM) out.push(i);
  });
  return out;
}

/**
 * Radio de luz del farol de proa (M11.2): ilumina `lightRangeM` con tormenta. La sim no tiene ciclo de día, así que
 * "de noche" no existe aquí: solo la tormenta cuenta. Sin farol vale 0.
 */
export function litRadiusM(mods: ShipStats, storm: boolean): number {
  return storm ? mods.lightRangeM : 0;
}
