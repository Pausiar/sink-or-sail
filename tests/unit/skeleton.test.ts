// Esqueleto (PLAN.md §2.6, M9.3): aviso de 0,6 s y 12 de daño al que se queda quieto; el que camina alejándose no es
// alcanzado (3,4 < 4,2 m/s); 4 golpes de remo (14) lo matan; la recomposición (30 %, 40 s, jugador a < 25 m).
import { describe, expect, it } from 'vitest';
import { RngStreams } from '../../src/sim/core/rng';
import { DT } from '../../src/sim/core/clock';
import { weaponStats } from '../../src/sim/combat/weapons';
import { hitEnemy, makeEnemy, type Enemy, type EnemyCtx } from '../../src/sim/enemies/enemyCommon';
import { stepSkeleton } from '../../src/sim/enemies/skeleton';
import { NavBudget, type NavGrid } from '../../src/sim/enemies/islandNav';
import { TUNING } from '../../src/shared/tuning';
const WALK_SPEED_CHECK = 4.2; // caminar del jugador (§2.5)

const K = TUNING.enemies.skeleton;
const flat = (): number => 0;

/** Rejilla plana y transitable de `n` x `n` celdas de 2 m, centrada en el origen. */
function flatGrid(n: number): NavGrid {
  return { cell: 2, x0: -((n - 1) * 2) / 2, z0: -((n - 1) * 2) / 2, nx: n, nz: n, walk: new Uint8Array(n * n).fill(1) };
}

/** Esqueleto en el origen y un jugador en (px, pz). Devuelve el contexto (el jugador se puede mover). */
function setup(px: number, pz: number): { e: Enemy; ctx: EnemyCtx } {
  const e = makeEnemy(1, 'skeleton', 0, { x: 0, z: 0 }, K.hp, flat);
  const ctx: EnemyCtx = { dt: DT, grid: flatGrid(400), budget: new NavBudget(), player: { x: px, z: pz }, heightAt: flat, canTeleport: false };
  return { e, ctx };
}

describe('esqueleto: aviso y golpe (M9.3)', () => {
  it('quieto a 1 m: el aviso dura 0,6 s y luego 12 de daño, cada golpe con su aviso', () => {
    const { e, ctx } = setup(1, 0);
    const windupStarts: number[] = [];
    const strikes: number[] = [];
    let wasWindup = false;
    for (let t = 0; t < Math.round(8 / DT); t++) {
      ctx.budget.reset();
      const r = stepSkeleton(e, ctx);
      if (e.phase === 'windup' && !wasWindup) windupStarts.push(t);
      wasWindup = e.phase === 'windup';
      if (r.strike) strikes.push(t);
    }
    expect(strikes.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < strikes.length; i++) {
      // Cada golpe sale 0,6 s después de empezar su aviso.
      expect(Math.abs((strikes[i] as number) - (windupStarts[i] as number) - Math.round(K.windupS / DT))).toBeLessThanOrEqual(1);
    }
    expect(K.hitDmg).toBe(12);
    expect(strikes.length * K.hitDmg).toBeGreaterThanOrEqual(36);
  });

  it('el que camina alejándose a 4,2 m/s no es alcanzado', () => {
    const { e, ctx } = setup(0, 0);
    // El jugador empieza a 1 m por delante del esqueleto y se aleja en +x.
    ctx.player = { x: 1, z: 0 };
    let strikes = 0;
    for (let t = 0; t < Math.round(10 / DT); t++) {
      ctx.budget.reset();
      (ctx.player as { x: number }).x += 4.2 * DT;
      if (stepSkeleton(e, ctx).strike) strikes += 1;
    }
    expect(strikes).toBe(0);
    expect(K.speedMs).toBeLessThan(4.2);
    expect(WALK_SPEED_CHECK).toBe(4.2);
  });

  it('se queda en fase idle hasta que el jugador entra en 18 m', () => {
    const { e, ctx } = setup(30, 0);
    ctx.budget.reset();
    stepSkeleton(e, ctx);
    expect(e.phase).toBe('idle');
    ctx.player = { x: 15, z: 0 };
    ctx.budget.reset();
    stepSkeleton(e, ctx);
    expect(e.phase).toBe('aggro');
  });
});

describe('esqueleto: daño, muerte y recomposición (M9.3)', () => {
  it('4 golpes de remo (14) lo matan: 45 → 31 → 17 → 3 → 0', () => {
    const e = makeEnemy(1, 'skeleton', 0, { x: 0, z: 0 }, K.hp, flat);
    const rng = new RngStreams(9).stream('enemies');
    const hp: number[] = [];
    for (let i = 0; i < 4; i++) {
      hitEnemy(e, weaponStats('oar'), { x: 1, z: 0 }, rng);
      hp.push(e.health);
    }
    expect(hp).toEqual([31, 17, 3, 0]);
    expect(e.phase).toBe('dead');
  });

  it('muerto con el jugador cerca se recompone a los 40 s, y lejos no', () => {
    // Busca una semilla cuya tirada de recomposición (30 %) acierte, con el mismo flujo de 'enemies' de la sim.
    let seed = 1;
    let e = makeEnemy(1, 'skeleton', 0, { x: 0, z: 0 }, K.hp, flat);
    for (;;) {
      e = makeEnemy(1, 'skeleton', 0, { x: 0, z: 0 }, K.hp, flat);
      const rng = new RngStreams(seed).stream('enemies');
      for (let i = 0; i < 4; i++) hitEnemy(e, weaponStats('oar'), { x: 1, z: 0 }, rng);
      if (e.recomposeS !== null) break;
      seed += 1;
    }
    expect(e.recomposeS).toBe(K.recomposeS);
    const near = { e, ctx: { dt: DT, grid: flatGrid(200), budget: new NavBudget(), player: { x: 5, z: 0 }, heightAt: flat, canTeleport: false } as EnemyCtx };
    let recomposed = false;
    for (let t = 0; t < Math.round((K.recomposeS + 1) / DT); t++) {
      near.ctx.budget.reset();
      if (stepSkeleton(near.e, near.ctx).recomposed) recomposed = true;
    }
    expect(recomposed).toBe(true);
    expect(near.e.health).toBe(K.hp);
    // Revivido con el jugador a 5 m: vuelve a estar vivo y persigue.
    expect(near.e.phase).not.toBe('dead');

    // Mismo esqueleto muerto, jugador a 30 m: no se recompone.
    const far = { e: { ...e, pos: { x: 0, y: 0, z: 0 } } as Enemy, ctx: { dt: DT, grid: flatGrid(200), budget: new NavBudget(), player: { x: 30, z: 0 }, heightAt: flat, canTeleport: false } as EnemyCtx };
    far.e.recomposeS = K.recomposeS;
    far.e.phase = 'dead';
    let farRecomposed = false;
    for (let t = 0; t < Math.round((K.recomposeS + 1) / DT); t++) {
      far.ctx.budget.reset();
      if (stepSkeleton(far.e, far.ctx).recomposed) farRecomposed = true;
    }
    expect(farRecomposed).toBe(false);
    expect(far.e.phase).toBe('dead');
  });
});
