// Consumibles con clic derecho (PLAN.md §2.4, §2.5, §2.7 y M7.3). Puro: sin Rapier, sin DOM, sin azar.
// Plátano: +25 de vida sin pasar de 100 (al pulsar). Ron dudoso: +40 de vida y efecto de cámara borracha 10 s (al
// pulsar). Kit de carpintero: +25 de estructura del casco, mantenido 4 s con el clic derecho en el banco de la bodega
// (máx. 100). El kit usa `useWork`, aparte del progreso de E (parche y cubo).

import { TUNING } from '../../shared/tuning';
import { DT } from '../core/clock';
import type { HullState, PlayerState } from '../core/state';
import { handItem, takeHand } from '../player/inventory';
import type { PlayerInputFrame } from '../players/inputFrame';
import { SHIP_SHAPE } from '../ship/shipShape';
import { floorLevelAt } from './pickups';
import { itemDef } from './itemDefs';

const P = TUNING.player;
const L = TUNING.loot;
const HOLD_FLOOR = SHIP_SHAPE.hold.floorY;

/** Ticks de simulación que dura `seconds` (al menos 1). */
function ticksFor(seconds: number): number {
  return Math.max(1, Math.round(seconds / DT));
}

/** Suma vida al jugador sin pasar del máximo (§2.5). */
export function heal(p: PlayerState, hp: number): void {
  p.health = Math.min(P.healthMax, p.health + hp);
}

/** true si el jugador está a pie en la bodega, a `benchReachM` del banco (horizontal). */
export function atBench(p: PlayerState): boolean {
  if (p.frame !== 'deck' || p.station !== null) return false;
  if (floorLevelAt(p.localPos.y) !== HOLD_FLOOR) return false;
  const b = SHIP_SHAPE.bench.center;
  return Math.hypot(p.localPos.x - b.x, p.localPos.z - b.z) <= L.benchReachM;
}

/**
 * Avanza un tick los consumibles de un jugador (M7.3). Banana y ron se usan en la pulsación (flanco de `consume`);
 * el kit necesita el clic mantenido en el banco. Muta el estado del jugador, su inventario y el casco.
 */
export function stepConsumables(p: PlayerState, f: PlayerInputFrame, hull: HullState): void {
  p.drunkS = Math.max(0, p.drunkS - DT);
  const pressed = f.consume && !p.consumeHeld;
  p.consumeHeld = f.consume;
  const hand = handItem(p.inventory);
  if (hand?.defId === 'carpenterKit') {
    stepKit(p, f.consume, hull);
    return;
  }
  if (p.useWork?.kind === 'kit') p.useWork = null;
  if (!hand || !pressed) return;
  if (hand.defId === 'banana') {
    heal(p, itemDef('banana').data.healHp ?? 0);
    takeHand(p.inventory);
  } else if (hand.defId === 'rum') {
    const d = itemDef('rum').data;
    heal(p, d.healHp ?? 0);
    p.drunkS = d.drunkS ?? 0;
    takeHand(p.inventory);
  }
}

/** Kit en el banco con el clic mantenido: al cumplir `benchS` suma estructura (máx. structureMax) y se gasta. */
function stepKit(p: PlayerState, consume: boolean, hull: HullState): void {
  if (!consume || !atBench(p)) {
    if (p.useWork?.kind === 'kit') p.useWork = null;
    return;
  }
  const d = itemDef('carpenterKit').data;
  const needTicks = ticksFor(d.benchS ?? 0);
  const w = p.useWork;
  const ticks = w !== null && w.kind === 'kit' ? w.ticks + 1 : 1;
  if (ticks < needTicks) {
    p.useWork = { kind: 'kit', slotId: -1, method: 'none', ticks, needTicks };
    return;
  }
  p.useWork = null;
  hull.structure = Math.min(TUNING.hull.structureMax, hull.structure + (d.structure ?? 0));
  takeHand(p.inventory);
}
