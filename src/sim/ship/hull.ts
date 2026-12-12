// Agujeros por choque del casco (PLAN.md §2.4, M6.1). Puro: sin Rapier, sin DOM.
// Lee los ShipContact (velocidad normal de impacto, punto y par barco-objeto), aplica la tabla de umbrales,
// elige la ranura libre más cercana y devuelve los eventos de daño que emite Simulation.

import { TUNING } from '../../shared/tuning';
import type { ShipContactData, HullEvent, WithoutSeq } from '../core/events';
import type { HoleSize, HullState, ShipPose } from '../core/state';
import { rotateByQuat, type Vec3 } from '../physics/buoyancy';
import { SHIP_SHAPE, type HoleSlot } from './shipShape';

const H = TUNING.hull;

/** Evento de daño antes de que la cola le asigne `seq`. */
export type HullEventInput = WithoutSeq<HullEvent>;

/** Modificadores del casco de las mejoras (M11.2): suma a los umbrales y factor del daño estructural. */
export interface HullMods {
  readonly thresholdAddMs: number;
  readonly structureDamageFactor: number;
}

const NO_HULL_MODS: HullMods = { thresholdAddMs: 0, structureDamageFactor: 1 };

/** Tamaños de agujero que abre un choque con velocidad normal `vnMs` (m/s). Vacío = solo rozamiento. `addMs` sube los umbrales. */
export function impactHoleSizes(vnMs: number, addMs = 0): HoleSize[] {
  if (vnMs >= H.largeMinMs + addMs) return ['large', 'small'];
  if (vnMs >= H.mediumMinMs + addMs) return ['medium'];
  if (vnMs >= H.smallMinMs + addMs) return ['small'];
  return [];
}

/** Punto del mundo en coordenadas locales del barco (inversa de la pose). */
export function toShipLocal(ship: ShipPose, p: { x: number; y: number; z: number }): Vec3 {
  const d = { x: p.x - ship.pos.x, y: p.y - ship.pos.y, z: p.z - ship.pos.z };
  const conj = { x: -ship.quat.x, y: -ship.quat.y, z: -ship.quat.z, w: ship.quat.w };
  return rotateByQuat(conj, d);
}

/** Ranura libre (sin agujero) más cercana a `local`, o null si no queda ninguna. Empates: id menor. */
export function nearestFreeSlot(holes: readonly { readonly slotId: number }[], local: Vec3): HoleSlot | null {
  const taken = new Set(holes.map((h) => h.slotId));
  let best: HoleSlot | null = null;
  let bestD2 = Infinity;
  for (const slot of SHIP_SHAPE.holeSlots) {
    if (taken.has(slot.id)) continue;
    const dx = slot.position.x - local.x;
    const dy = slot.position.y - local.y;
    const dz = slot.position.z - local.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = slot;
    }
  }
  return best;
}

/**
 * Aplica los contactos de este tick al casco. Muta `hull` (estructura, agujeros, enfriamientos) y devuelve
 * los eventos en orden. Un contacto cuenta como daño si v_n = −relVelNormal supera el umbral más bajo y el par
 * barco-objeto no está en enfriamiento. `ship` es la pose tras el paso físico (para pasar el punto a local).
 */
export function applyShipContacts(
  hull: HullState,
  contacts: readonly ShipContactData[],
  ship: ShipPose,
  timeS: number,
  mods: HullMods = NO_HULL_MODS,
): HullEventInput[] {
  const out: HullEventInput[] = [];
  // Quita los enfriamientos vencidos para que la lista no crezca sin límite.
  hull.cooldowns = hull.cooldowns.filter((c) => c.untilS > timeS);
  for (const c of contacts) {
    const vnMs = Math.max(0, -c.relVelNormal);
    const sizes = impactHoleSizes(vnMs, mods.thresholdAddMs);
    if (sizes.length === 0) continue;
    if (hull.cooldowns.some((k) => k.objectHandle === c.objectHandle)) continue;
    hull.cooldowns.push({ objectHandle: c.objectHandle, untilS: timeS + H.contactCooldownS });
    out.push({ type: 'ShipCollided', objectHandle: c.objectHandle, colliderKind: c.colliderKind, point: c.point, vnMs });

    const local = toShipLocal(ship, c.point);
    let delta = 0;
    for (const size of sizes) {
      const dmg = H.holeDamage[size];
      const slot = nearestFreeSlot(hull.holes, local);
      if (slot) {
        hull.holes.push({ slotId: slot.id, size });
        out.push({ type: 'HoleOpened', slotId: slot.id, size, belowWaterline: slot.belowWaterline });
        delta -= dmg;
      } else {
        // Sin ranura libre el golpe resta el doble (§2.4).
        delta -= dmg * H.noSlotDamageMult;
      }
    }
    const before = hull.structure;
    hull.structure = Math.max(0, hull.structure + delta * mods.structureDamageFactor);
    out.push({ type: 'StructureChanged', structure: hull.structure, delta: hull.structure - before });
  }
  return out;
}
