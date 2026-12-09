import { describe, it, expect } from 'vitest';
import type { PerspectiveCamera } from 'three';
import {
  CAMERA_PRESETS,
  CameraRig,
  DEBUG_FLY_SPEED,
  DEBUG_FLY_SPEED_FAST,
  PITCH_LIMIT_DEG,
  anglesToward,
  clampPitch,
  flyAxesFromKeys,
  integrateFly,
  isDebugFlyAllowed,
  lookDirection,
} from '../../src/client/render/camera';

const ORIGIN = { x: 0, y: 0, z: 0 };
const NO_KEYS: ReadonlySet<string> = new Set();
const FORWARD: ReadonlySet<string> = new Set(['KeyW']);

describe('movimiento de debugFly', () => {
  it('hacia delante con yaw 0 incrementa z', () => {
    const p = integrateFly(ORIGIN, { yaw: 0, pitch: 0 }, flyAxesFromKeys(FORWARD), 1);
    expect(p.z).toBeCloseTo(DEBUG_FLY_SPEED, 9);
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(0, 9);
  });

  it('Shift multiplica la velocidad por 4', () => {
    const keys = new Set(['KeyW', 'ShiftLeft']);
    const p = integrateFly(ORIGIN, { yaw: 0, pitch: 0 }, flyAxesFromKeys(keys), 1);
    expect(DEBUG_FLY_SPEED_FAST).toBe(DEBUG_FLY_SPEED * 4);
    expect(p.z).toBeCloseTo(DEBUG_FLY_SPEED_FAST, 9);
  });

  it('Q y E suben y bajan en el eje Y', () => {
    const up = integrateFly(ORIGIN, { yaw: 0, pitch: 0 }, flyAxesFromKeys(new Set(['KeyE'])), 0.5);
    const down = integrateFly(ORIGIN, { yaw: 0, pitch: 0 }, flyAxesFromKeys(new Set(['KeyQ'])), 0.5);
    expect(up.y).toBeCloseTo(DEBUG_FLY_SPEED * 0.5, 9);
    expect(down.y).toBeCloseTo(-DEBUG_FLY_SPEED * 0.5, 9);
  });

  it('D avanza hacia la derecha de la cámara (yaw 0 → -X)', () => {
    const p = integrateFly(ORIGIN, { yaw: 0, pitch: 0 }, flyAxesFromKeys(new Set(['KeyD'])), 1);
    expect(p.x).toBeCloseTo(-DEBUG_FLY_SPEED, 9);
  });

  it('sin teclas no se mueve', () => {
    const p = integrateFly(ORIGIN, { yaw: 1, pitch: 0.3 }, flyAxesFromKeys(NO_KEYS), 1);
    expect(p).toEqual(ORIGIN);
  });

  it('diagonal no es más rápida que recto', () => {
    const p = integrateFly(ORIGIN, { yaw: 0, pitch: 0 }, flyAxesFromKeys(new Set(['KeyW', 'KeyD'])), 1);
    expect(Math.hypot(p.x, p.z)).toBeCloseTo(DEBUG_FLY_SPEED, 9);
  });
});

describe('pitch y orientación', () => {
  it('pitch se clampa a ±89°', () => {
    const lim = (PITCH_LIMIT_DEG * Math.PI) / 180;
    expect(clampPitch(10)).toBeCloseTo(lim, 12);
    expect(clampPitch(-10)).toBeCloseTo(-lim, 12);
    expect(clampPitch(0.2)).toBeCloseTo(0.2, 12);
  });

  it('lookDirection y anglesToward son inversos', () => {
    const a = { yaw: 0.7, pitch: -0.4 };
    const d = lookDirection(a);
    const back = anglesToward(ORIGIN, d);
    expect(back.yaw).toBeCloseTo(a.yaw, 9);
    expect(back.pitch).toBeCloseTo(a.pitch, 9);
  });
});

describe('presets', () => {
  it('ocean-high mira al origen desde (0,60,-80)', () => {
    const { position, lookAt } = CAMERA_PRESETS['ocean-high'];
    expect(position).toEqual({ x: 0, y: 60, z: -80 });
    const d = lookDirection(anglesToward(position, lookAt));
    const len = Math.hypot(lookAt.x - position.x, lookAt.y - position.y, lookAt.z - position.z);
    expect(d.x * len).toBeCloseTo(lookAt.x - position.x, 6);
    expect(d.y * len).toBeCloseTo(lookAt.y - position.y, 6);
    expect(d.z * len).toBeCloseTo(lookAt.z - position.z, 6);
  });
});

describe('CameraRig', () => {
  function fakeCamera(): PerspectiveCamera {
    const cam = {
      position: { set: () => undefined },
      rotation: { set: () => undefined },
    };
    return cam as unknown as PerspectiveCamera;
  }

  it('debugFly solo se activa si está permitido', () => {
    expect(new CameraRig(fakeCamera(), true).toggleDebugFly()).toBe('debugFly');
    expect(new CameraRig(fakeCamera(), false).toggleDebugFly()).toBe('game');
  });

  it('en modo game update no mueve la cámara', () => {
    const rig = new CameraRig(fakeCamera(), true);
    rig.update(1, FORWARD);
    expect(rig.position).toEqual(ORIGIN);
  });

  it('setPreset coloca la cámara en la posición del preset', () => {
    const rig = new CameraRig(fakeCamera(), true);
    rig.setPreset('ocean-low');
    expect(rig.position).toEqual({ x: 0, y: 3, z: 0 });
    expect(rig.orientation.yaw).toBeCloseTo(0, 9);
    expect(rig.orientation.pitch).toBeCloseTo(0, 9);
  });

  it('en debugFly el ratón gira y el pitch se clampa', () => {
    const rig = new CameraRig(fakeCamera(), true);
    rig.toggleDebugFly();
    rig.look(0, -1e9);
    expect(rig.orientation.pitch).toBeCloseTo((PITCH_LIMIT_DEG * Math.PI) / 180, 9);
  });

  it('isDebugFlyAllowed solo en DEV o VITE_TEST=1', () => {
    expect(isDebugFlyAllowed({ DEV: true })).toBe(true);
    expect(isDebugFlyAllowed({ DEV: false, VITE_TEST: '1' })).toBe(true);
    expect(isDebugFlyAllowed({ DEV: false, VITE_TEST: '0' })).toBe(false);
    expect(isDebugFlyAllowed({})).toBe(false);
  });
});
