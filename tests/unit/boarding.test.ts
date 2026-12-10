import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import type { ShipPose } from '../../src/sim/core/state';
import {
  deckToSea,
  isOffDeck,
  ladderRoute,
  seaToDeck,
  shipToWorld,
  worldToShip,
} from '../../src/sim/player/boarding';
import { isSwimming, swimFeetTargetY } from '../../src/sim/player/swim';
import { SHIP_SHAPE, isInsideHull } from '../../src/sim/ship/shipShape';
import { rotateByQuat, type Vec3 } from '../../src/sim/physics/buoyancy';
import { TUNING } from '../../src/shared/tuning';
import { wrapAngle } from '../../src/shared/math';

// Transferencia entre cubierta y mar, nado y escala de popa (PLAN.md §1.7, §2.5 y M4.5).
// Todo con la sim completa (Rapier): el barco está en calma (olas a cero) y sin viento.

const P = TUNING.player;
const DEG = Math.PI / 180;
/** Tope de la transferencia: ninguna posición mundial de los pies salta más de esto en un tick (m). */
const MAX_TRANSFER_JUMP_M = 0.5;
/** Ruta de la escala: el nadador rodea la popa por fuera del casco hasta el pie de la escala. */
const SWIM_OUTSIDE_X_M = 2.6;

/** Punto de mundo (m). */
type World = Vec3;

/** Pies del jugador 0 en coordenadas del mundo, sea cual sea su frame. */
function feetWorld(sim: Simulation): World {
  const s = sim.getState();
  const p = s.players[0]!;
  return p.frame === 'deck' ? shipToWorld(s.ship!, p.localPos) : { ...p.worldPos };
}

function dist(a: World, b: World): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Resultado de un tick: cambio de frame (si lo hubo), salto de la posición mundial de los pies (m) y su parte horizontal. */
interface TickResult {
  readonly transfer: string | null;
  readonly jumpM: number;
  readonly horizontalM: number;
}

/** Avanza un tick con la entrada dada y mide el salto mundial de los pies y el cambio de frame. */
function tick(sim: Simulation, input: Partial<PlayerInputFrame> = {}): TickResult {
  const before = feetWorld(sim);
  const frameBefore = sim.getState().players[0]!.frame;
  sim.step(new Map([[0, { ...emptyInputFrame(), ...input }]]));
  const after = feetWorld(sim);
  const frameAfter = sim.getState().players[0]!.frame;
  return {
    transfer: frameBefore === frameAfter ? null : `${frameBefore}->${frameAfter}`,
    jumpM: dist(before, after),
    horizontalM: Math.hypot(after.x - before.x, after.z - before.z),
  };
}

/** Sim con barco en calma, sin viento y un jugador 0 en cubierta. */
async function setup(seed = 3): Promise<Simulation> {
  const sim = await Simulation.create(seed);
  sim.setWeather(0, 0);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWind(0, 0);
  sim.addPlayer({ id: 0, entityId: 100, inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
  return sim;
}

/** Gira la mirada del jugador hacia un punto de mundo (yaw y pitch), en este tick. */
function aimInput(sim: Simulation, target: World): Partial<PlayerInputFrame> {
  const p = sim.getState().players[0]!;
  const f = feetWorld(sim);
  const eye = { x: f.x, y: f.y + P.eyeHeightM, z: f.z };
  const want = Math.atan2(target.x - eye.x, target.z - eye.z);
  const horiz = Math.hypot(target.x - eye.x, target.z - eye.z);
  const pitch = Math.atan2(target.y - eye.y, horiz);
  return { lookYawDelta: wrapAngle(want - p.yaw), lookPitchDelta: pitch - p.pitch };
}

/**
 * Salto por la borda desde mitad de eslora por el costado de babor/estribor (+x): camina 1 s hacia proa
 * (+z), y luego corre hacia +x y salta a 0,3 m del borde. Devuelve cuando el jugador ya está en el mar.
 */
function jumpOverboard(sim: Simulation, results: TickResult[]): void {
  for (let t = 0; t < 120 && sim.getState().players[0]!.localPos.z < 0; t++) results.push(tick(sim, { moveZ: 1 }));
  let jumped = false;
  for (let t = 0; t < 400 && sim.getState().players[0]!.frame === 'deck'; t++) {
    const p = sim.getState().players[0]!;
    if (!jumped && p.localPos.x > 1.7 && p.grounded) {
      results.push(tick(sim, { moveX: 1, sprint: true, jump: true }));
      jumped = true;
    } else {
      results.push(tick(sim, { moveX: 1, sprint: true }));
    }
  }
  if (sim.getState().players[0]!.frame !== 'world') throw new Error('jumpOverboard: el jugador no saltó por la borda');
}

/** Ruta del nadador hasta la escala: rodea la popa por fuera y llega al pie de la escala. Devuelve la distancia nadada. */
function swimToLadder(sim: Simulation, results: TickResult[]): number {
  const route = [
    { x: SWIM_OUTSIDE_X_M, y: 0, z: SHIP_SHAPE.boardingLadder.zM - P.ladderOutsetM },
    { x: 0, y: 0, z: SHIP_SHAPE.boardingLadder.zM - P.ladderOutsetM },
  ];
  let swum = 0;
  let k = 0;
  for (let t = 0; t < 2000 && k < route.length; t++) {
    const s = sim.getState();
    const ship = s.ship as ShipPose;
    const target = shipToWorld(ship, route[k]!);
    const f = feetWorld(sim);
    if (Math.hypot(f.x - target.x, f.z - target.z) < 0.3) {
      k += 1;
      continue;
    }
    const aim = aimInput(sim, target);
    const r = tick(sim, { ...aim, moveZ: 1 });
    results.push(r);
    swum += r.horizontalM;
  }
  return swum;
}

/** Cuaternión de un giro de `angle` alrededor de un eje coordenado. */
function quatAxis(axis: 'y' | 'z', angle: number): { x: number; y: number; z: number; w: number } {
  const h = angle / 2;
  return axis === 'y' ? { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) } : { x: 0, y: 0, z: Math.sin(h), w: Math.cos(h) };
}

/** Vector unitario de mirada para un yaw y pitch (convención de la sim). */
function lookDir(look: { yaw: number; pitch: number }): Vec3 {
  const cp = Math.cos(look.pitch);
  return { x: Math.sin(look.yaw) * cp, y: Math.sin(look.pitch), z: Math.cos(look.yaw) * cp };
}

/** Producto de cuaterniones a·b. */
function quatMul(a: { x: number; y: number; z: number; w: number }, b: { x: number; y: number; z: number; w: number }) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

describe('transformaciones entre cubierta y mar (M4.5)', () => {
  it('cubierta → mar → cubierta devuelve la misma posición y mirada con barco girado y balanceado', () => {
    // Rumbo 0,7 rad (giro en y) y balanceo 0,2 rad (giro en z, eje de eslora): q = qRumbo · qBalanceo.
    const q = quatMul(quatAxis('y', 0.7), quatAxis('z', 0.2));
    const ship: ShipPose = {
      pos: { x: 12, y: -0.4, z: -7 },
      quat: q,
      linvel: { x: 0, y: 0, z: 0 },
      angvel: { x: 0, y: 0, z: 0 },
    };
    const feet = { x: 0.7, y: 3.0, z: -2.5 };
    const look = { yaw: 0.9, pitch: -0.2 };
    const zero = { x: 0, y: 0, z: 0 };
    const t = deckToSea(ship, feet, look, zero, () => zero);
    const back = seaToDeck(ship, t.pos, t.look);
    expect(back.localPos.x).toBeCloseTo(feet.x, 9);
    expect(back.localPos.y).toBeCloseTo(feet.y, 9);
    expect(back.localPos.z).toBeCloseTo(feet.z, 9);
    expect(Math.cos(back.look.yaw - look.yaw)).toBeCloseTo(1, 9);
    expect(back.look.pitch).toBeCloseTo(look.pitch, 9);
    // La mirada en el mundo es el vector de mirada local girado por el barco (no solo su yaw).
    const dirLocal = lookDir(look);
    const dirWorld = rotateByQuat(q, dirLocal);
    const got = lookDir(t.look);
    expect(got.x).toBeCloseTo(dirWorld.x, 9);
    expect(got.y).toBeCloseTo(dirWorld.y, 9);
    expect(got.z).toBeCloseTo(dirWorld.z, 9);
    // Un punto del mundo y su inverso local son el mismo punto.
    const l = worldToShip(ship, shipToWorld(ship, feet));
    expect(l.x).toBeCloseTo(feet.x, 9);
    expect(l.z).toBeCloseTo(feet.z, 9);
  });

  it('isOffDeck: dentro de la cubierta no, sobre la borda y fuera de la popa sí', () => {
    expect(isOffDeck({ x: 0, y: 3, z: 0 })).toBe(false);
    expect(isOffDeck({ x: 1.0, y: 3, z: -4 })).toBe(false);
    // La cápsula ha pasado la borda cuando su cara interior queda fuera del casco (2,1 m + radio 0,3 m).
    expect(isOffDeck({ x: 2.3, y: 3, z: 0 })).toBe(false);
    expect(isOffDeck({ x: 2.5, y: 3, z: 0 })).toBe(true);
    expect(isOffDeck({ x: 0, y: 3, z: -7.4 })).toBe(true);
  });

  it('la ruta de la escala termina en la cubierta, a la altura de la cubierta', () => {
    const route = ladderRoute();
    const last = route[route.length - 1]!;
    expect(last.y).toBeCloseTo(SHIP_SHAPE.deckY, 9);
    expect(last.z).toBeGreaterThan(-SHIP_SHAPE.lengthM / 2);
  });
});

describe('saltar por la borda, nadar y subir (M4.5)', () => {
  it('saltar por la borda pasa a frame world con continuidad y sin nada que lo impida', async () => {
    const sim = await setup();
    const results: TickResult[] = [];
    jumpOverboard(sim, results);
    const transfers = results.filter((r) => r.transfer !== null);
    expect(transfers.map((r) => r.transfer)).toEqual(['deck->world']);
    const jump = transfers[0]!.jumpM;
    console.info(`[boarding] salto por la borda: transferencia deck→world con salto ${jump.toFixed(4)} m`);
    expect(jump, `salto en la transferencia ${jump.toFixed(4)} m`).toBeLessThanOrEqual(MAX_TRANSFER_JUMP_M);
    expect(sim.getState().players[0]!.station).toBeNull();
  });

  it('en el mar el jugador cae, flota con la cabeza a 0,25 m sobre el agua y nada a 2,4 m/s', async () => {
    const sim = await setup();
    jumpOverboard(sim, []);
    for (let t = 0; t < 240; t++) tick(sim, {});
    const p = sim.getState().players[0]!;
    expect(p.frame).toBe('world');
    expect(isSwimming(p.worldPos.y, 0)).toBe(true);
    // Cabeza = pies + altura de la cápsula; el agua está en y = 0 (olas a cero).
    const head = p.worldPos.y + P.capsuleHeightM;
    expect(head, `cabeza ${head.toFixed(4)} m sobre el agua`).toBeCloseTo(P.swimHeadAboveWaterM, 2);
    expect(p.worldPos.y).toBeCloseTo(swimFeetTargetY(0), 2);

    // Nado libre hacia fuera del casco (+x): un segundo de nado con W a 2,4 m/s.
    const x0 = sim.getState().players[0]!.worldPos.x;
    for (let t = 0; t < 60; t++) tick(sim, { lookYawDelta: wrapAngle(Math.PI / 2 - sim.getState().players[0]!.yaw), moveZ: 1 });
    const x1 = sim.getState().players[0]!.worldPos.x;
    const v = (x1 - x0) / 1;
    console.info(`[boarding] cabeza ${head.toFixed(4)} m sobre el agua; velocidad de nado ${v.toFixed(3)} m/s`);
    expect(v, `velocidad de nado ${v.toFixed(3)} m/s`).toBeCloseTo(P.swimSpeedMs, 1);
  });

  it('nadando hacia el casco no lo atraviesa: los puntos del personaje quedan fuera de la cáscara', async () => {
    const sim = await setup();
    jumpOverboard(sim, []);
    for (let t = 0; t < 240; t++) tick(sim, {});
    // Se aleja del casco (+x) y nada hacia dentro (−x) durante 5 s: sin el casco llegaría al otro costado.
    for (let t = 0; t < 60; t++) tick(sim, { lookYawDelta: wrapAngle(Math.PI / 2 - sim.getState().players[0]!.yaw), moveZ: 1 });
    let minAbsX = Infinity;
    for (let t = 0; t < 300; t++) {
      tick(sim, { lookYawDelta: wrapAngle(-Math.PI / 2 - sim.getState().players[0]!.yaw), moveZ: 1 });
      const s = sim.getState();
      const p = s.players[0]!;
      if (p.frame !== 'world') throw new Error('el nadador salió del mar sin escala');
      const local = worldToShip(s.ship!, { x: p.worldPos.x, y: p.worldPos.y, z: p.worldPos.z });
      minAbsX = Math.min(minAbsX, Math.abs(local.x));
      for (const dy of [0.3, 0.9, 1.5]) {
        const inside = isInsideHull({ x: local.x, y: local.y + dy, z: local.z });
        expect(inside, `punto del personaje dentro del casco en dy ${dy}`).toBe(false);
      }
    }
    console.info(`[boarding] nadador contra el casco: |x| mínimo ${minAbsX.toFixed(3)} m (casco en 2,1 m)`);
    // Llega a tocar el casco (si no, la prueba no dice nada): |x| mínimo cerca de la manga del casco.
    expect(minAbsX, `|x| mínimo ${minAbsX.toFixed(3)} m`).toBeLessThan(2.6);
    expect(minAbsX, `|x| mínimo ${minAbsX.toFixed(3)} m`).toBeGreaterThan(1.5);
  });

  it('nada hasta la escala de popa (≈ 10 m) y E sube a cubierta con continuidad', async () => {
    const sim = await setup();
    const results: TickResult[] = [];
    jumpOverboard(sim, results);
    const swum = swimToLadder(sim, results);
    // Antes de pulsar E, el jugador debe tener la escala a alcance desde el agua.
    const ladder = shipToWorld(sim.getState().ship!, { x: 0, y: (SHIP_SHAPE.boardingLadder.bottomY + SHIP_SHAPE.boardingLadder.topY) / 2, z: SHIP_SHAPE.boardingLadder.zM });
    results.push(tick(sim, aimInput(sim, ladder)));
    results.push(tick(sim, { ...aimInput(sim, ladder), interact: true }));
    expect(sim.getState().players[0]!.climb, 'E desde el agua inicia la subida').toBe(0);
    let n = 0;
    while (sim.getState().players[0]!.frame === 'world' && n < 2000) {
      results.push(tick(sim, {}));
      n += 1;
    }
    const p = sim.getState().players[0]!;
    expect(p.frame).toBe('deck');
    const last = ladderRoute().at(-1)!;
    expect(p.localPos.y).toBeCloseTo(last.y, 9);
    expect(p.localPos.z).toBeCloseTo(last.z, 9);
    const transfers = results.filter((r) => r.transfer !== null).map((r) => r.transfer);
    expect(transfers).toEqual(['deck->world', 'world->deck']);
    const maxJump = Math.max(...results.filter((r) => r.transfer !== null).map((r) => r.jumpM));
    expect(maxJump, `salto máximo en las transferencias ${maxJump.toFixed(4)} m`).toBeLessThanOrEqual(MAX_TRANSFER_JUMP_M);
    console.info(
      `[boarding] nado hasta la escala ${swum.toFixed(2)} m (horizontal); subida ${n} ticks; salto máximo en transferencias ${maxJump.toFixed(4)} m`,
    );
    expect(swum, `distancia nadada en horizontal ${swum.toFixed(2)} m`).toBeGreaterThan(9);
    expect(swum, `distancia nadada ${swum.toFixed(2)} m`).toBeLessThan(12);
  });

  it('el mismo guion da el mismo hash', async () => {
    const hashOf = async (): Promise<number> => {
      const sim = await setup();
      jumpOverboard(sim, []);
      swimToLadder(sim, []);
      return sim.hash();
    };
    expect(await hashOf()).toBe(await hashOf());
  });
});
