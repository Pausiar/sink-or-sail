// Serpiente de isla (PLAN.md §2.6, M9.2): escondida en la hierba hasta que el jugador entra a `detectM`; persigue por
// la isla, muerde 8 cada 1,4 s a 1,2 m y se lanza 2 m con enfriamiento. No sale de la isla (la navegación la para en
// la orilla). Sin azar: el llamador aplica el daño del mordisco al jugador.
import { TUNING } from '../../shared/tuning';
import { dist2D, displace, moveToward, setPhase, type Enemy, type EnemyCtx } from './enemyCommon';

/** Resultado de un paso: si la serpiente muerde en este tick (el daño lo aplica el llamador). */
export interface SnakeStep {
  readonly bite: boolean;
}

const S = TUNING.enemies.serpent;

/** Un paso de la serpiente. Solo vive en `aggro`/`attack` si el jugador está en su isla y dentro del rango de pérdida. */
export function stepSnake(e: Enemy, ctx: EnemyCtx): SnakeStep {
  e.phaseS += ctx.dt;
  e.cooldownS = Math.max(0, e.cooldownS - ctx.dt);
  e.lungeCdS = Math.max(0, e.lungeCdS - ctx.dt);
  if (e.phase === 'stunned') {
    e.stunLeftS -= ctx.dt;
    if (e.stunLeftS <= 0) setPhase(e, 'aggro');
    return { bite: false };
  }
  if (e.phase === 'dead') return { bite: false };
  const d = ctx.player ? dist2D(e.pos, ctx.player) : Infinity;
  if (e.phase === 'hidden') {
    if (d <= S.detectM) setPhase(e, 'aggro');
    else return { bite: false };
  }
  if (d > S.loseM) {
    setPhase(e, 'hidden');
    return { bite: false };
  }
  // Salto: velocidad fija durante `lungeS`; luego vuelve a la persecución.
  if (e.lungeS > 0) {
    e.lungeS -= ctx.dt;
    displace(e, ctx, e.lungeVel.x * ctx.dt, e.lungeVel.z * ctx.dt);
    return { bite: false };
  }
  const player = ctx.player as { x: number; z: number };
  if (d <= S.reachM) {
    setPhase(e, 'attack');
    if (e.cooldownS <= 0) {
      e.cooldownS = S.biteIntervalS;
      return { bite: true };
    }
    return { bite: false };
  }
  if (d <= S.lungeReachM && e.lungeCdS <= 0) {
    const dx = player.x - e.pos.x;
    const dz = player.z - e.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    // Salto de 2 m en `lungeS` s a la velocidad que lo cubre.
    e.lungeVel = { x: (dx / len) * (S.lungeReachM / S.lungeS), z: (dz / len) * (S.lungeReachM / S.lungeS) };
    e.lungeS = S.lungeS;
    e.lungeCdS = S.lungeCooldownS;
    setPhase(e, 'aggro');
    return { bite: false };
  }
  setPhase(e, 'aggro');
  moveToward(e, ctx, player, S.speedMs, ctx.canTeleport);
  return { bite: false };
}
