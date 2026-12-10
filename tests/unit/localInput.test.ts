import { describe, it, expect } from 'vitest';
import { LocalInput } from '../../src/client/input/localInput';
import { MOUSE_LOOK_SENSITIVITY } from '../../src/client/render/camera';
import { TUNING } from '../../src/shared/tuning';

function keysOf(...codes: string[]): () => ReadonlySet<string> {
  const set = new Set(codes);
  return () => set;
}

describe('ratón acumulado entre ticks (M4.3)', () => {
  it('la sensibilidad por defecto es 0,0022 rad/px', () => {
    expect(MOUSE_LOOK_SENSITIVITY).toBe(0.0022);
    expect(TUNING.camera.mouseLookSensitivity).toBe(0.0022);
  });

  it('todos los movimientos entre dos ticks se suman en el siguiente frame', () => {
    const input = new LocalInput(keysOf());
    input.onMouseMove(3, -1);
    input.onMouseMove(5, 2);
    input.onMouseMove(-2, 0);
    const f = input.sample(1);
    // Yaw: dx total 6 hacia la derecha => yaw disminuye 6·sens. Pitch: dy total 1 hacia abajo => pitch disminuye 1·sens.
    expect(f.lookYawDelta).toBeCloseTo(-6 * MOUSE_LOOK_SENSITIVITY, 6);
    expect(f.lookPitchDelta).toBeCloseTo(-1 * MOUSE_LOOK_SENSITIVITY, 6);
  });

  it('sin lossy: la suma de todos los eventos repartidos en varios ticks es exacta', () => {
    const input = new LocalInput(keysOf());
    const events = [7, -3, 12, 0, 5, -9, 4, 4, -1, 2, 30, -11];
    let totalDx = 0;
    let yawSum = 0;
    for (let tick = 1; tick <= 6; tick++) {
      // Dos eventos por tick, uno de ellos deja un tick sin eventos más adelante.
      const a = events[(tick - 1) * 2]!;
      const b = events[(tick - 1) * 2 + 1]!;
      input.onMouseMove(a, 0);
      input.onMouseMove(b, 0);
      totalDx += a + b;
      yawSum += input.sample(tick).lookYawDelta;
    }
    expect(yawSum).toBeCloseTo(-totalDx * MOUSE_LOOK_SENSITIVITY, 6);
  });

  it('un tick sin movimiento de ratón da giro cero y no arrastra el acumulado', () => {
    const input = new LocalInput(keysOf());
    input.onMouseMove(10, 10);
    input.sample(1);
    const f = input.sample(2);
    expect(f.lookYawDelta).toBeCloseTo(0, 12);
    expect(f.lookPitchDelta).toBeCloseTo(0, 12);
  });

  it('onReset descarta el movimiento pendiente (cambio de bloqueo)', () => {
    const input = new LocalInput(keysOf());
    input.onMouseMove(50, 50);
    input.onReset();
    expect(input.sample(1).lookYawDelta).toBeCloseTo(0, 12);
  });

  it('mover el ratón a la derecha da yaw negativo (gira a la derecha)', () => {
    const input = new LocalInput(keysOf());
    input.onMouseMove(100, 0);
    expect(input.sample(1).lookYawDelta).toBeLessThan(0);
  });
});

describe('teclado (M4.3)', () => {
  it('W y S andan hacia delante y atrás; A y D hacia los lados', () => {
    expect(new LocalInput(keysOf('KeyW')).sample(1).moveZ).toBe(1);
    expect(new LocalInput(keysOf('KeyS')).sample(1).moveZ).toBe(-1);
    // D lleva a la derecha de la cámara, que es -x en la convención de la sim (yaw 0 mira a +z).
    expect(new LocalInput(keysOf('KeyD')).sample(1).moveX).toBe(-1);
    expect(new LocalInput(keysOf('KeyA')).sample(1).moveX).toBe(1);
  });

  it('Shift activa correr', () => {
    expect(new LocalInput(keysOf('ShiftLeft')).sample(1).sprint).toBe(true);
    expect(new LocalInput(keysOf('KeyW')).sample(1).sprint).toBe(false);
  });

  it('Espacio salta por flanco: una pulsación da un solo salto aunque la tecla siga pulsada', () => {
    const input = new LocalInput(keysOf('Space'));
    input.onKeyPress('Space');
    expect(input.sample(1).jump).toBe(true);
    expect(input.sample(2).jump).toBe(false);
  });

  it('las teclas de depuración del barco siguen funcionando (flechas, R/F, X)', () => {
    const input = new LocalInput(keysOf('ArrowRight'));
    input.onKeyPress('KeyR');
    input.onKeyPress('KeyX');
    const f = input.sample(1);
    // Flecha derecha = rueda a estribor = steerDelta negativo (igual que D en el timón).
    expect(f.steerDelta).toBe(-1);
    expect(f.sailDelta).toBe(1);
    expect(f.anchorToggle).toBe(true);
  });
});

describe('E como interacción (M4.6)', () => {
  it('una pulsación de E dura exactamente un tick aunque se suelte antes del siguiente', () => {
    const input = new LocalInput(keysOf());
    input.onKeyPress('KeyE');
    expect(input.sample(1).interact).toBe(true);
    expect(input.sample(2).interact).toBe(false);
  });

  it('sin pulsación, E no marca interact', () => {
    const input = new LocalInput(keysOf());
    expect(input.sample(1).interact).toBe(false);
  });
});
