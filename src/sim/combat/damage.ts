// Daño, retroceso y aturdimiento de un golpe (PLAN.md §2.7, M8.2). Genérico: sirve para enemigos y objetos con
// `health`. Puro: el llamador aplica el resultado al objetivo y al arma. La aleatoriedad (aturdir) sale del stream
// 'combat' que recibe por parámetro.
import type { Rng } from '../core/rng';
import type { ItemInstance } from '../core/state';
import type { WeaponStats } from './weapons';

/** Algo que puede recibir un golpe. `health` Infinity = no se rompe (saco de práctica). */
export interface Damageable {
  health: number;
  /** Solo los objetivos aturdibles tiran la probabilidad de aturdimiento (serpientes y esqueletos, M9). */
  readonly stunnable: boolean;
}

/** Resultado de un golpe sobre un objetivo. */
export interface DamageResult {
  readonly damage: number;
  /** Velocidad horizontal que recibe el objetivo (m/s) en la dirección del golpe. */
  readonly impulse: { readonly x: number; readonly z: number };
  readonly dead: boolean;
  readonly stunned: boolean;
  readonly stunS: number;
}

/**
 * Aplica un golpe de `weapon` a `target` y devuelve lo que pasa. Descuenta la vida (acotada a 0), calcula el impulso
 * (`pushMs` en la dirección `dirH`) y, si el objetivo es aturdible, tira `stunChance` con `rng` (stream 'combat').
 * Un objetivo que no es aturdible no consume aleatoriedad.
 */
export function applyDamage(
  target: Damageable,
  weapon: WeaponStats,
  dirH: { readonly x: number; readonly z: number },
  rng: Rng,
): DamageResult {
  const before = target.health;
  // Vida infinita (saco): `before - after` daría NaN, así que el daño que sale es el del arma acotado a la vida.
  const dealt = Math.min(weapon.damage, before);
  target.health = Math.max(0, before - weapon.damage);
  let stunned = false;
  if (weapon.stunS > 0 && target.stunnable && target.health > 0) {
    stunned = rng.next() < weapon.stunChance;
  }
  return {
    damage: dealt,
    impulse: { x: dirH.x * weapon.pushMs, z: dirH.z * weapon.pushMs },
    dead: target.health <= 0 && before > 0,
    stunned,
    stunS: stunned ? weapon.stunS : 0,
  };
}

/** Desgaste de un arma: cuenta el golpe y, si llega a `breakHits`, la sustituye por lo que queda al romperse. */
export interface WeaponWear {
  readonly item: ItemInstance;
  readonly broke: boolean;
}

/**
 * Cuenta un golpe en el objeto que lo dio (guitarra: 6 golpes y se rompe en "mástil de guitarra", §2.7). Devuelve
 * el objeto nuevo para la ranura (los objetos son inmutables) y si se rompió en este golpe.
 */
export function registerWeaponHit(item: ItemInstance, weapon: WeaponStats): WeaponWear {
  const hits = (item.hits ?? 0) + 1;
  if (weapon.breakHits > 0 && hits >= weapon.breakHits && weapon.brokenInto !== null) {
    return { item: { defId: weapon.brokenInto, liters: 0, hits: 0 }, broke: true };
  }
  return { item: { ...item, hits }, broke: false };
}
