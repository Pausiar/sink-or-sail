import { describe, it, expect } from 'vitest';
import { LocalInput } from '../../src/client/input/localInput';
import { MOUSE_LOOK_SENSITIVITY } from '../../src/client/render/camera';
import { TUNING } from '../../src/shared/tuning';
import { emptyInputFrame } from '../../src/sim/players/inputFrame';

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

describe('objetos: G, Q, 1–5 y E sostenida (M6.3, M6.4)', () => {
  it('G se envía mientras la tecla está pulsada (nivel) y un pulso dura un tick', () => {
    const held = new Set<string>(['KeyG']);
    const input = new LocalInput(() => held);
    expect(input.sample(1).drop).toBe(true);
    expect(input.sample(2).drop).toBe(true);
    held.clear();
    expect(input.sample(3).drop).toBe(false);
    // Pulsación corta: entra y sale antes del tick, aun así llega un tick con drop.
    const quick = new LocalInput(() => new Set<string>());
    quick.onKeyPress('KeyG');
    expect(quick.sample(1).drop).toBe(true);
    expect(quick.sample(2).drop).toBe(false);
  });

  it('Q se envía mientras la tecla está pulsada (nivel) y un pulso dura un tick', () => {
    const held = new Set<string>(['KeyQ']);
    const input = new LocalInput(() => held);
    expect(input.sample(1).throw).toBe(true);
    expect(input.sample(2).throw).toBe(true);
    held.clear();
    expect(input.sample(3).throw).toBe(false);
    const quick = new LocalInput(() => new Set<string>());
    quick.onKeyPress('KeyQ');
    expect(quick.sample(1).throw).toBe(true);
    expect(quick.sample(2).throw).toBe(false);
  });

  it('las teclas 1–5 piden la ranura 0–4 una sola vez por pulsación', () => {
    const input = new LocalInput(() => new Set<string>());
    input.onKeyPress('Digit1');
    expect(input.sample(1).slot).toBe(0);
    expect(input.sample(2).slot).toBe(-1);
    input.onKeyPress('Digit3');
    expect(input.sample(3).slot).toBe(2);
    input.onKeyPress('Digit5');
    expect(input.sample(4).slot).toBe(4);
    // Una pulsación que no es de ranura no pide ninguna.
    input.onKeyPress('KeyW');
    expect(input.sample(5).slot).toBe(-1);
  });

  it('E se envía mientras está pulsada (nivel), no solo en el primer tick', () => {
    const held = new Set<string>(['KeyE']);
    const input = new LocalInput(() => held);
    expect(input.sample(1).interact).toBe(true);
    expect(input.sample(2).interact).toBe(true);
    expect(input.sample(3).interact).toBe(true);
    held.clear();
    expect(input.sample(4).interact).toBe(false);
  });

  it('una pulsación de E que se suelta antes del tick llega como un tick de interact', () => {
    const input = new LocalInput(() => new Set<string>());
    input.onKeyPress('KeyE');
    expect(input.sample(1).interact).toBe(true);
    expect(input.sample(2).interact).toBe(false);
  });

  it('las teclas de objeto no tocan el resto del frame (andar y saltar siguen igual)', () => {
    const input = new LocalInput(() => new Set<string>(['KeyW', 'KeyG', 'KeyE']));
    const f = input.sample(1);
    expect(f.moveZ).toBe(1);
    expect(f.jump).toBe(false);
    expect(f.drop).toBe(true);
    expect(f.interact).toBe(true);
    expect(f.throw).toBe(false);
  });
});

describe('clic derecho para consumir (M7.3)', () => {
  it('el botón derecho (2) da consume mientras está pulsado, y el izquierdo no', () => {
    const input = new LocalInput(keysOf());
    input.onMouseButton(0, true);
    expect(input.sample(1).consume).toBe(false);
    input.onMouseButton(2, true);
    expect(input.sample(2).consume).toBe(true);
    expect(input.sample(3).consume).toBe(true);
    input.onMouseButton(2, false);
    expect(input.sample(4).consume).toBe(false);
  });

  it('una pulsación corta del derecho llega como un tick aunque se suelte antes', () => {
    const input = new LocalInput(keysOf());
    input.onMouseButton(2, true);
    input.onMouseButton(2, false);
    expect(input.sample(1).consume).toBe(true);
    expect(input.sample(2).consume).toBe(false);
  });

  it('onReset suelta el botón derecho (pérdida de bloqueo o foco)', () => {
    const input = new LocalInput(keysOf());
    input.onMouseButton(2, true);
    input.onReset();
    expect(input.sample(1).consume).toBe(false);
  });

  it('un frame vacío no consume', () => {
    expect(emptyInputFrame().consume).toBe(false);
  });
});
