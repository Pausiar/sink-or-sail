// Boyancia por puntos, empuje de reserva, amortiguación y arrastre del barco (PLAN.md §1.7, M2.3).
// Función pura: sin Rapier ni reloj. Recibe la pose del cuerpo y la altura del agua; devuelve las fuerzas
// en coordenadas de mundo para que el cuerpo las aplique con addForceAtPoint / addTorque.

import { TUNING } from '../../shared/tuning';
import { clamp } from '../../shared/math';
import { SHIP_SHAPE } from '../ship/shipShape';

/** Vector 3D en coordenadas de mundo (m, N, m/s...). */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Cuaternión unitario (x, y, z, w). */
export interface Quat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

/** Estado del cuerpo necesario para calcular fuerzas. `pos` es el origen del cuerpo (quilla central). */
export interface HydroBody {
  readonly pos: Vec3;
  readonly quat: Quat;
  /** Centro de masas en coordenadas locales del cuerpo (m). */
  readonly comLocal: Vec3;
  /** Velocidad lineal del centro de masas (m/s). */
  readonly linvel: Vec3;
  /** Velocidad angular (rad/s). */
  readonly angvel: Vec3;
}

/** Fuerza aplicada en un punto de mundo. */
export interface HydroForce {
  readonly point: Vec3;
  readonly force: Vec3;
}

/** Resultado de un tick hidrodinámico. */
export interface HydroOutput {
  /** Fuerzas en puntos de mundo (boyancia, reserva, amortiguación y arrastre lineal). */
  readonly forces: HydroForce[];
  /** Par angular de arrastre (N·m). */
  readonly torque: Vec3;
  /** Fracción de volumen de boyancia sumergido (0..1). */
  readonly submergedFraction: number;
}

/** Densidad del agua (kg/m^3) y gravedad (m/s^2), de TUNING. */
const RHO = TUNING.ship.waterDensityKgM3;
const G = -TUNING.gravityY;

/** Rota un vector local por el cuaternión (producto q v q*). */
export function rotateByQuat(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

/** Normaliza el vector horizontal (x, z) de v; si es casi nulo, devuelve (fallback). */
function horizontalUnit(v: Vec3, fallback: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.z);
  if (len < 1e-9) return fallback;
  return { x: v.x / len, y: 0, z: v.z / len };
}

/**
 * Calcula las fuerzas hidrodinámicas del tick.
 * `waterY(x, z)` devuelve la altura de la superficie del agua en coordenadas de mundo.
 */
export function computeHydrodynamics(body: HydroBody, waterY: (x: number, z: number) => number): HydroOutput {
  const { pos, quat } = body;
  const com = add(pos, rotateByQuat(quat, body.comLocal));
  const forces: HydroForce[] = [];
  let submergedVolume = 0;
  let totalVolume = 0;

  for (const bp of SHIP_SHAPE.buoyancyPoints) {
    // Punto del volumen sumergible: centroide de la celda en mundo y su base.
    const pc = add(pos, rotateByQuat(quat, bp.position));
    const baseWorldY = add(pos, rotateByQuat(quat, { x: bp.position.x, y: bp.baseY, z: bp.position.z })).y;
    const surface = waterY(pc.x, pc.z);
    const vPoint = add(body.linvel, cross(body.angvel, { x: pc.x - com.x, y: pc.y - com.y, z: pc.z - com.z }));

    // Boyancia de la parte bajo la flotación de diseño (fracción sumergida lineal en la altura de la celda).
    const frac = clamp((surface - baseWorldY) / bp.heightM, 0, 1);
    const damp = TUNING.ship.buoyDampNsPerM * frac * vPoint.y;
    forces.push({
      point: pc,
      force: { x: 0, y: RHO * G * bp.volumeM3 * frac - damp, z: 0 },
    });
    submergedVolume += bp.volumeM3 * frac;
    totalVolume += bp.volumeM3;

    // Empuje de reserva: entre la flotación de diseño y la cubierta, con el ancho real del casco.
    const pr = add(pos, rotateByQuat(quat, bp.reservePosition));
    const reserveBaseY = add(pos, rotateByQuat(quat, { x: bp.reservePosition.x, y: SHIP_SHAPE.draftM, z: bp.reservePosition.z })).y;
    const reserveH = SHIP_SHAPE.deckY - SHIP_SHAPE.draftM;
    const fracRes = clamp((waterY(pr.x, pr.z) - reserveBaseY) / reserveH, 0, 1);
    if (bp.reserveVolumeM3 > 0) {
      const vRes = add(body.linvel, cross(body.angvel, { x: pr.x - com.x, y: pr.y - com.y, z: pr.z - com.z }));
      const dampRes = TUNING.ship.buoyDampNsPerM * fracRes * vRes.y;
      forces.push({
        point: pr,
        force: { x: 0, y: RHO * G * bp.reserveVolumeM3 * fracRes - dampRes, z: 0 },
      });
    }
  }

  // Fracción sumergida total: escala el arrastre (0 fuera del agua, 1 con el casco entero bajo la flotación).
  const fracTotal = totalVolume > 0 ? clamp(submergedVolume / totalVolume, 0, 1) : 0;

  // Arrastre lineal anisótropo en el plano horizontal, sobre la velocidad relativa al agua (agua en reposo horizontal).
  const fwdAxis = rotateByQuat(quat, { x: 0, y: 0, z: 1 });
  const rightAxis = rotateByQuat(quat, { x: 1, y: 0, z: 0 });
  const fwdH = horizontalUnit(fwdAxis, { x: 0, y: 0, z: 1 });
  const rightH = horizontalUnit(rightAxis, { x: 1, y: 0, z: 0 });
  const vH = { x: body.linvel.x, y: 0, z: body.linvel.z };
  const vLong = vH.x * fwdH.x + vH.z * fwdH.z;
  const vLat = vH.x * rightH.x + vH.z * rightH.z;
  // PLAN §1.7: F = −(k_lin·v + k_quad·v|v|) por eje (el término cuadrático frena la alta velocidad).
  const fLong = TUNING.ship.dragLongNsPerM * vLong + TUNING.ship.dragLongQuad * vLong * Math.abs(vLong);
  const fLat = TUNING.ship.dragLatNsPerM * vLat + TUNING.ship.dragLatQuad * vLat * Math.abs(vLat);
  const dragForce: Vec3 = {
    x: -fracTotal * (fLong * fwdH.x + fLat * rightH.x),
    y: 0,
    z: -fracTotal * (fLong * fwdH.z + fLat * rightH.z),
  };
  forces.push({ point: com, force: dragForce });

  // Arrastre angular: frena el giro (no gira como peonza en el agua).
  const torque: Vec3 = {
    x: -fracTotal * TUNING.ship.dragAngNmsPerRad * body.angvel.x,
    y: -fracTotal * TUNING.ship.dragAngYawNmsPerRad * body.angvel.y,
    z: -fracTotal * TUNING.ship.dragAngNmsPerRad * body.angvel.z,
  };

  return { forces, torque, submergedFraction: fracTotal };
}
