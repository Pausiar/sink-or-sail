import { describe, expect, it } from 'vitest';
import { DT } from '../../src/sim/core/clock';
import { computeRudderTorque, createRudderState, RUDDER_MAX_ANGLE_RAD, stepRudder } from '../../src/sim/ship/rudder';

import { TUNING } from '../../src/shared/tuning';

const DEG = Math.PI / 180;
const SPEED_MS = 4.5;

/**
 * Modelo 2-D simplificado de guiñada a velocidad adelante constante: integra rumbo y posición
 * con el par del timón y la amortiguación angular de TUNING.ship (Iz = m·k²). Devuelve el
 * desplazamiento lateral al girar 180° en valor absoluto (= diámetro de giro táctico).
 */
function simulateHalfTurn(longSpeed: number, command: number, dampNmsPerRad: number = TUNING.ship.dragAngYawNmsPerRad): number {
  const iz = TUNING.ship.massEmptyKg * TUNING.ship.yawRadiusM * TUNING.ship.yawRadiusM;
  const damp = dampNmsPerRad;
  let rudder = createRudderState();
  let psi = 0; // rumbo (rad) desde +z hacia +x
  let omega = 0;
  let x = 0;
  for (let i = 0; i < 60 * 600; i++) {
    rudder = stepRudder(rudder, command, DT);
    const torque = computeRudderTorque({ rudderAngle: rudder.angleRad, longSpeed });
    omega += ((torque - damp * omega) / iz) * DT;
    const prev = psi;
    psi += omega * DT;
    const xPrev = x;
    x += longSpeed * Math.sin(psi) * DT;
    if (Math.abs(prev) < Math.PI && Math.abs(psi) >= Math.PI) {
      // Interpolación lineal para el cruce de 180°.
      const f = (Math.PI - Math.abs(prev)) / (Math.abs(psi) - Math.abs(prev));
      return Math.abs(xPrev + (x - xPrev) * f);
    }
  }
  return NaN;
}

describe('stepRudder', () => {
  it('la rueda respeta su velocidad máxima de giro', () => {
    const s = stepRudder(createRudderState(), 1, 0.1);
    expect(Math.abs(s.angleRad)).toBeLessThanOrEqual(TUNING.rudder.wheelRateDegPerS * DEG * 0.1 + 1e-12);
    expect(s.angleRad).toBeGreaterThan(0);
  });

  it('la rueda no pasa del límite de ±ángulo máximo', () => {
    let s = createRudderState();
    for (let i = 0; i < 600; i++) s = stepRudder(s, 1, DT);
    expect(s.angleRad).toBeCloseTo(TUNING.rudder.maxAngleDeg * DEG, 12);
    for (let i = 0; i < 600; i++) s = stepRudder(s, -1, DT);
    expect(s.angleRad).toBeCloseTo(-TUNING.rudder.maxAngleDeg * DEG, 12);
    expect(Math.abs(s.angleRad)).toBeLessThanOrEqual(RUDDER_MAX_ANGLE_RAD + 1e-12);
  });

  it('comandos fuera de [-1, 1] se limitan y comandos no finitos cuentan como 0', () => {
    let s = createRudderState();
    for (let i = 0; i < 600; i++) s = stepRudder(s, 50, DT);
    expect(s.angleRad).toBeCloseTo(TUNING.rudder.maxAngleDeg * DEG, 12);
    const held = stepRudder(s, Number.NaN, DT);
    expect(Number.isFinite(held.angleRad)).toBe(true);
    expect(held.angleRad).toBe(s.angleRad);
  });

  it('con comando 0 la rueda mantiene su posición (sin centrado)', () => {
    const s = stepRudder(stepRudder(createRudderState(), 1, 0.2), 0, 1);
    expect(s.angleRad).toBeCloseTo(0.2 * TUNING.rudder.wheelRateDegPerS * DEG, 12);
  });
});

describe('computeRudderTorque', () => {
  it('sin velocidad (por debajo de 0,15 m/s) el par es nulo', () => {
    const a = RUDDER_MAX_ANGLE_RAD;
    expect(computeRudderTorque({ rudderAngle: a, longSpeed: 0 })).toBe(0);
    expect(computeRudderTorque({ rudderAngle: a, longSpeed: 0.1 })).toBe(0);
    expect(computeRudderTorque({ rudderAngle: a, longSpeed: -0.1 })).toBe(0);
    expect(computeRudderTorque({ rudderAngle: a, longSpeed: 0.15 })).not.toBe(0);
  });

  it('el par es simétrico para ±ángulo', () => {
    for (const v of [0.5, 2, SPEED_MS]) {
      const plus = computeRudderTorque({ rudderAngle: 20 * DEG, longSpeed: v });
      const minus = computeRudderTorque({ rudderAngle: -20 * DEG, longSpeed: v });
      expect(minus).toBeCloseTo(-plus, 9);
    }
  });

  it('crece con v² y con el seno del ángulo', () => {
    const base = computeRudderTorque({ rudderAngle: 10 * DEG, longSpeed: 2 });
    expect(computeRudderTorque({ rudderAngle: 10 * DEG, longSpeed: 4 })).toBeCloseTo(4 * base, 6);
    const sin10 = Math.sin(10 * DEG);
    const sin30 = Math.sin(30 * DEG);
    expect(computeRudderTorque({ rudderAngle: 30 * DEG, longSpeed: 2 }) / base).toBeCloseTo(sin30 / sin10, 6);
  });

  it('no produce NaN con entradas extremas', () => {
    const values = [
      computeRudderTorque({ rudderAngle: 0, longSpeed: 0 }),
      computeRudderTorque({ rudderAngle: 2, longSpeed: 7.5 }),
      computeRudderTorque({ rudderAngle: Number.NaN, longSpeed: 4 }),
    ];
    expect(values.every((v) => Number.isFinite(v))).toBe(true);
  });
});

describe('diámetro de giro (modelo 2-D)', () => {
  // Errata M3.5 (NOTES.md): el modelo 2-D ya no es la referencia del diámetro (la verdad es la sim completa,
  // polarFull.test.ts). Se comprueba la escala: con timón a tope el diámetro es inversamente proporcional al
  // arrastre angular de guiñada: al doblar el arrastre el diámetro crece (medido ×1,76, ~proporcional).
  it('a timón a tope el diámetro 2-D crece con el arrastre de guiñada (escala ~proporcional)', () => {
    const c: number = TUNING.ship.dragAngYawNmsPerRad;
    const d1 = simulateHalfTurn(SPEED_MS, 1, c);
    const d2 = simulateHalfTurn(SPEED_MS, 1, 2 * c);
    expect(Number.isFinite(d1)).toBe(true);
    expect(d1).toBeGreaterThan(0);
    expect(d2 / d1).toBeGreaterThanOrEqual(1.5);
    expect(d2 / d1).toBeLessThanOrEqual(2.1);
  });

  it('el giro a babor da el mismo diámetro que el de estribor', () => {
    const right = simulateHalfTurn(SPEED_MS, 1);
    const left = simulateHalfTurn(SPEED_MS, -1);
    expect(left).toBeCloseTo(right, 9);
  });
});
