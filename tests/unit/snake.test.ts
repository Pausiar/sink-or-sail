// Serpiente de isla (PLAN.md §2.6, M9.2): aggro a 6 m, 8 de daño cada 1,4 s a 1 m, la sartén aturde, no sale de la
// isla. Rejilla plana sintética: distancias exactas, sin relieve.
import { describe, expect, it } from 'vitest';
import { RngStreams } from '../../src/sim/core/rng';
import { DT } from '../../src/sim/core/clock';
import { applyDamage } from '../../src/sim/combat/damage';
import { weaponStats } from '../../src/sim/combat/weapons';
import { hitEnemy, makeEnemy, type Enemy, type EnemyCtx } from '../../src/sim/enemies/enemyCommon';
import { stepSnake } from '../../src/sim/enemies/snake';
import { NavBudget, type NavGrid } from '../../src/sim/enemies/islandNav';
import { TUNING } from '../../src/shared/tuning';

/** Rejilla plana y transitable de `n` x `n` celdas de `cell` m, centrada en el origen. */
function flatGrid(n: number, cell = 2): NavGrid {
  return { cell, x0: -((n - 1) * cell) / 2, z0: -((n - 1) * cell) / 2, nx: n, nz: n, walk: new Uint8Array(n * n).fill(1) };
}

const S = TUNING.enemies.serpent;
const flat = (): number => 0;

/** Serpiente en el origen y un jugador en (px, pz). Devuelve el contexto que se actualiza por tick. */
function setup(px: number, pz: number, grid = flatGrid(120)): { e: Enemy; ctx: EnemyCtx; setPlayer: (x: number, z: number) => void } {
  const e = makeEnemy(1, 'serpent', 0, { x: 0, z: 0 }, S.hp, flat);
  const ctx: EnemyCtx = { dt: DT, grid, budget: new NavBudget(), player: { x: px, z: pz }, heightAt: flat, canTeleport: false };
  return {
    e,
    ctx,
    setPlayer: (x, z) => {
      ctx.player = { x, z };
    },
  };
}

/** Pasos de la serpiente (un tick cada uno, presupuesto reiniciado). Devuelve los ticks en que muerde. */
function run(e: Enemy, ctx: EnemyCtx, ticks: number, before?: (t: number) => void): number[] {
  const bites: number[] = [];
  for (let t = 0; t < ticks; t++) {
    before?.(t);
    ctx.budget.reset();
    if (stepSnake(e, ctx).bite) bites.push(t);
  }
  return bites;
}

describe('serpiente: aggro y mordisco (M9.2)', () => {
  it('a 6 m del jugador pasa de escondida a persiguiendo', () => {
    const { e, ctx } = setup(6, 0);
    expect(e.phase).toBe('hidden');
    run(e, ctx, 1);
    expect(e.phase).toBe('aggro');
  });

  it('fuera de 7 m se queda escondida', () => {
    const { e, ctx } = setup(9, 0);
    run(e, ctx, 60);
    expect(e.phase).toBe('hidden');
  });

  it('a 1 m muerde 8 cada 1,4 s', () => {
    const { e, ctx } = setup(1, 0);
    const bites = run(e, ctx, Math.round(10 / DT));
    expect(bites.length).toBeGreaterThanOrEqual(6);
    const gaps = bites.slice(1).map((t, i) => t - (bites[i] as number));
    for (const g of gaps) expect(Math.abs(g * DT - S.biteIntervalS)).toBeLessThanOrEqual(DT);
    // El daño por mordisco es el de §2.6 (lo aplica el llamador, así que se comprueba el número y el conteo).
    expect(S.biteDmg).toBe(8);
    expect(bites.length * S.biteDmg).toBeGreaterThanOrEqual(48);
  });

  it('se lanza 2 m contra el jugador a 2 m y luego se recupera', () => {
    const { e, ctx } = setup(2, 0);
    run(e, ctx, 1);
    expect(e.lungeS).toBeGreaterThan(0);
    const x0 = e.pos.x;
    run(e, ctx, Math.round(S.lungeS / DT) + 1);
    expect(e.pos.x - x0).toBeGreaterThan(1.5);
    expect(e.lungeCdS).toBeGreaterThan(0);
  });
});

describe('serpiente: aturdimiento y origen (M9.2)', () => {
  it('la sartén la aturde 1,5 s y luego vuelve a perseguir', () => {
    const rng = new RngStreams(5).stream('combat');
    for (let i = 0; i < 20; i++) {
      const { e, ctx } = setup(3, 0);
      run(e, ctx, 1);
      const r = hitEnemy(e, weaponStats('pan'), { x: 1, z: 0 }, rng);
      expect(r.stunned).toBe(true);
      expect(e.phase).toBe('stunned');
      const ticks = Math.round(S.stunS / DT) + 1;
      // Mientras dura el aturdimiento no se mueve ni muerde.
      const x0 = e.pos.x;
      expect(run(e, ctx, ticks - 2)).toEqual([]);
      expect(e.pos.x).toBe(x0);
      run(e, ctx, 3);
      expect(e.phase).toBe('aggro');
    }
  });

  it('no sale de la isla: con el jugador fuera de la rejilla se queda en su borde', () => {
    const grid = flatGrid(20);
    const { e, ctx } = setup(0, 0, grid);
    const edge = (grid.nx - 1) * grid.cell / 2;
    ctx.player = { x: edge + 30, z: 0 };
    run(e, ctx, Math.round(20 / DT));
    expect(Math.abs(e.pos.x)).toBeLessThanOrEqual(edge + 1e-9);
    expect(Math.abs(e.pos.z)).toBeLessThanOrEqual(edge + 1e-9);
  });

  it('la sartén no aturde a un enemigo que no es aturdible (esqueleto)', () => {
    const sk = makeEnemy(2, 'skeleton', 0, { x: 0, z: 0 }, 45, flat);
    const rng = new RngStreams(5).stream('combat');
    const r = hitEnemy(sk, weaponStats('pan'), { x: 1, z: 0 }, rng);
    expect(r.stunned).toBe(false);
    expect(applyDamage(makeEnemy(3, 'skeleton', 0, { x: 0, z: 0 }, 45, flat), weaponStats('pan'), { x: 1, z: 0 }, rng).stunned).toBe(false);
  });
});
