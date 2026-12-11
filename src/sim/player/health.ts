// Salud del jugador (PLAN.md §2.5, M9.4): daño de los enemigos, regeneración de 1 HP/s tras 8 s sin daño, K.O. a 0 HP
// (8 s; suelta lo que llevaba en la mano, que queda en el sitio) y reaparición en cubierta con 50 HP. Puro: el llamador
// aplica el resultado al estado y emite los eventos.
import { TUNING } from '../../shared/tuning';
import type { PlayerState } from '../core/state';

/** Aplica `dmg` al jugador. Sin efecto si ya está en K.O. Devuelve si cayó en este golpe. */
export function hurtPlayer(p: PlayerState, dmg: number): { ko: boolean; dealt: number } {
  if (p.koS > 0 || dmg <= 0) return { ko: false, dealt: 0 };
  const before = p.health;
  p.health = Math.max(0, p.health - dmg);
  p.sinceHurtS = 0;
  const dealt = before - p.health;
  if (p.health <= 0) {
    p.koS = TUNING.player.koS;
    return { ko: true, dealt };
  }
  return { ko: false, dealt };
}

/**
 * Un tick de salud: regenera tras `regenDelayS` sin daño y cuenta el K.O. Devuelve `respawn` cuando el K.O. termina.
 */
export function stepHealth(p: PlayerState, dt: number): { respawn: boolean } {
  const P = TUNING.player;
  if (p.koS > 0) {
    p.koS = Math.max(0, p.koS - dt);
    return { respawn: p.koS <= 0 };
  }
  p.sinceHurtS += dt;
  if (p.sinceHurtS >= P.regenDelayS && p.health < P.healthMax) {
    p.health = Math.min(P.healthMax, p.health + P.regenHps * dt);
  }
  return { respawn: false };
}
