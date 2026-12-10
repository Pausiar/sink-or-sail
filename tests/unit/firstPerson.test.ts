import { describe, it, expect } from 'vitest';
import { Euler, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import {
  CameraRig,
  firstPersonPose,
  headBobOffsetM,
  lerpPlayerView,
  lookDirection,
  type PlayerView,
  type ViewPose,
} from '../../src/client/render/camera';
import { TUNING } from '../../src/shared/tuning';

const FORWARD_LOCAL = new Vector3(0, 0, -1); // la cámara de three mira a -Z
const IDENTITY = new Quaternion();

function view(over: Partial<PlayerView> = {}): PlayerView {
  return { feet: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, walkedM: 0, ...over };
}

function pose(
  shipPos: Vector3,
  shipQuat: Quaternion,
  v: PlayerView,
): ViewPose {
  const out: ViewPose = { position: new Vector3(), quaternion: new Quaternion() };
  firstPersonPose({ position: shipPos, quaternion: shipQuat }, v, out);
  return out;
}

describe('pose de primera persona', () => {
  it('sin barco girado, con yaw 0 la vista mira a proa (+z) a la altura de ojos', () => {
    const p = pose(new Vector3(), IDENTITY, view());
    expect(p.position.x).toBeCloseTo(0, 12);
    expect(p.position.y).toBeCloseTo(TUNING.player.eyeHeightM, 12);
    expect(p.position.z).toBeCloseTo(0, 12);
    const fwd = FORWARD_LOCAL.clone().applyQuaternion(p.quaternion);
    expect(fwd.x).toBeCloseTo(0, 9);
    expect(fwd.z).toBeCloseTo(1, 9);
  });

  it('la dirección de la vista coincide con lookDirection (convención de yaw y pitch de la sim)', () => {
    const angles = { yaw: 0.7, pitch: -0.4 };
    const p = pose(new Vector3(), IDENTITY, view({ yaw: angles.yaw, pitch: angles.pitch }));
    const fwd = FORWARD_LOCAL.clone().applyQuaternion(p.quaternion);
    const expected = lookDirection(angles);
    expect(fwd.x).toBeCloseTo(expected.x, 9);
    expect(fwd.y).toBeCloseTo(expected.y, 9);
    expect(fwd.z).toBeCloseTo(expected.z, 9);
  });

  it('el rumbo del barco gira la vista con él (yaw local 0 mira hacia la proa del barco)', () => {
    const heading = 0.5;
    const shipQ = new Quaternion().setFromEuler(new Euler(0, heading, 0, 'YXZ'));
    const p = pose(new Vector3(), shipQ, view());
    const fwd = FORWARD_LOCAL.clone().applyQuaternion(p.quaternion);
    expect(fwd.x).toBeCloseTo(Math.sin(heading), 9);
    expect(fwd.z).toBeCloseTo(Math.cos(heading), 9);
  });

  it('los ojos siguen la pose completa del barco: pies a 1 m de la quilla con rumbo 90° van a +x', () => {
    const shipQ = new Quaternion().setFromEuler(new Euler(0, Math.PI / 2, 0, 'YXZ'));
    const p = pose(new Vector3(10, 2, -3), shipQ, view({ feet: { x: 0, y: 0, z: 1 } }));
    expect(p.position.x).toBeCloseTo(11, 9);
    expect(p.position.y).toBeCloseTo(2 + TUNING.player.eyeHeightM, 9);
    expect(p.position.z).toBeCloseTo(-3, 9);
  });

  it('el roll del barco llega a la cámara al 50 % (TUNING.camera.rollFactor)', () => {
    const roll = 0.4;
    const shipQ = new Quaternion().setFromEuler(new Euler(0, 0, roll, 'YXZ'));
    const p = pose(new Vector3(), shipQ, view());
    const right = new Vector3(1, 0, 0).applyQuaternion(p.quaternion);
    expect(TUNING.camera.rollFactor).toBe(0.5);
    expect(Math.abs(right.y)).toBeCloseTo(Math.sin(roll * TUNING.camera.rollFactor), 9);
  });

  it('sin roll la orientación no cambia con el balanceo del barco en cabeceo', () => {
    const shipQ = new Quaternion().setFromEuler(new Euler(0.2, 0, 0, 'YXZ'));
    const p = pose(new Vector3(), shipQ, view());
    const right = new Vector3(1, 0, 0).applyQuaternion(p.quaternion);
    expect(right.y).toBeCloseTo(0, 9);
  });

  it('el balanceo de cabeza sube y baja los ojos 0,03 m por zancada', () => {
    const stride = TUNING.camera.headBobStrideM;
    expect(headBobOffsetM(0)).toBeCloseTo(0, 12);
    expect(headBobOffsetM(stride / 4)).toBeCloseTo(TUNING.camera.headBobM, 12);
    const p = pose(new Vector3(), IDENTITY, view({ walkedM: stride / 4 }));
    expect(p.position.y).toBeCloseTo(TUNING.player.eyeHeightM + 0.03, 9);
  });
});

describe('interpolación de la vista del jugador', () => {
  const prev = view({ feet: { x: 0, y: 0, z: 0 }, yaw: 0.2, pitch: 0.1, walkedM: 1 });
  const curr = view({ feet: { x: 2, y: 0, z: 4 }, yaw: 0.6, pitch: -0.1, walkedM: 3 });

  it('alpha 0 da el tick previo y alpha 1 el actual', () => {
    expect(lerpPlayerView(prev, curr, 0)).toEqual(prev);
    const end = lerpPlayerView(prev, curr, 1);
    expect(end.feet).toEqual(curr.feet);
    expect(end.yaw).toBeCloseTo(curr.yaw, 12);
    expect(end.pitch).toBeCloseTo(curr.pitch, 12);
    expect(end.walkedM).toBeCloseTo(curr.walkedM, 12);
  });

  it('alpha 0,25 interpola los pies linealmente', () => {
    const mid = lerpPlayerView(prev, curr, 0.25);
    expect(mid.feet.x).toBeCloseTo(0.5, 12);
    expect(mid.feet.z).toBeCloseTo(1, 12);
  });

  it('el giro cruza ±π por el camino corto, sin dar la vuelta entera', () => {
    const a = view({ yaw: 3.0 });
    const b = view({ yaw: -3.0 });
    const mid = lerpPlayerView(a, b, 0.5);
    // Punto medio entre 3,0 y -3,0 por el camino corto: ±π (cos = -1).
    expect(Math.cos(mid.yaw)).toBeCloseTo(-1, 9);
  });

  it('alpha fuera de [0, 1] se limita', () => {
    expect(lerpPlayerView(prev, curr, 2).feet).toEqual(curr.feet);
    expect(lerpPlayerView(prev, curr, -1).feet).toEqual(prev.feet);
  });
});

describe('CameraRig en primera persona', () => {
  function fakeCamera(): PerspectiveCamera {
    const cam = new PerspectiveCamera();
    return cam;
  }

  it('por defecto (modo game) aplica la pose del jugador', () => {
    const cam = fakeCamera();
    const rig = new CameraRig(cam, true);
    rig.applyFirstPerson(new Vector3(1, 2, 3), new Quaternion());
    expect(cam.position.toArray()).toEqual([1, 2, 3]);
    expect(rig.isPinned).toBe(false);
  });

  it('un preset fija la cámara: la pose del jugador ya no la mueve', () => {
    const cam = fakeCamera();
    const rig = new CameraRig(cam, true);
    rig.setPreset('ship-side');
    expect(rig.isPinned).toBe(true);
    const before = cam.position.clone();
    rig.applyFirstPerson(new Vector3(50, 50, 50), new Quaternion());
    expect(cam.position.equals(before)).toBe(true);
  });

  it('F1 libera el preset y devuelve la cámara a primera persona', () => {
    const cam = fakeCamera();
    const rig = new CameraRig(cam, true);
    rig.setPreset('ship-side');
    rig.toggleDebugFly(); // debugFly
    rig.toggleDebugFly(); // vuelta a game
    expect(rig.isPinned).toBe(false);
    rig.applyFirstPerson(new Vector3(7, 1, 0), new Quaternion());
    expect(cam.position.toArray()).toEqual([7, 1, 0]);
  });

  it('en debugFly la pose del jugador no mueve la cámara', () => {
    const cam = fakeCamera();
    const rig = new CameraRig(cam, true);
    rig.toggleDebugFly();
    rig.applyFirstPerson(new Vector3(9, 9, 9), new Quaternion());
    expect(cam.position.toArray()).toEqual([0, 0, 0]);
  });
});
