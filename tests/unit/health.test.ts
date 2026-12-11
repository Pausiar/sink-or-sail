// Salud del jugador y spawner (PLAN.md §2.5 y M9.4): K.O. y reaparición en cubierta a los 8 s con 50 HP, regeneración
// tras 8 s sin daño, enemigos dormidos a más de 120 m, presupuesto de activos y coste de los dormidos.
import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import type { PlayerState } from '../../src/sim/core/state';
import { hurtPlayer, stepHealth } from '../../src/sim/player/health';
import { awakeEnemies, createEnemies } from '../../src/sim/enemies/spawner';
import { makeEnemy } from '../../src/sim/enemies/enemyCommon';
import { buildNavGrid, nearestWalkable } from '../../src/sim/enemies/islandNav';
import { generateWorld } from '../../src/sim/world/worldGen';
import { buildIslandField, sampleIslandHeight } from '../../src/sim/world/islands';
import { DT } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';

const P = TUNING.player;
const flat = (): number => 0;
const ticks = (s: number): number => Math.round(s / DT);

/** Jugador de prueba con la salud del estado de la sim. */
function player(health: number = P.healthMax): PlayerState {
  return { health, sinceHurtS: 0, koS: 0 } as unknown as PlayerState;
}

describe('salud del jugador (M9.4)', () => {
  it('el daño resta vida y reinicia el contador de regeneración', () => {
    const p = player();
    const r = hurtPlayer(p, 8);
    expect(r).toEqual({ ko: false, dealt: 8 });
    expect(p.health).toBe(92);
    expect(p.sinceHurtS).toBe(0);
  });

  it('regenera 1 HP/s tras 8 s sin daño, y no pasa de 100', () => {
    const p = player(50);
    for (let t = 0; t < ticks(7.9); t++) stepHealth(p, DT);
    expect(p.health).toBe(50);
    for (let t = 0; t < ticks(3); t++) stepHealth(p, DT);
    // Han pasado 10,9 s: la regeneración empieza a los 8 s y dura 2,9 s a 1 HP/s, así que 52,9 HP.
    expect(p.health).toBeCloseTo(52.9, 1);
    const full = player(99.9);
    for (let t = 0; t < ticks(10); t++) stepHealth(full, DT);
    expect(full.health).toBe(P.healthMax);
  });

  it('a 0 HP cae en K.O. 8 s y no recibe más daño durante el K.O.', () => {
    const p = player(10);
    const r = hurtPlayer(p, 12);
    expect(r.ko).toBe(true);
    expect(p.health).toBe(0);
    expect(p.koS).toBe(P.koS);
    expect(hurtPlayer(p, 12).dealt).toBe(0);
    let respawn = false;
    for (let t = 0; t < ticks(P.koS - 0.1); t++) if (stepHealth(p, DT).respawn) respawn = true;
    expect(respawn).toBe(false);
    for (let t = 0; t < ticks(0.2); t++) if (stepHealth(p, DT).respawn) respawn = true;
    expect(respawn).toBe(true);
  });
});

describe('K.O. y reaparición en la sim (M9.4)', () => {
  it('K.O. → reaparece en cubierta a los 8 s con 50 HP', async () => {
    const sim = await Simulation.create(3);
    sim.setWeather(0, 0);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    sim.setWind(0, 0);
    sim.addPlayer({ id: 0, entityId: 100, inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true } satisfies PlayerSlot);
    const p = sim.getState().players[0]!;
    p.frame = 'world';
    p.worldPos = { x: 5000, y: 0, z: 5000 };
    hurtPlayer(p, 100);
    expect(p.koS).toBeGreaterThan(0);
    for (let t = 0; t < ticks(P.koS) - 2; t++) sim.step(new Map([[0, emptyInputFrame()]]));
    expect(sim.getState().players[0]!.frame).toBe('world');
    for (let t = 0; t < ticks(2) + 10; t++) sim.step(new Map([[0, emptyInputFrame()]]));
    const after = sim.getState().players[0]!;
    expect(after.frame).toBe('deck');
    expect(after.localPos.y).toBeCloseTo(SHIP_SHAPE.deckY, 3);
    expect(after.health).toBe(P.respawnHp);
    expect(after.koS).toBe(0);
    const events = sim.drainEvents();
    // El K.O. se produjo fuera de la sim (hurtPlayer directo), así que solo se espera el evento de reaparición.
    expect(events.some((e) => e.type === 'PlayerRespawn')).toBe(true);
    sim.dispose();
  });
});

describe('spawner de enemigos (M9.4)', () => {
  it('crea un enemigo por cada spawn del mundo, en el suelo transitable de su isla', () => {
    const world = generateWorld(3);
    const fields = world.islands.map((isl) => buildIslandField(isl));
    const grids = fields.map((f) => buildNavGrid(f));
    let id = 1;
    const enemies = createEnemies(world, fields, (i) => grids[i]!, () => id++);
    const spawns = world.islands.reduce((a, isl) => a + isl.spawns.length, 0);
    expect(enemies).toHaveLength(spawns);
    expect(new Set(enemies.map((e) => e.id)).size).toBe(spawns);
    for (const e of enemies) {
      expect(e.islandIndex).toBeGreaterThanOrEqual(0);
      expect(e.phase === 'hidden' || e.phase === 'idle').toBe(true);
    }
  });

  it('con el jugador a más de 120 m todos duermen; a menos, despiertan los 40 más cercanos', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      makeEnemy(i + 1, 'skeleton', 0, { x: i * 0.5, z: 0 }, 45, flat),
    );
    expect(awakeEnemies(many, [{ x: 0, z: 500 }])).toEqual([]);
    const near = awakeEnemies(many, [{ x: 0, z: 10 }]);
    expect(near).toHaveLength(TUNING.enemies.maxActive);
    expect(near[0]!.id).toBe(1);
  });

  it('con 40 enemigos dormidos, el coste de decidir quién duerme es < 0,1 ms por tick', () => {
    const sleepers = Array.from({ length: 40 }, (_, i) => makeEnemy(i + 1, 'serpent', 0, { x: i, z: 0 }, 20, flat));
    const far = [{ x: 0, z: 1000 }];
    const N = 2000;
    const t0 = performance.now();
    let n = 0;
    for (let i = 0; i < N; i++) n += awakeEnemies(sleepers, far).length;
    const perTickMs = (performance.now() - t0) / N;
    expect(n).toBe(0);
    expect(perTickMs).toBeLessThan(0.1);
  });
});

describe('enemigos en la sim (M9.4)', () => {
  it('dispose() suelta los enemigos y los restos (sin mundo Rapier propio)', async () => {
    const sim = await Simulation.create(3);
    const st = sim.getState();
    expect(st.enemies.length).toBeGreaterThan(0);
    sim.dispose();
    expect(sim.isDisposed()).toBe(true);
    expect(st.enemies).toHaveLength(0);
    expect(st.debris).toHaveLength(0);
  });

  it('un jugador en el mundo junto a una serpiente recibe PlayerHit por la sim', async () => {
    const seed = 3;
    const world = generateWorld(seed);
    const isl = world.islands.find((i) => i.spawns.some((s) => s.kind === 'serpent'))!;
    const sp = isl.spawns.find((s) => s.kind === 'serpent')!;
    const field = buildIslandField(isl);
    const grid = buildNavGrid(field);
    const feet = nearestWalkableOf(grid, sp.x + 1, sp.z);
    const sim = await Simulation.create(seed);
    sim.setWeather(0, 0);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    sim.setWind(0, 0);
    sim.addPlayer({ id: 0, entityId: 100, inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true } satisfies PlayerSlot);
    sim.placePlayer(0, { frame: 'world', feet: { x: feet.x, y: sampleIslandHeight(field, feet.x, feet.z), z: feet.z }, yaw: 0, pitch: 0 });
    let hits = 0;
    let health: number = P.healthMax;
    for (let t = 0; t < ticks(12); t++) {
      sim.step(new Map([[0, emptyInputFrame()]]));
      for (const e of sim.drainEvents()) if (e.type === 'PlayerHit') hits += 1;
      health = sim.getState().players[0]!.health;
    }
    expect(hits).toBeGreaterThanOrEqual(3);
    expect(health).toBeLessThan(P.healthMax);
    sim.dispose();
  });
});

/** Punto transitable más cercano (importado aquí para no ensuciar el encabezado). */
function nearestWalkableOf(grid: ReturnType<typeof buildNavGrid>, x: number, z: number): { x: number; z: number } {
  return nearestWalkable(grid, x, z)!;
}
