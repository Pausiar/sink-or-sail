// Cofres de las islas (PLAN.md M7.2 y M7.3). Puro: sin Rapier, sin DOM, sin azar propio (el azar sale del stream
// 'loot' que le pasa Simulation). Abrir un cofre: mantener E sobre él `loot.chestOpenS` segundos (mismo patrón que el
// parche, pero con su propio trabajo `useWork`, para no interferir con `work`). Soltar E antes reinicia el progreso.
// Al abrirse, su contenido salta desde la tapa con impulsos del stream 'loot' y se posa en el relieve
// (stepWorldObjects, pickups.ts). Los cofres solo se abren a pie en una isla (frame 'world').

import { TUNING } from '../../shared/tuning';
import { DT } from '../core/clock';
import type { Rng } from '../core/rng';
import type { ChestState, PlayerState, WorldObjectState } from '../core/state';
import { raySphereT } from '../player/interaction';
import type { PlayerInputFrame } from '../players/inputFrame';
import type { Vec3 } from '../physics/buoyancy';
import { CHEST_HEIGHT_M, itemDef } from './itemDefs';

const L = TUNING.loot;
const INTER = TUNING.interaction;
const EYE_HEIGHT_M = TUNING.player.eyeHeightM;

/** Ticks de simulación que dura `seconds` (al menos 1). */
function ticksFor(seconds: number): number {
  return Math.max(1, Math.round(seconds / DT));
}

/** Ojo y dirección de la mirada en coordenadas del mundo (un jugador a pie en el mar o en una isla). */
export function worldLookRay(p: PlayerState): { eye: Vec3; dir: Vec3 } {
  const cp = Math.cos(p.pitch);
  return {
    eye: { x: p.worldPos.x, y: p.worldPos.y + EYE_HEIGHT_M, z: p.worldPos.z },
    dir: { x: Math.sin(p.yaw) * cp, y: Math.sin(p.pitch), z: Math.cos(p.yaw) * cp },
  };
}

/** Cofre cerrado que corta el rayo de la mirada (alcance interaction.rangeM), el más cercano; null si no hay. */
export function aimedChest(p: PlayerState, chests: readonly ChestState[]): ChestState | null {
  if (p.frame !== 'world') return null;
  const { eye, dir } = worldLookRay(p);
  let best: ChestState | null = null;
  let bestT = Infinity;
  for (const c of chests) {
    if (c.opened) continue;
    const center = { x: c.pos.x, y: c.pos.y + CHEST_HEIGHT_M / 2, z: c.pos.z };
    const t = raySphereT(eye, dir, center, L.chestRadiusM);
    if (t !== null && t <= INTER.rangeM && t < bestT) {
      best = c;
      bestT = t;
    }
  }
  return best;
}

/**
 * Avanza un tick la apertura de cofres de un jugador. Devuelve el cofre que se abre en este tick (ya marcado `opened`),
 * o null. Con E soltada o sin cofre apuntado, el progreso se borra.
 */
export function stepChestOpening(p: PlayerState, f: PlayerInputFrame, chests: readonly ChestState[]): ChestState | null {
  const target = f.interact && p.station === null ? aimedChest(p, chests) : null;
  if (target === null) {
    if (p.useWork?.kind === 'chest') p.useWork = null;
    return null;
  }
  const w = p.useWork;
  const same = w !== null && w.kind === 'chest' && w.slotId === target.id;
  const ticks = same ? w.ticks + 1 : 1;
  const needTicks = ticksFor(L.chestOpenS);
  if (ticks >= needTicks) {
    p.useWork = null;
    target.opened = true;
    return target;
  }
  p.useWork = { kind: 'chest', slotId: target.id, method: 'none', ticks, needTicks };
  return null;
}

/**
 * Objetos que salen de un cofre abierto (M7.3): uno por tirada, desde la tapa, con un impulso horizontal de
 * popHorizontalMs·[popSpreadMin, 1] en dirección aleatoria y un impulso vertical de popUpMs·[popSpreadMin, 1].
 * Quedan en modo 'air' y `stepWorldObjects` los posa. Las tiradas de azar salen de `rng` (stream 'loot').
 */
export function popChestContents(chest: ChestState, rng: Rng, newId: () => number): WorldObjectState[] {
  return chest.contents.map((roll) => {
    const h = itemDef(roll.defId).heightM;
    const angle = rng.range(0, 2 * Math.PI);
    const horiz = L.popHorizontalMs * rng.range(L.popSpreadMin, 1);
    const up = L.popUpMs * rng.range(L.popSpreadMin, 1);
    return {
      id: newId(),
      item: { defId: roll.defId, liters: 0, count: roll.count },
      pos: { x: chest.pos.x, y: chest.pos.y + CHEST_HEIGHT_M + h / 2, z: chest.pos.z },
      vel: { x: horiz * Math.cos(angle), y: up, z: horiz * Math.sin(angle) },
      mode: 'air',
    };
  });
}
