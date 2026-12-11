// Navegación de enemigos por isla (PLAN.md M9.1): caminos desde cada spawn al desembarco en 20 semillas, A* válido,
// presupuesto de búsquedas por tick y ningún atasco de más de 4 s persiguiendo a un jugador scripted (5 min).
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../../src/sim/world/worldGen';
import { buildIslandField } from '../../src/sim/world/islands';
import { RngStreams } from '../../src/sim/core/rng';
import {
  buildNavGrid,
  findPath,
  isWalkable,
  NavAgent,
  NavBudget,
  cellOf,
  nearestWalkable,
  type NavGrid,
} from '../../src/sim/enemies/islandNav';
import { DT } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';

/** Rejilla de la isla `index` de la semilla. */
function gridOf(seed: number, index: number): { grid: NavGrid; island: ReturnType<typeof generateWorld>['islands'][number] } {
  const world = generateWorld(seed);
  const island = world.islands[index]!;
  return { grid: buildNavGrid(buildIslandField(island)), island };
}

describe('caminos al desembarco (M9.1)', () => {
  it('en 20 semillas, desde cada spawn existe camino al desembarco de su isla', () => {
    const missing: string[] = [];
    let spawns = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const world = generateWorld(seed);
      for (const island of world.islands) {
        const grid = buildNavGrid(buildIslandField(island));
        const landing = nearestWalkable(grid, island.landing.x, island.landing.z);
        if (!landing) {
          missing.push(`semilla ${seed} isla ${island.id}: sin punto transitable en el desembarco`);
          continue;
        }
        for (const s of island.spawns) {
          spawns += 1;
          const from = nearestWalkable(grid, s.x, s.z);
          if (!from || !findPath(grid, from, landing)) {
            missing.push(`semilla ${seed} isla ${island.id} spawn (${s.x.toFixed(0)}, ${s.z.toFixed(0)})`);
          }
        }
      }
    }
    expect(spawns).toBeGreaterThan(100);
    expect(missing).toEqual([]);
  });

  it('el camino es de celdas contiguas (8 vecinos) y solo pisa celdas transitables', () => {
    const { grid, island } = gridOf(3, 0);
    const landing = nearestWalkable(grid, island.landing.x, island.landing.z)!;
    const start = nearestWalkable(grid, island.x, island.z)!;
    const path = findPath(grid, start, landing);
    expect(path).not.toBeNull();
    let prev = start;
    for (const p of path!) {
      const c = cellOf(grid, p.x, p.z);
      expect(isWalkable(grid, c.i, c.j)).toBe(true);
      expect(Math.abs(p.x - prev.x)).toBeLessThanOrEqual(grid.cell + 1e-9);
      expect(Math.abs(p.z - prev.z)).toBeLessThanOrEqual(grid.cell + 1e-9);
      prev = p;
    }
  });

  it('las celdas con pendiente o altura fuera de rango no son transitables', () => {
    const { grid } = gridOf(3, 0);
    const walkable = grid.walk.reduce((a, b) => a + b, 0);
    expect(walkable).toBeGreaterThan(0);
    expect(walkable).toBeLessThan(grid.walk.length);
  });
});

describe('presupuesto de búsquedas (M9.1)', () => {
  it('dos búsquedas por tick y luego se niegan hasta el siguiente reinicio', () => {
    const b = new NavBudget();
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
    b.reset();
    expect(b.take()).toBe(true);
  });

  it('el presupuesto por tick se respeta aunque haya muchos agentes', () => {
    const { grid, island } = gridOf(3, 0);
    const budget = new NavBudget();
    const agents = Array.from({ length: 10 }, () => new NavAgent());
    const start = nearestWalkable(grid, island.x, island.z)!;
    const goal = nearestWalkable(grid, island.landing.x, island.landing.z)!;
    budget.reset();
    for (const a of agents) a.update(DT, grid, start, goal, 3.4, budget, false);
    // Dos búsquedas por tick: exactamente dos agentes tienen ruta; los demás esperan al siguiente tick.
    expect(agents.filter((a) => a.hasPath).length).toBe(2);
    expect(budget.take()).toBe(false);
  });
});

/**
 * Persecución con un jugador scripted: camina a 4,2 m/s hacia puntos transitables al azar (semilla fija) y el
 * esqueleto (3,4 m/s) lo sigue. Devuelve la racha más larga (s) en que el esqueleto quiso avanzar y no se movió
 * lo mínimo en la ventana de atasco.
 */
function longestStuckS(seed: number, islandIndex: number, totalS: number): number {
  const { grid, island } = gridOf(seed, islandIndex);
  const rng = new RngStreams(seed).stream('navtest');
  const cells: { x: number; z: number }[] = [];
  for (let i = 0; i < grid.nx; i++) {
    for (let j = 0; j < grid.nz; j++) if (grid.walk[i * grid.nz + j]) cells.push({ x: grid.x0 + i * grid.cell, z: grid.z0 + j * grid.cell });
  }
  const budget = new NavBudget();
  const agent = new NavAgent();
  let player = nearestWalkable(grid, island.x, island.z)!;
  let target = cells[rng.int(0, cells.length - 1)]!;
  let sk = nearestWalkable(grid, island.landing.x, island.landing.z)!;
  const E = TUNING.enemies;
  const winTicks = Math.round(E.stuckWindowS / DT);
  let winStart = { ...sk };
  let winLeft = winTicks;
  let run = 0;
  let worst = 0;
  const ticks = Math.round(totalS / DT);
  const PLAYER_SPEED = 4.2;
  for (let t = 0; t < ticks; t++) {
    // Jugador: hacia su objetivo; al llegar (o si se queda sin avance) elige otro punto transitable.
    const dxp = target.x - player.x;
    const dzp = target.z - player.z;
    const dp = Math.hypot(dxp, dzp);
    if (dp < 1) target = cells[rng.int(0, cells.length - 1)]!;
    else {
      const step = Math.min(dp, PLAYER_SPEED * DT);
      const nx = player.x + (dxp / dp) * step;
      const nz = player.z + (dzp / dp) * step;
      const c = cellOf(grid, nx, nz);
      if (isWalkable(grid, c.i, c.j)) player = { x: nx, z: nz };
      else target = cells[rng.int(0, cells.length - 1)]!;
    }
    // Esqueleto: sigue al jugador con la navegación.
    const s = agent.update(DT, grid, sk, player, E.skeleton.speedMs, budget, false);
    budget.reset();
    const c = cellOf(grid, sk.x + s.vx * DT, sk.z + s.vz * DT);
    if (isWalkable(grid, c.i, c.j)) sk = { x: sk.x + s.vx * DT, z: sk.z + s.vz * DT };
    // Ventana de atasco: quería moverse (lejos del jugador) y no avanzó lo mínimo.
    winLeft -= 1;
    if (winLeft === 0) {
      const wanted = Math.hypot(sk.x - player.x, sk.z - player.z) > 2;
      const moved = Math.hypot(sk.x - winStart.x, sk.z - winStart.z);
      if (wanted && moved < E.stuckMinMoveM) run += E.stuckWindowS;
      else run = 0;
      worst = Math.max(worst, run);
      winStart = { ...sk };
      winLeft = winTicks;
    }
  }
  return worst;
}

describe('recuperación de atascos (M9.1)', () => {
  it('sin ruta y con una pared por delante, el agente escala: paso lateral, replanificación y teletransporte', () => {
    // Pared de una columna de celdas que cruza toda la rejilla: no hay ruta, el agente empuja contra ella.
    const n = 40;
    const grid: NavGrid = { cell: 2, x0: -40, z0: -40, nx: n, nz: n, walk: new Uint8Array(n * n).fill(1) };
    for (let j = 0; j < n; j++) grid.walk[20 * n + j] = 0;
    const budget = new NavBudget();
    const agent = new NavAgent();
    let pos = { x: -20, z: 0 };
    const goal = { x: 20, z: 0 };
    let teleports = 0;
    for (let t = 0; t < Math.round(25 / DT); t++) {
      budget.reset();
      const s = agent.update(DT, grid, pos, goal, 3.4, budget, true);
      if (s.teleport) {
        teleports += 1;
        pos = { ...s.teleport };
      } else {
        const nx = pos.x + s.vx * DT;
        const nz = pos.z + s.vz * DT;
        const c = cellOf(grid, nx, nz);
        if (isWalkable(grid, c.i, c.j)) pos = { x: nx, z: nz };
      }
    }
    expect(agent.recoveries).toBeGreaterThanOrEqual(3);
    expect(teleports).toBeGreaterThanOrEqual(1);
  });
});

describe('atascos (M9.1)', () => {
  it('ningún esqueleto pasa más de 4 s atascado en 5 min persiguiendo a un jugador scripted', () => {
    const worst: number[] = [];
    for (const seed of [1, 2, 3]) {
      for (const idx of [0, 2]) worst.push(longestStuckS(seed, idx, 300));
    }
    expect(Math.max(...worst)).toBeLessThanOrEqual(4);
  });
});
