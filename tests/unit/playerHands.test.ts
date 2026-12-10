import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame } from '../../src/sim/players/inputFrame';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';
import {
  HANDS_LOOK,
  swimStrokePhase,
  tillerPointLocal,
  walkSwayOffsetM,
} from '../../src/client/render/views/playerHandsView';

// Manos en primera persona (PLAN.md M4.6): geometría de la caña, brazadas y balanceo a pie son funciones puras
// de (ángulo, tiempo, recorrido). El jugador se coloca con placePlayer (capturas) y la sim lo recrea en su marco.

describe('manos: caña del timón (M4.6)', () => {
  const r = SHIP_SHAPE.rudder;

  it('sin giro, la caña sale hacia proa desde el poste, a la altura de la rueda', () => {
    const p = tillerPointLocal(0, 0.5);
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(r.y, 9);
    expect(p.z).toBeCloseTo(r.z + 0.5, 9);
  });

  it('con la caña a 90° el punto se desplaza a un costado a la misma distancia del poste', () => {
    const p = tillerPointLocal(Math.PI / 2, 0.5);
    expect(p.x).toBeCloseTo(0.5, 9);
    expect(p.z).toBeCloseTo(r.z, 9);
    expect(Math.hypot(p.x, p.z - r.z)).toBeCloseTo(0.5, 9);
  });

  it('la caña no se sale de su longitud al girar (la mano queda sobre la pieza)', () => {
    const max = (TUNING.rudder.maxAngleDeg * Math.PI) / 180;
    for (let a = -max; a <= max; a += 0.05) {
      const p = tillerPointLocal(a, 0.4);
      expect(Math.hypot(p.x, p.z - r.z)).toBeCloseTo(0.4, 9);
    }
  });
});

describe('manos: brazadas y balanceo (M4.6)', () => {
  it('las brazadas son procedurales: mismo tiempo de render, misma fase, sin azar', () => {
    expect(swimStrokePhase(1.25, true)).toBe(swimStrokePhase(1.25, true));
    expect(swimStrokePhase(1.25, false)).toBe(swimStrokePhase(1.25, false));
  });

  it('el brazo izquierdo va en contrafase del derecho', () => {
    for (const t of [0, 0.3, 1.7, 4.2]) {
      const d = swimStrokePhase(t, true) - swimStrokePhase(t, false);
      expect(Math.abs(Math.cos(d) + 1)).toBeLessThan(1e-9);
    }
  });

  it('a pie, el vaivén lateral es cero al inicio de cada zancada y vuelve a cero cada zancada', () => {
    expect(walkSwayOffsetM(0)).toBeCloseTo(0, 12);
    expect(walkSwayOffsetM(TUNING.camera.headBobStrideM)).toBeCloseTo(0, 9);
    expect(Math.abs(walkSwayOffsetM(TUNING.camera.headBobStrideM / 4))).toBeCloseTo(HANDS_LOOK.walkSwayM, 9);
  });
});

describe('colocar al jugador (placePlayer, M4.6)', () => {
  it('en cubierta: pies, mirada y marco; sin puesto ni subida', async () => {
    const sim = await Simulation.create(3);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    sim.addPlayer({ id: 0, entityId: sim.entityIds.create(), inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
    const feet = { x: 0, y: SHIP_SHAPE.deckY, z: SHIP_SHAPE.rudder.z + TUNING.interaction.standOffsetM };
    sim.placePlayer(0, { frame: 'deck', feet, yaw: Math.PI, pitch: -0.3 });
    const p = sim.getState().players[0]!;
    expect(p.frame).toBe('deck');
    expect(p.localPos).toEqual(feet);
    expect(p.yaw).toBeCloseTo(Math.PI, 12);
    expect(p.station).toBeNull();
    expect(p.climb).toBeNull();
  });

  it('en el mar: el jugador queda en el marco del mundo y un tick de sim no falla', async () => {
    const sim = await Simulation.create(3);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    sim.addPlayer({ id: 0, entityId: sim.entityIds.create(), inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
    sim.placePlayer(0, { frame: 'world', feet: { x: 4, y: -1, z: 0 }, yaw: -Math.PI / 2, pitch: 0 });
    const p = sim.getState().players[0]!;
    expect(p.frame).toBe('world');
    expect(p.worldPos.x).toBe(4);
    expect(p.worldPos.y).toBe(-1);
    // Un tick de sim con el jugador en el agua: no debe lanzar (el personaje de mar existe).
    expect(() => sim.step(new Map())).not.toThrow();
    expect(sim.getState().players[0]!.frame).toBe('world');
  });
});
