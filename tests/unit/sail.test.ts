import { describe, expect, it } from 'vitest';
import { cdriveAt, computeSailForce, polarSpeedTarget, type SailInput } from '../../src/sim/ship/sail';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';

import type { Quat, Vec3 } from '../../src/sim/physics/buoyancy';

const DEG = Math.PI / 180;
const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };
const REF_WIND = 8;

/** Quaternion de rotación alrededor de y (rad). Positivo gira la proa (+z) hacia +x. */
function yaw(angle: number): Quat {
  return { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) };
}

/** Viento real que viene de un ángulo θ por estribor (+) respecto a la proa de identidad. */
function windFrom(thetaRad: number, speed: number): Vec3 {
  // Viene de la dirección (sin θ, 0, cos θ); el viento se mueve en la dirección opuesta.
  return { x: -speed * Math.sin(thetaRad), y: 0, z: -speed * Math.cos(thetaRad) };
}

function input(over: Partial<SailInput> & { thetaDeg?: number; speed?: number } = {}): SailInput {
  const theta = (over.thetaDeg ?? 90) * DEG;
  return {
    windVel: over.windVel ?? windFrom(theta, over.speed ?? REF_WIND),
    shipVel: over.shipVel ?? ZERO,
    shipPos: over.shipPos ?? ORIGIN,
    headingQuat: over.headingQuat ?? IDENTITY,
    hoist: over.hoist ?? 1,
    boomAngle: over.boomAngle,
  };
}

/** Fuerza de avance a plena potencia (Cdrive = 1, sin cap) con viento de referencia y barco quieto. */
const FULL_DRIVE = 0.5 * TUNING.sail.airDensityKgM3 * TUNING.sail.areaM2 * REF_WIND * REF_WIND;

/** Cdrive esperado: interpolación a mano por tramos de los nudos de TUNING.sail (calibrados en M3.5). */
function expectedCdrive(deg: number): number {
  const k = TUNING.sail.cdriveKnotsDeg;
  const [k45, k90, k135, k180] = [k[2]![1], k[4]![1], k[7]![1], k[8]![1]];
  if (deg <= 40) return 0;
  if (deg <= 45) return (k45 * (deg - 40)) / 5;
  if (deg <= 70) return k45 + ((0.9 - k45) * (deg - 45)) / 25;
  if (deg <= 90) return 0.9 + ((k90 - 0.9) * (deg - 70)) / 20;
  if (deg <= 100) return k90 + ((1 - k90) * (deg - 90)) / 10;
  if (deg <= 130) return 1;
  if (deg <= 135) return 1 + ((k135 - 1) * (deg - 130)) / 5;
  return k135 + ((k180 - k135) * (deg - 135)) / 45;
}

describe('vela (M3.2)', () => {
  it('Cdrive sigue la tabla de §2.3 (zona muerta, subida, meseta y popa)', () => {
    for (const deg of [0, 20, 40, 45, 70, 90, 100, 115, 130, 135, 160, 180]) {
      expect(cdriveAt(deg * DEG)).toBeCloseTo(expectedCdrive(deg), 9);
    }
    expect(cdriveAt(180 * DEG)).toBeCloseTo(TUNING.sail.cdriveKnotsDeg[8]![1], 9);
    expect(cdriveAt(-90 * DEG)).toBeCloseTo(cdriveAt(90 * DEG), 12);
  });

  it('empuje en 45°, 90°, 135° y 180° con barco quieto y viento de 8 m/s', () => {
    for (const deg of [45, 90, 135, 180]) {
      const out = computeSailForce(input({ thetaDeg: deg }));
      const expectedFwd = FULL_DRIVE * expectedCdrive(deg);
      // Fuerza de avance = proa (+z) y la componente lateral es 0,25 veces la de avance.
      expect(out.force.z).toBeCloseTo(expectedFwd, 6);
      expect(out.diag.cdrive).toBeCloseTo(expectedCdrive(deg), 9);
      expect(out.diag.awsMs).toBeCloseTo(REF_WIND, 9);
      expect(out.diag.awaRad).toBeCloseTo(deg * DEG, 9);
    }
  });

  it('zona muerta (20°): empuje de avance nulo o negativo', () => {
    const out = computeSailForce(input({ thetaDeg: 20 }));
    expect(out.force.z).toBeLessThanOrEqual(1e-9);
    expect(out.diag.cdrive).toBe(0);
  });

  it('el empuje decae a 0 al acercarse a 7,5 m/s y es nulo por encima', () => {
    const at = (v: number) => computeSailForce(input({ thetaDeg: 135, shipVel: { x: 0, y: 0, z: v } })).force.z;
    const v0 = at(0);
    expect(v0).toBeGreaterThan(0);
    expect(at(6)).toBeLessThan(v0);
    expect(at(6.5)).toBeLessThan(at(6));
    expect(at(TUNING.sail.maxSpeedMs)).toBeCloseTo(0, 9);
    expect(at(TUNING.sail.maxSpeedMs + 2)).toBe(0);
  });

  it('la fuerza lateral es 0,25 veces la de avance en magnitud', () => {
    const out = computeSailForce(input({ thetaDeg: 60 }));
    const fwd = out.force.z;
    const lat = Math.abs(out.force.x);
    expect(lat).toBeGreaterThan(0);
    expect(lat).toBeCloseTo(TUNING.sail.lateralFraction * fwd, 6);
  });

  it('la escora empuja a sotavento: viento por estribor empuja a babor', () => {
    const out = computeSailForce(input({ thetaDeg: 90 }));
    expect(out.force.x).toBeLessThan(0);
    const mirror = computeSailForce(input({ thetaDeg: -90 }));
    expect(mirror.force.x).toBeGreaterThan(0);
  });

  it('simetría babor/estribor: la imagen especular cambia solo el signo de x', () => {
    for (const deg of [45, 90, 135]) {
      const s = computeSailForce(input({ thetaDeg: deg }));
      const p = computeSailForce(input({ thetaDeg: -deg }));
      expect(p.force.z).toBeCloseTo(s.force.z, 9);
      expect(p.force.x).toBeCloseTo(-s.force.x, 9);
      expect(p.diag.cdrive).toBeCloseTo(s.diag.cdrive, 12);
    }
  });

  it('sin NaN con viento 0, barco quieto o barco que avanza con el viento', () => {
    const calm = computeSailForce(input({ windVel: ZERO }));
    expect(calm.force).toEqual({ x: 0, y: 0, z: 0 });
    expect(Number.isFinite(calm.diag.awaRad)).toBe(true);

    const same = computeSailForce(input({ shipVel: { x: 0, y: 0, z: REF_WIND }, windVel: { x: 0, y: 0, z: REF_WIND } }));
    expect(same.force).toEqual({ x: 0, y: 0, z: 0 });
    expect(Number.isFinite(same.diag.awaRad)).toBe(true);

    const moving = computeSailForce(input({ shipVel: { x: 0, y: 0, z: 3 } }));
    for (const v of [moving.force.x, moving.force.y, moving.force.z, moving.point.x, moving.point.y, moving.point.z]) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('izado 0 da fuerza cero', () => {
    const out = computeSailForce(input({ hoist: 0 }));
    expect(out.force).toEqual({ x: 0, y: 0, z: 0 });
    expect(out.diag.cdrive).toBe(0);
  });

  it('el punto de aplicación es el centro vélico: 5 m sobre la cubierta, en el mástil', () => {
    const out = computeSailForce(input({ shipPos: { x: 1, y: 2, z: 3 } }));
    expect(out.point.x).toBeCloseTo(1, 9);
    expect(out.point.y).toBeCloseTo(2 + SHIP_SHAPE.deckY + TUNING.sail.centerHeightAboveDeckM, 9);
    expect(out.point.z).toBeCloseTo(3 + SHIP_SHAPE.mast.base.z, 9);
  });

  it('girar el barco y el viento a la vez gira la fuerza (ejes locales, no mundo)', () => {
    const a = 37 * DEG;
    const base = computeSailForce(input({ thetaDeg: 90 }));
    const rotated = computeSailForce(input({ thetaDeg: 90, headingQuat: yaw(a), windVel: rotateY(windFrom(90 * DEG, REF_WIND), a) }));
    const expected = rotateY(base.force, a);
    expect(rotated.force.x).toBeCloseTo(expected.x, 6);
    expect(rotated.force.z).toBeCloseTo(expected.z, 6);
    expect(rotated.diag.cdrive).toBeCloseTo(base.diag.cdrive, 9);
  });

  it('la fuerza no tiene componente vertical', () => {
    expect(computeSailForce(input({ thetaDeg: 100 })).force.y).toBe(0);
  });

  it('polarSpeedTarget reproduce la polar de §2.3 a 8 m/s y 0 en zona muerta', () => {
    expect(polarSpeedTarget(45 * DEG, REF_WIND)).toBeCloseTo(2.8, 9);
    expect(polarSpeedTarget(90 * DEG, REF_WIND)).toBeCloseTo(4.6, 9);
    expect(polarSpeedTarget(135 * DEG, REF_WIND)).toBeCloseTo(5.2, 9);
    expect(polarSpeedTarget(180 * DEG, REF_WIND)).toBeCloseTo(4.0, 9);
    expect(polarSpeedTarget(20 * DEG, REF_WIND)).toBe(0);
    expect(polarSpeedTarget(90 * DEG, 0)).toBe(0);
  });
});

/** Rota un vector horizontal alrededor de y (rad). */
function rotateY(v: Vec3, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}
