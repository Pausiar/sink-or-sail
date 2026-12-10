import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DECK_LAYOUT, DeckWorld } from '../../src/sim/physics/deckWorld';
import { initRapier } from '../../src/sim/physics/physicsWorld';
import { PlayerSystem, localGravity } from '../../src/sim/player/playerSystem';
import { emptyInputFrame, type PlayerInputFrame, ScriptedInput } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import type { PlayerState } from '../../src/sim/core/state';
import { Simulation } from '../../src/sim/simulation';
import { SHIP_SHAPE, waterlineHalfBeamAt } from '../../src/sim/ship/shipShape';
import { DT } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';
import { WAVE_SCALE } from '../../src/shared/waves';

/** Gravedad local con el barco quieto y derecho. */
const STILL = { x: 0, y: TUNING.gravityY, z: 0 };
const HALF_LEN = SHIP_SHAPE.lengthM / 2;
const RADIUS = TUNING.player.capsuleRadiusM;

/** Ticks para `seconds` de sim. */
function ticks(seconds: number): number {
  return Math.round(seconds / DT);
}

/** Avanza `n` ticks al jugador con la misma entrada, sin gravedad distinta de STILL. */
function drive(ps: PlayerSystem, p: PlayerState, n: number, input: Partial<PlayerInputFrame>, gravity = STILL): void {
  const frame = { ...emptyInputFrame(), ...input };
  for (let i = 0; i < n; i++) ps.step(p, frame, gravity);
}

/**
 * Holgura (m) entre la cápsula en (x, z) y la cara interior de la barandilla de banda más cercana, menos el radio.
 * Negativa = atravesada. La cara se toma como la construye deckWorld: poligonal por tramos de 1 m (RAIL_SEGMENTS).
 */
function gapToRailM(x: number, z: number): number {
  const segments = 14;
  const step = (2 * HALF_LEN) / segments;
  let best = Infinity;
  for (const sx of [-1, 1]) {
    for (let k = 0; k < segments; k++) {
      const z0 = -HALF_LEN + k * step;
      const z1 = z0 + step;
      const a: [number, number] = [sx * Math.max(0, waterlineHalfBeamAt(z0) - DECK_LAYOUT.railThicknessM), z0];
      const b: [number, number] = [sx * Math.max(0, waterlineHalfBeamAt(z1) - DECK_LAYOUT.railThicknessM), z1];
      best = Math.min(best, distToSegment(x, z, a, b));
    }
  }
  return best - RADIUS;
}

/** Distancia de (x, z) al segmento a-b en el plano. */
function distToSegment(x: number, z: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(a[0] + t * dx - x, a[1] + t * dz - z);
}

/** true si la cápsula (pies p) cabe dentro del casco de cubierta con margen r. */
function insideDeckOutline(x: number, z: number): boolean {
  return Math.abs(x) <= waterlineHalfBeamAt(z) - RADIUS + 1e-3 && Math.abs(z) <= HALF_LEN;
}

describe('localGravity (PLAN.md §1.7)', () => {
  it('sin barco o con barco derecho la gravedad local es la de mundo', () => {
    expect(localGravity(null)).toEqual({ x: 0, y: TUNING.gravityY, z: 0 });
    expect(localGravity({ x: 0, y: 0, z: 0, w: 1 })).toEqual({ x: 0, y: TUNING.gravityY, z: 0 });
  });

  it('con escora de 30° la gravedad local tiene componente lateral y el módulo es 9,81', () => {
    const a = (30 * Math.PI) / 180;
    const g = localGravity({ x: 0, y: 0, z: Math.sin(a / 2), w: Math.cos(a / 2) });
    expect(Math.hypot(g.x, g.y, g.z)).toBeCloseTo(9.81, 6);
    expect(Math.abs(g.x)).toBeCloseTo(9.81 * Math.sin(a), 6);
  });
});

describe('PlayerSystem en cubierta con barco quieto (M4.2)', () => {
  // Un mundo nuevo por test: los personajes de un test no deben quedar como colisores en el siguiente.
  let deck: DeckWorld;

  beforeEach(async () => {
    await initRapier();
    deck = DeckWorld.create();
  });

  afterEach(() => {
    deck.dispose();
  });

  it('el jugador aparece en cubierta en spawnLocal y con la cubierta a sus pies', () => {
    const ps = new PlayerSystem(deck);
    const p = ps.spawnOnDeck(0);
    expect(p.frame).toBe('deck');
    expect(p.localPos.x).toBeCloseTo(TUNING.player.spawnLocal.x, 9);
    expect(p.localPos.z).toBeCloseTo(TUNING.player.spawnLocal.z, 9);
    expect(p.localPos.y).toBeCloseTo(SHIP_SHAPE.deckY, 9);
    drive(ps, p, 2, {}); // un par de ticks para que el suelo quede fijado
    expect(p.grounded).toBe(true);
    expect(p.localPos.y).toBeCloseTo(SHIP_SHAPE.deckY, 3);
  });

  // Errata aceptada (coordinador): 4,2 m/s durante 5 s dan 21 m, pero el barco mide 14 m. El criterio válido es
  // recorrer lo que permite la cubierta hasta la barandilla de proa sin atravesarla.
  it('caminar 5 s hacia proa se para en la barandilla de proa sin atravesarla', () => {
    const ps = new PlayerSystem(deck);
    const p = ps.spawnOnDeck(0);
    const z0 = p.localPos.z;
    drive(ps, p, ticks(5), { moveZ: 1 });
    const traveled = p.localPos.z - z0;
    // Sigue parado diez ticks seguidos: está contra la barandilla.
    const before = p.localPos.z;
    drive(ps, p, 10, { moveZ: 1 });
    const stopped = Math.abs(p.localPos.z - before) < 1e-3;
    // Holgura (m) entre la cápsula y la cara interior de la barandilla más cercana. Negativa = atravesada.
    const gap = gapToRailM(p.localPos.x, p.localPos.z);
    console.info(
      `walk5s: traveled=${traveled.toFixed(3)}m stopped=${stopped} gapToRail=${gap.toFixed(4)}m z=${p.localPos.z.toFixed(3)} x=${p.localPos.x.toFixed(3)}`,
    );
    // Avanza hacia proa y el primer contacto es la barandilla: recorre algo, y luego queda parado.
    expect(traveled).toBeGreaterThan(5);
    expect(stopped).toBe(true);
    expect(gap).toBeGreaterThan(-1e-3);
    // Pegada a la barandilla: la holgura es el offset del controlador (0,02 m), su margen contra superficies.
    expect(gap).toBeLessThanOrEqual(TUNING.player.characterOffsetM + 1e-3);
    expect(insideDeckOutline(p.localPos.x, p.localPos.z)).toBe(true);
    expect(p.localPos.y - SHIP_SHAPE.deckY).toBeGreaterThanOrEqual(-1e-3);
    expect(p.localPos.y - SHIP_SHAPE.deckY).toBeLessThanOrEqual(TUNING.player.characterOffsetM + 1e-3);
  });

  it('la velocidad de caminar en cubierta es 4,2 m/s', () => {
    const ps = new PlayerSystem(deck);
    const p = ps.spawnOnDeck(0);
    const z0 = p.localPos.z;
    drive(ps, p, ticks(1), { moveZ: 1 });
    // Medido: 4,1923 m en 1 s. Pierde ~0,008 m en la costura entre losas de cubierta (z ≈ -3,07): tolerancia 0,01 m.
    expect(Math.abs(p.localPos.z - z0 - TUNING.player.walkSpeedMs)).toBeLessThan(0.01);
  });

  it('el movimiento sigue el yaw: con yaw de -90° W avanza hacia -x sin desviarse', () => {
    const ps = new PlayerSystem(deck);
    const p = ps.spawnOnDeck(0);
    p.yaw = -Math.PI / 2;
    const x0 = p.localPos.x;
    const z0 = p.localPos.z;
    // 0,5 s a 4,2 m/s = 2,1 m; hay 2,5 m libres hasta la barandilla de babor en z = -4.
    drive(ps, p, ticks(0.5), { moveZ: 1 });
    expect(p.localPos.x - x0).toBeCloseTo(-2.1, 1);
    expect(Math.abs(p.localPos.z - z0)).toBeLessThan(0.01);
  });

  it('el salto llega a 1,1 m y vuelve al suelo', () => {
    const ps = new PlayerSystem(deck);
    const p = ps.spawnOnDeck(0);
    drive(ps, p, 2, {}); // fija el suelo
    const y0 = p.localPos.y;
    let apex = y0;
    drive(ps, p, 1, { jump: true });
    for (let i = 0; i < ticks(1.5); i++) {
      ps.step(p, emptyInputFrame(), STILL);
      apex = Math.max(apex, p.localPos.y);
    }
    expect(apex - y0).toBeCloseTo(TUNING.player.jumpHeightM, 1);
    expect(p.grounded).toBe(true);
    // Al aterrizar el controlador deja los pies a su offset (0,02 m) sobre el suelo, no sobre él.
    expect(p.localPos.y - y0).toBeGreaterThanOrEqual(-1e-3);
    expect(p.localPos.y - y0).toBeLessThanOrEqual(TUNING.player.characterOffsetM + 1e-3);
  });

  it('bajar por la escalera a la bodega con W tarda como mucho 4 s', () => {
    const ps = new PlayerSystem(deck);
    const p = ps.spawnOnDeck(0);
    // Se coloca frente a la escotilla: 1 m de desplazamiento lateral a 4,2 m/s.
    drive(ps, p, ticks(1 / TUNING.player.walkSpeedMs), { moveX: -1 });
    expect(Math.abs(p.localPos.x)).toBeLessThan(0.1);
    // W = proa (+z) en yaw 0. Se cronometra desde la pulsación hasta estar en el suelo de la bodega.
    // Suelo de la bodega: y = floorY con el offset del controlador (0,02 m) sobre él.
    const floorY = DECK_LAYOUT.holdFloorY;
    const arrived = floorY + TUNING.player.characterOffsetM + 1e-3;
    let tickCount = 0;
    while (p.localPos.y > arrived && tickCount < ticks(4)) {
      ps.step(p, { ...emptyInputFrame(), moveZ: 1 }, STILL);
      tickCount++;
    }
    const seconds = tickCount * DT;
    expect(p.localPos.y).toBeLessThanOrEqual(arrived);
    expect(p.localPos.y).toBeGreaterThanOrEqual(floorY - 1e-3);
    expect(p.localPos.z).toBeGreaterThan(DECK_LAYOUT.hatchZFromM);
    expect(seconds).toBeLessThanOrEqual(4);
  });
});

describe('Simulation con jugador a pie (M4.2)', () => {
  /** Sin entrada: el jugador queda quieto en cubierta. */
  const idle = (): PlayerSlot => ({
    id: 0,
    entityId: 100,
    inputSource: new ScriptedInput({}),
    cosmetics: [],
    isLocal: true,
  });

  it('tormenta 120 s quieto: el jugador no sale del barco ni atraviesa el suelo', async () => {
    const sim = await Simulation.create(11);
    sim.setWeather(WAVE_SCALE.storm, TUNING.waves.startWindDirRad);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    sim.addPlayer(idle());
    let minY = Infinity;
    let maxY = -Infinity;
    let maxHeelDeg = 0;
    let outside = 0;
    let airborneTicks = 0;
    const total = ticks(120);
    for (let t = 0; t < total; t++) {
      sim.step(new Map());
      const p = sim.getState().players.find((q) => q.id === 0)!;
      const ship = sim.getState().ship!;
      const g = localGravity(ship.quat);
      maxHeelDeg = Math.max(maxHeelDeg, (Math.atan2(Math.hypot(g.x, g.z), -g.y) * 180) / Math.PI);
      minY = Math.min(minY, p.localPos.y);
      maxY = Math.max(maxY, p.localPos.y);
      if (!p.grounded) airborneTicks++;
      const { x, y, z } = p.localPos;
      // Dentro del volumen del casco (cubierta) o de la bodega.
      const inHold =
        Math.abs(x) < DECK_LAYOUT.holdHalfWidthM && z > -DECK_LAYOUT.holdHalfLengthM && z < DECK_LAYOUT.holdHalfLengthM;
      const onDeck = y > SHIP_SHAPE.deckY - 0.01 && insideDeckOutline(x, z);
      if (!(onDeck || (inHold && y >= DECK_LAYOUT.holdFloorY - 0.01))) outside++;
      expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
    }
    // Medidas para el informe (no son criterios): escora máxima, altura mínima y máxima, ticks en el aire.
    console.info(
      `storm120: maxHeel=${maxHeelDeg.toFixed(2)}deg minY=${minY.toFixed(4)} maxY=${maxY.toFixed(4)} airborneTicks=${airborneTicks} outside=${outside}`,
    );
    expect(outside).toBe(0);
    expect(minY).toBeGreaterThan(DECK_LAYOUT.holdFloorY - 0.01);
    expect(maxY).toBeLessThan(SHIP_SHAPE.deckY + 0.5);
  }, 120000);

  it('misma semilla y mismas entradas dan el mismo hash con el jugador a pie', async () => {
    const run = async (): Promise<number> => {
      const sim = await Simulation.create(5);
      sim.setWeather(WAVE_SCALE.clear, 0);
      sim.spawnShip({ keelYM: -TUNING.ship.draftM });
      sim.addPlayer(idle());
      for (let t = 0; t < 600; t++) {
        const f = { ...emptyInputFrame(), moveZ: t < 300 ? 1 : 0, jump: t === 100, lookYawDelta: 0.001 };
        sim.step(new Map([[0, f]]));
      }
      return sim.hash();
    };
    expect(await run()).toBe(await run());
  });
});
