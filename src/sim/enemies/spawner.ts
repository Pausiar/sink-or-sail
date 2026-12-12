// Spawner de enemigos (PLAN.md M9.4): crea los enemigos de cada isla desde el `WorldSpec` al cargar el mundo y decide
// cuáles están despiertos: los que tienen un jugador a menos de `dormantM`, como mucho `maxActive` (los más cercanos
// primero). Los dormidos no se simulan (no gastan CPU). Puro.
import type { WorldSpec } from '../world/worldGen';
import type { IslandField } from '../world/islands';
import { sampleIslandHeight } from '../world/islands';
import { TUNING } from '../../shared/tuning';
import { dist2D, homeOf, makeEnemy, type Enemy } from './enemyCommon';
import type { NavGrid } from './islandNav';

type V2 = { x: number; z: number };

/** Crea los enemigos de todas las islas en sus puntos de origen (en el suelo transitable más cercano). */
export function createEnemies(
  world: WorldSpec,
  fields: readonly IslandField[],
  grids: (i: number) => NavGrid,
  nextId: () => number,
): Enemy[] {
  const out: Enemy[] = [];
  world.islands.forEach((isl, i) => {
    const field = fields[i]!;
    const heightAt = (x: number, z: number): number => sampleIslandHeight(field, x, z);
    for (const s of isl.spawns) {
      const hp = s.kind === 'serpent' ? TUNING.enemies.serpent.hp : TUNING.enemies.skeleton.hp;
      out.push(makeEnemy(nextId(), s.kind, i, homeOf(grids(i), s), hp, heightAt));
    }
  });
  return out;
}

/**
 * Enemigos despiertos este tick: los que están a menos de `dormantM` de algún jugador, sin pasar de `maxActive`
 * (los más cercanos primero; empate por id). Sin azar.
 */
export function awakeEnemies(enemies: readonly Enemy[], players: readonly V2[]): Enemy[] {
  const E = TUNING.enemies;
  if (players.length === 0) return [];
  const scored: { e: Enemy; d: number }[] = [];
  for (const e of enemies) {
    if (e.phase === 'dead' && e.recomposeS === null) continue;
    let d = Infinity;
    for (const p of players) d = Math.min(d, dist2D(e.pos, p));
    // Un esqueleto atraído por la gaita (M11.2) sigue activo aunque no haya jugador cerca.
    if (d <= E.dormantM || e.lure !== null) scored.push({ e, d });
  }
  scored.sort((a, b) => a.d - b.d || a.e.id - b.e.id);
  return scored.slice(0, E.maxActive).map((s) => s.e);
}
