// Esqueleto (PLAN.md §2.6, M9.3): persigue a 3,4 m/s (menos que el caminar del jugador, 4,2 m/s), golpea 12 con
// aviso de 0,6 s (`windup`, visible) a 1,8 m. Aggro a 18 m, pierde interés a 35 m. El golpe solo acierta si el
// jugador sigue en rango al terminar el aviso: quien se queda quieto recibe, quien se aleja no. Su recomposición
// (30 %, 40 s, si el jugador sigue a < 25 m) la decide `hitEnemy` al morir. Sin azar aquí.
import { TUNING } from '../../shared/tuning';
import { dist2D, moveToward, setPhase, type Enemy, type EnemyCtx } from './enemyCommon';

/** Resultado de un paso: si el esqueleto descarga el golpe en este tick (el daño lo aplica el llamador). */
export interface SkeletonStep {
  readonly strike: boolean;
  /** Recompuesto en este tick (vuelve a estar vivo). */
  readonly recomposed: boolean;
}

const K = TUNING.enemies.skeleton;

/** Un paso del esqueleto. Un muerto solo cuenta la recomposición (`recomposeS`). */
export function stepSkeleton(e: Enemy, ctx: EnemyCtx): SkeletonStep {
  e.phaseS += ctx.dt;
  e.cooldownS = Math.max(0, e.cooldownS - ctx.dt);
  if (e.phase === 'dead') {
    if (e.recomposeS === null) return { strike: false, recomposed: false };
    e.recomposeS -= ctx.dt;
    if (e.recomposeS > 0) return { strike: false, recomposed: false };
    // Se recompone solo si el jugador sigue cerca; si no, queda desmontado para siempre.
    const near = ctx.player !== null && dist2D(e.pos, ctx.player) < K.recomposeNearM;
    e.recomposeS = null;
    if (!near) return { strike: false, recomposed: false };
    e.health = K.hp;
    setPhase(e, 'idle');
    return { strike: false, recomposed: true };
  }
  if (e.phase === 'stunned') {
    e.stunLeftS -= ctx.dt;
    if (e.stunLeftS <= 0) setPhase(e, 'aggro');
    return { strike: false, recomposed: false };
  }
  const d = ctx.player ? dist2D(e.pos, ctx.player) : Infinity;
  if (e.phase === 'idle') {
    if (d <= K.aggroM) setPhase(e, 'aggro');
    return { strike: false, recomposed: false };
  }
  if (d > K.loseM) {
    setPhase(e, 'idle');
    return { strike: false, recomposed: false };
  }
  const player = ctx.player as { x: number; z: number };
  if (e.phase === 'windup') {
    // El aviso congela al esqueleto; al terminar, el golpe acierta si el jugador sigue en rango.
    if (e.phaseS < K.windupS) return { strike: false, recomposed: false };
    setPhase(e, 'aggro');
    e.cooldownS = K.cooldownS;
    const inReach = ctx.player !== null && dist2D(e.pos, player) <= K.reachM;
    return { strike: inReach, recomposed: false };
  }
  if (d <= K.reachM && e.cooldownS <= 0) {
    setPhase(e, 'windup');
    return { strike: false, recomposed: false };
  }
  setPhase(e, 'aggro');
  if (d > K.reachM) moveToward(e, ctx, player, K.speedMs, ctx.canTeleport);
  return { strike: false, recomposed: false };
}

/**
 * Señuelo de la gaita (M11.2, PLAN §2.8): el esqueleto atraído camina hacia la fuente del ruido. Un jugador a
 * `aggroM` o menos lo corta y vuelve la IA normal. Devuelve true si el paso lo ha gastado en el señuelo.
 */
export function stepLure(e: Enemy, ctx: EnemyCtx): boolean {
  const l = e.lure;
  if (l === null) return false;
  l.leftS -= ctx.dt;
  if (ctx.player !== null && dist2D(e.pos, ctx.player) <= K.aggroM) {
    e.lure = null;
    return false;
  }
  if (l.leftS <= 0 || dist2D(e.pos, l) < LURE_ARRIVE_M) {
    e.lure = null;
    setPhase(e, 'idle');
    return true;
  }
  setPhase(e, 'aggro');
  moveToward(e, ctx, l, K.speedMs, ctx.canTeleport);
  return true;
}

/** Distancia (m) a la que el señuelo se da por cumplido. */
const LURE_ARRIVE_M = 1.5;
