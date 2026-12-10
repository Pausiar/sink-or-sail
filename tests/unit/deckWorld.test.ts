import { beforeAll, describe, expect, it } from 'vitest';
import { DECK_LAYOUT, DeckWorld } from '../../src/sim/physics/deckWorld';
import { initRapier } from '../../src/sim/physics/physicsWorld';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';
import * as RAPIER from '@dimforge/rapier3d-compat';

/** Primer impacto de un rayo vertical hacia abajo desde (x, y, z) local. Devuelve la altura del impacto (m) o null. */
function castDown(deck: DeckWorld, x: number, y: number, z: number): { hitY: number; toi: number } | null {
  const hit = deck.world.castRay(new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 }), 20, true);
  if (!hit) return null;
  return { hitY: y - hit.timeOfImpact, toi: hit.timeOfImpact };
}

describe('DeckWorld (M4.1)', () => {
  let deck: DeckWorld;

  beforeAll(async () => {
    await initRapier();
    deck = DeckWorld.create();
  });

  it('se crea sin errores y tiene colisores estáticos del barco', () => {
    expect(deck.world.colliders.len()).toBeGreaterThan(20);
    expect(deck.world.bodies.len()).toBe(0);
  });

  it('gravedad 0 en el mundo de cubierta (la gravedad local se aplica a mano)', () => {
    const g = deck.world.gravity;
    expect(g.x).toBe(0);
    expect(g.y).toBe(0);
    expect(g.z).toBe(0);
  });

  it('un rayo hacia abajo desde (0,3,0) local impacta la cubierta a 1,4 m sobre la flotación', () => {
    const hit = castDown(deck, 0, 3, 0);
    expect(hit).not.toBeNull();
    // Origen sobre la superficie: el impacto sale con toi 0 y la altura del impacto es la cubierta.
    expect(hit!.toi).toBeCloseTo(0, 4);
    expect(hit!.hitY - SHIP_SHAPE.draftM).toBeCloseTo(1.4, 4);
  });

  it('el mismo rayo desde 0,5 m por encima impacta la cubierta a 3,0 m (1,4 m sobre la flotación)', () => {
    const hit = castDown(deck, 0, 3.5, 0);
    expect(hit).not.toBeNull();
    expect(hit!.hitY).toBeCloseTo(SHIP_SHAPE.deckY, 4);
    expect(hit!.hitY - SHIP_SHAPE.draftM).toBeCloseTo(1.4, 4);
  });

  it('la escotilla queda abierta: sobre la escalera el rayo cae en la rampa, no en la cubierta', () => {
    // Justo fuera de la escotilla (x > semiancho) hay cubierta a 3,0 m.
    const deckHit = castDown(deck, DECK_LAYOUT.hatchHalfWidthM + 0.2, 5, -2);
    expect(deckHit!.hitY).toBeCloseTo(SHIP_SHAPE.deckY, 4);
    // Dentro de la escotilla el rayo llega a la rampa: a mitad de la escalera, superficie en y = (3,0 + 1,2) / 2.
    const rampHit = castDown(deck, 0, 5, SHIP_SHAPE.stair.zM);
    expect(rampHit!.hitY).toBeCloseTo((SHIP_SHAPE.stair.topY + SHIP_SHAPE.stair.bottomY) / 2, 2);
  });

  it('la rampa tiene la pendiente de TUNING.deck.stairAngleDeg', () => {
    // Mide la pendiente con dos rayos verticales separados 0,5 m en z.
    const dz = 0.5;
    const z0 = SHIP_SHAPE.stair.zM - 0.25;
    const y0 = castDown(deck, 0, 5, z0)!.hitY;
    const y1 = castDown(deck, 0, 5, z0 + dz)!.hitY;
    const slope = Math.atan2(y0 - y1, dz) * (180 / Math.PI);
    expect(slope).toBeCloseTo(TUNING.deck.stairAngleDeg, 1);
  });

  it('la barandilla es un muro de TUNING.deck.railHeightM sobre la cubierta', () => {
    // Rayo horizontal a media altura de la barandilla hacia +x: la cara interior de la barandilla está a ~2,05 m.
    const origin = new RAPIER.Ray({ x: 0, y: DECK_LAYOUT.deckY + 0.5, z: 0 }, { x: 1, y: 0, z: 0 });
    const hit = deck.world.castRay(origin, 10, true);
    expect(hit).not.toBeNull();
    expect(hit!.timeOfImpact).toBeGreaterThan(1.9);
    expect(hit!.timeOfImpact).toBeLessThan(2.2);
    // Sobre la altura de la barandilla no hay muro en ese rayo: pasa por encima de la cubierta.
    const above = deck.world.castRay(
      new RAPIER.Ray({ x: 0, y: DECK_LAYOUT.railTopY + 0.5, z: 0 }, { x: 1, y: 0, z: 0 }),
      10,
      true,
    );
    expect(above).toBeNull();
  });

  it('la bodega tiene suelo a floorY y el rayo desde dentro la alcanza', () => {
    const hit = castDown(deck, -1.0, 2.5, 2.0);
    expect(hit).not.toBeNull();
    expect(hit!.hitY).toBeCloseTo(SHIP_SHAPE.hold.floorY, 4);
  });

  it('crea y libera el mundo sin lanzar', () => {
    const extra = DeckWorld.create();
    expect(() => extra.dispose()).not.toThrow();
  });
});
