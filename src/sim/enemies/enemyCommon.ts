// Base de los enemigos de isla (PLAN.md §2.6, M9.2): estados `hidden|idle|aggro|attack|windup|stunned|dead`, daño
// con el sistema de combate de M8 (`applyDamage`) y movimiento por la navegación de la isla. Puro: el azar sale del
// stream que recibe el llamador. Los números viven en TUNING.enemies.
import type { Rng } from '../core/rng';
import type { WeaponStats } from '../combat/weapons';
import { applyDamage, type DamageResult } from '../combat/damage';
import { TUNING } from '../../shared/tuning';
import { cellOf, isWalkable, NavAgent, NavBudget, nearestWalkable, type NavGrid } from './islandNav';
import type { EnemyKind } from '../world/worldGen';

export type { EnemyKind };
export type EnemyPhase = 'hidden' | 'idle' | 'aggro' | 'attack' | 'windup' | 'stunned' | 'dead';
type V2 = { x: number; z: number };

/** Enemigo de isla. `health` y `stunnable` cumplen `Damageable` (combat/damage.ts). */
export interface Enemy {
  readonly id: number;
  readonly kind: EnemyKind;
  /** Índice de la isla en `WorldSpec.islands`. Nunca sale de ella. */
  readonly islandIndex: number;
  readonly home: V2;
  pos: { x: number; y: number; z: number };
  health: number;
  readonly stunnable: boolean;
  phase: EnemyPhase;
  /** Tiempo (s) en la fase actual. */
  phaseS: number;
  /** Enfriamiento del golpe (s). */
  cooldownS: number;
  /** Enfriamiento del lanzamiento de la serpiente (s) y tiempo restante del salto (s) con su velocidad. */
  lungeCdS: number;
  lungeS: number;
  lungeVel: V2;
  /** Aturdimiento restante (s). */
  stunLeftS: number;
  /** Recomposición del esqueleto (s hasta revivir) o null. */
  recomposeS: number | null;
  /** Señuelo de la gaita (M11.2): el esqueleto camina hacia la fuente hasta `leftS` s o llegar. null = sin señuelo. */
  lure: { x: number; z: number; leftS: number } | null;
  readonly nav: NavAgent;
}

/** Entorno de un paso de enemigo: rejilla de su isla, presupuesto de búsquedas, jugador y altura del relieve. */
export interface EnemyCtx {
  readonly dt: number;
  readonly grid: NavGrid;
  readonly budget: NavBudget;
  /** Jugador más cercano que el enemigo puede perseguir (en el mundo, en su isla), o null. */
  player: V2 | null;
  readonly heightAt: (x: number, z: number) => number;
  /** Teletransporte del último escalón de atasco permitido: ningún jugador lo ve (ver Simulation.stepEnemies). */
  readonly canTeleport: boolean;
}

/** Crea un enemigo en su punto de origen. `hp` viene de TUNING.enemies. */
export function makeEnemy(id: number, kind: EnemyKind, islandIndex: number, spawn: V2, hp: number, heightAt: (x: number, z: number) => number): Enemy {
  return {
    id,
    kind,
    islandIndex,
    home: { x: spawn.x, z: spawn.z },
    pos: { x: spawn.x, y: heightAt(spawn.x, spawn.z), z: spawn.z },
    health: hp,
    stunnable: kind === 'serpent',
    phase: kind === 'serpent' ? 'hidden' : 'idle',
    phaseS: 0,
    cooldownS: 0,
    lungeCdS: 0,
    lungeS: 0,
    lungeVel: { x: 0, z: 0 },
    stunLeftS: 0,
    recomposeS: null,
    lure: null,
    nav: new NavAgent(),
  };
}

/** Distancia horizontal (m). */
export function dist2D(a: V2, b: V2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Cambia de fase y reinicia su reloj. */
export function setPhase(e: Enemy, phase: EnemyPhase): void {
  if (e.phase === phase) return;
  e.phase = phase;
  e.phaseS = 0;
}

/**
 * Golpe de un arma a un enemigo (M9.2). Usa `applyDamage` de M8. Según §2.6 la sartén aturde a la serpiente de un
 * golpe: el aturdimiento de un enemigo aturdible es seguro (decisión registrada en NOTES.md). Al morir, un esqueleto
 * tira la recomposición con `rng` (stream 'enemies').
 */
export function hitEnemy(e: Enemy, weapon: WeaponStats, dirH: V2, rng: Rng): DamageResult {
  const w = e.stunnable && weapon.stunS > 0 ? { ...weapon, stunChance: 1 } : weapon;
  const r = applyDamage(e, w, dirH, rng);
  if (r.dead) {
    setPhase(e, 'dead');
    e.recomposeS = e.kind === 'skeleton' && rng.next() < TUNING.enemies.skeleton.recomposeChance ? TUNING.enemies.skeleton.recomposeS : null;
  } else if (r.stunned) {
    e.stunLeftS = r.stunS;
    setPhase(e, 'stunned');
  }
  return r;
}

/**
 * Mueve al enemigo hacia `goal` con la navegación de su isla a `speedMs`. Solo avanza a celdas transitables; el
 * teletransporte de atasco se permite si `canTeleport`. Actualiza la altura con el relieve.
 */
export function moveToward(e: Enemy, ctx: EnemyCtx, goal: V2, speedMs: number, canTeleport: boolean): void {
  const s = e.nav.update(ctx.dt, ctx.grid, e.pos, goal, speedMs, ctx.budget, canTeleport);
  if (s.teleport) {
    e.pos.x = s.teleport.x;
    e.pos.z = s.teleport.z;
  } else {
    const nx = e.pos.x + s.vx * ctx.dt;
    const nz = e.pos.z + s.vz * ctx.dt;
    const c = cellOf(ctx.grid, nx, nz);
    if (isWalkable(ctx.grid, c.i, c.j)) {
      e.pos.x = nx;
      e.pos.z = nz;
    }
  }
  e.pos.y = ctx.heightAt(e.pos.x, e.pos.z);
}

/** Desplaza al enemigo `dx`, `dz` (m) si la celda de destino es transitable (salto, empuje). Actualiza la altura. */
export function displace(e: Enemy, ctx: EnemyCtx, dx: number, dz: number): void {
  const nx = e.pos.x + dx;
  const nz = e.pos.z + dz;
  const c = cellOf(ctx.grid, nx, nz);
  if (isWalkable(ctx.grid, c.i, c.j)) {
    e.pos.x = nx;
    e.pos.z = nz;
  }
  e.pos.y = ctx.heightAt(e.pos.x, e.pos.z);
}

/** Punto transitable más cercano a la posición de origen (para spawns sobre celdas bloqueadas). */
export function homeOf(grid: NavGrid, home: V2): V2 {
  return nearestWalkable(grid, home.x, home.z) ?? home;
}
