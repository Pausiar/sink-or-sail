// Fuerza de la vela mayor (PLAN.md §2.3, M3.2). Función pura: sin Rapier ni reloj.
// Ejes de mundo: x y z horizontales, y arriba. Ejes del barco: z = proa, x = estribor.
// Convención: awaRad = ángulo del viento APARENTE respecto a la proa (solo diagnóstico, + estribor).
// Cdrive usa el ángulo del viento VERDADERO (decisión de diseño, NOTES.md M3.5); la magnitud usa el aparente.
// Signo: positivo si el viento aparente viene por estribor.

import { clamp } from '../../shared/math';
import { TUNING, type PiecewiseTable } from '../../shared/tuning';
import { rotateByQuat, type Quat, type Vec3 } from '../physics/buoyancy';
import { SHIP_SHAPE } from './shipShape';

/** Entrada de la fuerza de vela. */
export interface SailInput {
  /** Velocidad del viento real en mundo (m/s). Solo se usan x y z. */
  readonly windVel: Vec3;
  /** Velocidad del barco en mundo (m/s). Solo se usan x y z. */
  readonly shipVel: Vec3;
  /** Origen del barco en mundo (quilla central). */
  readonly shipPos: Vec3;
  /** Orientación del barco en mundo. */
  readonly headingQuat: Quat;
  /** Izado de la vela, 0..1. */
  readonly hoist: number;
  /** Ángulo de la botavara (rad). Reservado: la escota es automática (§2.3) y no cambia la fuerza en M3.2. */
  readonly boomAngle?: number;
  /** Multiplicador del área de la vela (mejoras, M11.2). Sin valor = 1. */
  readonly areaFactor?: number;
}

/** Resultado de la fuerza de vela. */
export interface SailOutput {
  /** Fuerza en mundo (N). y siempre 0. */
  readonly force: Vec3;
  /** Punto de aplicación en mundo: centro vélico (5 m sobre la cubierta, sobre el mástil). */
  readonly point: Vec3;
  readonly diag: {
    /** Ángulo del viento aparente respecto a la proa (rad, con signo: + estribor). 0 si no hay viento aparente. */
    readonly awaRad: number;
    /** Velocidad del viento aparente (m/s). */
    readonly awsMs: number;
    /** Coeficiente de empuje usado (0..1). */
    readonly cdrive: number;
  };
}

/** Módulo mínimo que se considera viento aparente nulo (m/s). */
const EPS_WIND_MS = 1e-9;

/** Interpolación lineal en una tabla de tramos ordenada por la primera columna. Fuera de rango, se satura. */
function interpTable(table: PiecewiseTable, x: number): number {
  const first = table[0];
  const last = table[table.length - 1];
  if (!first || !last) return 0;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < table.length; i++) {
    const p1 = table[i];
    const p0 = table[i - 1];
    if (!p0 || !p1) break;
    if (x <= p1[0]) {
      return p0[1] + ((p1[1] - p0[1]) * (x - p0[0])) / (p1[0] - p0[0]);
    }
  }
  return last[1];
}

/** Cdrive (0..1) para un ángulo del viento aparente respecto a proa (rad). Usa |ángulo| (simétrico). */
export function cdriveAt(angleRad: number): number {
  const deg = (clamp(Math.abs(angleRad), 0, Math.PI) * 180) / Math.PI;
  return interpTable(TUNING.sail.cdriveKnotsDeg, deg);
}

/**
 * Velocidad objetivo de la polar (m/s) para un ángulo del viento real respecto a proa (rad) y una velocidad de viento (m/s).
 * La polar de §2.3 solo está dada a 8 m/s: se escala linealmente con la velocidad del viento (decisión, ver NOTES.md).
 */
export function polarSpeedTarget(twaRad: number, windSpeed: number): number {
  if (!(windSpeed > 0)) return 0;
  const deg = (clamp(Math.abs(twaRad), 0, Math.PI) * 180) / Math.PI;
  const atRef = interpTable(TUNING.sail.polarKnotsDeg, deg);
  return atRef * (windSpeed / TUNING.sail.polarReferenceWindMs);
}

/** Smoothstep de Hermite en [a, b]. */
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Vector horizontal unitario (x, z) de v; si es casi nulo, devuelve fallback. */
function horizontalUnit(v: Vec3, fallback: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.z);
  if (!(len > 1e-9)) return fallback;
  return { x: v.x / len, y: 0, z: v.z / len };
}

/** Centro vélico en coordenadas locales del barco: sobre el mástil, 5 m sobre la cubierta. */
const CE_LOCAL: Vec3 = {
  x: SHIP_SHAPE.mast.base.x,
  y: SHIP_SHAPE.deckY + TUNING.sail.centerHeightAboveDeckM,
  z: SHIP_SHAPE.mast.base.z,
};

/** Ángulo entre la proa y la dirección de la que viene el viento verdadero (rad, ≥ 0). */
function trueWindAngleRad(windVel: Vec3, twsMs: number, fwd: Vec3): number {
  const fromX = -windVel.x / twsMs;
  const fromZ = -windVel.z / twsMs;
  return Math.acos(clamp(fromX * fwd.x + fromZ * fwd.z, -1, 1));
}

/** Fuerza de la vela mayor en mundo, con su punto de aplicación y diagnóstico. */
export function computeSailForce(input: SailInput): SailOutput {
  const { shipPos, headingQuat: q } = input;
  const ceOffset = rotateByQuat(q, CE_LOCAL);
  const point: Vec3 = { x: shipPos.x + ceOffset.x, y: shipPos.y + ceOffset.y, z: shipPos.z + ceOffset.z };

  const hoist = Number.isFinite(input.hoist) ? clamp(input.hoist, 0, 1) : 0;
  // Viento aparente = viento real − velocidad del barco (solo horizontal).
  const awX = input.windVel.x - input.shipVel.x;
  const awZ = input.windVel.z - input.shipVel.z;
  const awsMs = Math.hypot(awX, awZ);

  if (hoist === 0 || !(awsMs > EPS_WIND_MS)) {
    return { force: { x: 0, y: 0, z: 0 }, point, diag: { awaRad: 0, awsMs: awsMs || 0, cdrive: 0 } };
  }

  const fwd = horizontalUnit(rotateByQuat(q, { x: 0, y: 0, z: 1 }), { x: 0, y: 0, z: 1 });
  const stb = horizontalUnit(rotateByQuat(q, { x: 1, y: 0, z: 0 }), { x: 1, y: 0, z: 0 });
  // Dirección de la que viene el viento aparente (horizontal).
  const fromX = -awX / awsMs;
  const fromZ = -awZ / awsMs;

  const cosPsi = clamp(fromX * fwd.x + fromZ * fwd.z, -1, 1);
  const sideComp = fromX * stb.x + fromZ * stb.z;
  const psi = Math.acos(cosPsi);
  const awaRad = sideComp < 0 ? -psi : psi;
  // Desviación de §2.3 (decisión de diseño, NOTES.md M3.5): Cdrive se indexa por el ÁNGULO DEL VIENTO VERDADERO
  // (TWA, lo que ve el jugador en el HUD). El viento aparente solo da la magnitud de la fuerza.
  const twsMs = Math.hypot(input.windVel.x, input.windVel.z);
  const cdrive = twsMs > EPS_WIND_MS ? cdriveAt(trueWindAngleRad(input.windVel, twsMs, fwd)) : 0;

  // Cap suave: el empuje cae a 0 al acercarse a la velocidad máxima del barco.
  const shipSpeed = Math.hypot(input.shipVel.x, input.shipVel.z);
  const cap = 1 - smoothstep(TUNING.sail.capStartFraction * TUNING.sail.maxSpeedMs, TUNING.sail.maxSpeedMs, shipSpeed);

  const area = TUNING.sail.areaM2 * (input.areaFactor ?? 1);
  const drive = 0.5 * TUNING.sail.airDensityKgM3 * area * hoist * awsMs * awsMs * cdrive * cap;
  // Escora: el viento empuja la vela a sotavento (opuesto al lado de donde viene el viento aparente).
  const heel = -Math.sign(sideComp) * TUNING.sail.lateralFraction * drive;

  return {
    force: {
      x: drive * fwd.x + heel * stb.x,
      y: 0,
      z: drive * fwd.z + heel * stb.z,
    },
    point,
    diag: { awaRad, awsMs, cdrive },
  };
}
