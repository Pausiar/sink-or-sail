import { describe, expect, it } from 'vitest';
import {
  SHIP_SHAPE,
  holeSlotsByWaterline,
  hullHalfWidthAt,
  isInsideHull,
  submergedVolumeAt,
} from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';

const S = TUNING.ship;
const DRAFT = S.draftM;
const DECK = DRAFT + S.freeboardM;
const TARGET_DISPLACEMENT_M3 = S.massEmptyKg / S.waterDensityKgM3;

describe('shipShape: boyancia', () => {
  it('tiene 24 puntos de boyancia con volumen positivo y finito', () => {
    expect(SHIP_SHAPE.buoyancyPoints).toHaveLength(24);
    for (const p of SHIP_SHAPE.buoyancyPoints) {
      expect(p.volumeM3).toBeGreaterThan(0);
      expect(Number.isFinite(p.volumeM3)).toBe(true);
      expect(p.heightM).toBeGreaterThan(0);
    }
  });

  it('el volumen sumergido a calado de diseño ~ desplazamiento de 12 000 kg (±10 %)', () => {
    const v = submergedVolumeAt(DRAFT);
    expect(TARGET_DISPLACEMENT_M3).toBeCloseTo(11.707, 2);
    expect(v).toBeGreaterThan(TARGET_DISPLACEMENT_M3 * 0.9);
    expect(v).toBeLessThan(TARGET_DISPLACEMENT_M3 * 1.1);
  });

  it('el volumen sumergido crece con el calado y es 0 sin calado', () => {
    expect(submergedVolumeAt(0)).toBe(0);
    expect(submergedVolumeAt(0.5)).toBeLessThan(submergedVolumeAt(1.0));
    expect(submergedVolumeAt(1.0)).toBeLessThan(submergedVolumeAt(DRAFT));
  });

  it('todos los puntos de boyancia están dentro del casco', () => {
    for (const p of SHIP_SHAPE.buoyancyPoints) {
      expect(isInsideHull(p.position)).toBe(true);
    }
  });

  it('los puntos son simétricos babor/estribor (mismo z e y, x opuesto)', () => {
    // La columna central (x = 0) es su propio espejo; el resto tiene pareja con x opuesto.
    const pts = SHIP_SHAPE.buoyancyPoints;
    const EPS = 1e-9;
    for (const p of pts) {
      const mirror = pts.find(
        (q) =>
          Math.abs(q.position.x + p.position.x) < EPS &&
          Math.abs(q.position.y - p.position.y) < EPS &&
          Math.abs(q.position.z - p.position.z) < EPS,
      );
      expect(mirror).toBeDefined();
    }
  });
});

describe('shipShape: ranuras de agujero', () => {
  it('hay 24 ranuras con ids únicos 0..23', () => {
    const ids = SHIP_SHAPE.holeSlots.map((s) => s.id).sort((a, b) => a - b);
    expect(ids).toHaveLength(24);
    expect(ids).toEqual(Array.from({ length: 24 }, (_, i) => i));
  });

  it('exactamente 16 ranuras están bajo la línea de flotación', () => {
    expect(holeSlotsByWaterline(true)).toHaveLength(16);
    expect(holeSlotsByWaterline(false)).toHaveLength(8);
    for (const s of holeSlotsByWaterline(true)) {
      expect(s.position.y).toBeLessThan(DRAFT);
    }
    for (const s of holeSlotsByWaterline(false)) {
      expect(s.position.y).toBeGreaterThan(DRAFT);
    }
  });

  it('cada ranura está sobre la superficie del casco y su normal es unitaria hacia fuera', () => {
    for (const s of SHIP_SHAPE.holeSlots) {
      const w = hullHalfWidthAt(s.position.y, s.position.z);
      expect(Math.abs(Math.abs(s.position.x) - w)).toBeLessThan(1e-9);
      const n = Math.hypot(s.normal.x, s.normal.y, s.normal.z);
      expect(n).toBeCloseTo(1, 9);
      expect(Math.sign(s.normal.x) || 0).toBe(Math.sign(s.position.x));
    }
  });
});

describe('shipShape: cubierta y elementos', () => {
  it('tiene 11 secciones de popa a proa a lo largo de 14 m', () => {
    const secs = SHIP_SHAPE.sections;
    expect(secs).toHaveLength(11);
    expect(secs[0]?.zM).toBeCloseTo(-S.lengthM / 2, 9);
    expect(secs[10]?.zM).toBeCloseTo(S.lengthM / 2, 9);
    expect(secs[0]?.halfBeamM).toBeGreaterThan(0);
    expect(secs[10]?.halfBeamM).toBe(0);
  });

  it('la cubierta está a 1,4 m sobre la flotación y el mástil mide 11 m', () => {
    expect(SHIP_SHAPE.deck.yM).toBeCloseTo(DECK, 9);
    expect(SHIP_SHAPE.mast.base.y).toBeCloseTo(DECK, 9);
    expect(SHIP_SHAPE.mast.heightM).toBe(11);
  });

  it('el timón queda en popa a 1,2 m sobre cubierta', () => {
    expect(SHIP_SHAPE.rudder.z).toBeLessThan(-S.lengthM / 2 + 1.5);
    expect(SHIP_SHAPE.rudder.y).toBeCloseTo(DECK + 1.2, 9);
  });

  it('la bodega cabe dentro del casco en la parte alta', () => {
    const h = SHIP_SHAPE.hold;
    expect(h.lengthM).toBe(9);
    expect(h.widthM).toBe(3.4);
    expect(h.heightM).toBe(S.holdHeightM);
    // Libre bajo la losa de cubierta (0,2 m) >= altura de la cápsula del jugador (M4.2).
    expect(DECK - 0.2 - h.floorY).toBeGreaterThanOrEqual(TUNING.player.capsuleHeightM);
    expect(h.topY).toBeCloseTo(DECK, 9);
    for (const z of [h.centerZM - h.lengthM / 2, h.centerZM + h.lengthM / 2]) {
      expect(hullHalfWidthAt(h.topY, z)).toBeGreaterThanOrEqual(h.widthM / 2);
    }
  });

  it('contiene imbornales, banco, espejo, caja de tablas, escalera, cabrestante y escala de abordaje', () => {
    expect(SHIP_SHAPE.scuppers).toHaveLength(2);
    expect(SHIP_SHAPE.scuppers[0]?.x).toBeLessThan(0);
    expect(SHIP_SHAPE.scuppers[1]?.x).toBeGreaterThan(0);
    expect(SHIP_SHAPE.bench.sizeM.every((v) => v > 0)).toBe(true);
    expect(SHIP_SHAPE.plankBox.sizeM.every((v) => v > 0)).toBe(true);
    expect(SHIP_SHAPE.mirror.center.z).toBeLessThan(0);
    expect(SHIP_SHAPE.stair.topY).toBeCloseTo(DECK, 9);
    expect(SHIP_SHAPE.capstan.base.z).toBeGreaterThan(S.lengthM / 4);
    expect(SHIP_SHAPE.boardingLadder.zM).toBeCloseTo(-S.lengthM / 2, 9);
    expect(SHIP_SHAPE.boardingVolume.radiusM).toBe(1.5);
  });

  it('todos los valores numéricos del casco son finitos', () => {
    const flat: number[] = [];
    const walk = (v: unknown): void => {
      if (typeof v === 'number') flat.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(SHIP_SHAPE);
    expect(flat.length).toBeGreaterThan(100);
    expect(flat.every((v) => Number.isFinite(v))).toBe(true);
  });
});
