// Olas Gerstner de aguas profundas, compartidas por física (CPU) y render (GPU).
// Pura: sin reloj, sin RNG global ni DOM. Todos los números de diseño salen de TUNING.waves.
//
// Convenciones: x y z en el plano horizontal, y vertical. windDir en radianes sobre (x, z):
// la dirección de la ola i es (cos(windDir + offset_i), sin(windDir + offset_i)).
// Fase de la ola i: theta = k*(D·x0) - omega*t, con k = 2*PI/lambda y omega = k*c.

import { TUNING } from './tuning';

/** Vector 3D en coordenadas de mundo. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Parámetros de una ola (ya con la amplitud de la meteorología normal, waveScale = 1). */
export interface WaveParams {
  /** Desfase de dirección respecto al viento base (radianes). */
  angleOffset: number;
  /** Longitud de onda (m). */
  wavelength: number;
  /** Amplitud vertical (m) con waveScale = 1. */
  amplitude: number;
  /** Pendiente de esta ola (Q*k*A). La suma de todas es TUNING.waves.steepnessTotal. */
  steepness: number;
  /** Velocidad de fase de aguas profundas c = sqrt(g*lambda/(2*PI)) (m/s). */
  speed: number;
}

const TWO_PI = 2 * Math.PI;
const WAVE_CFG = TUNING.waves;
const WAVE_COUNT = WAVE_CFG.wavelengthsM.length;
const DEG_TO_RAD = Math.PI / 180;

/** Las 4 olas Gerstner. Datos puros: sirven también para generar el GLSL del océano. */
export const WAVES: readonly WaveParams[] = WAVE_CFG.wavelengthsM.map((wavelength, i) => ({
  angleOffset: (WAVE_CFG.angleOffsetsDeg[i] ?? 0) * DEG_TO_RAD,
  wavelength,
  amplitude: WAVE_CFG.normalLargestAmplitudeM * (WAVE_CFG.relativeAmplitudes[i] ?? 0),
  steepness: WAVE_CFG.steepnessTotal / WAVE_COUNT,
  speed: Math.sqrt((WAVE_CFG.gravityMs2 * wavelength) / TWO_PI),
}));

/** Multiplicador de amplitud por meteorología (clear | overcast | storm | dusk). */
export const WAVE_SCALE = WAVE_CFG.waveScale;

/** Estado de una evaluación: desplazamiento y derivadas respecto a (x0, z0). */
interface WaveSample {
  dx: number;
  dy: number;
  dz: number;
  dxdx: number;
  dydx: number;
  dzdx: number;
  dxdz: number;
  dydz: number;
  dzdz: number;
}

/**
 * Evalúa desplazamiento y derivadas en (x0, z0).
 * Horizontal: chop = min(waveScale, 1) para que la pendiente total nunca pase de steepnessTotal.
 * Vertical: amplitud escalada por waveScale.
 */
function sampleWaves(x0: number, z0: number, t: number, waveScale: number, windDir: number): WaveSample {
  const chop = Math.min(waveScale, 1);
  const s: WaveSample = { dx: 0, dy: 0, dz: 0, dxdx: 0, dydx: 0, dzdx: 0, dxdz: 0, dydz: 0, dzdz: 0 };
  for (const w of WAVES) {
    const k = TWO_PI / w.wavelength;
    const angle = windDir + w.angleOffset;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const phase = k * (dirX * x0 + dirZ * z0) - k * w.speed * t;
    const sinP = Math.sin(phase);
    const cosP = Math.cos(phase);
    const horiz = chop * w.steepness; // Q*A*k
    const vert = waveScale * w.amplitude;
    // Horizontal = (Q*A) * D * cos(theta); Q*A = steepness / k.
    const qa = horiz / k;
    s.dx += qa * dirX * cosP;
    s.dz += qa * dirZ * cosP;
    s.dy += vert * sinP;
    // Derivadas: d(cos theta)/dx0 = -k*Dx*sin theta; d(sin theta)/dx0 = k*Dx*cos theta.
    s.dxdx -= horiz * dirX * dirX * sinP;
    s.dzdx -= horiz * dirZ * dirX * sinP;
    s.dydx += vert * k * dirX * cosP;
    s.dxdz -= horiz * dirX * dirZ * sinP;
    s.dzdz -= horiz * dirZ * dirZ * sinP;
    s.dydz += vert * k * dirZ * cosP;
  }
  return s;
}

/**
 * Desplazamiento Gerstner del punto de reposo (x0, z0) en el tiempo t.
 * La posición desplazada es (x0 + d.x, d.y, z0 + d.z).
 */
export function gerstnerDisplace(
  x0: number,
  z0: number,
  t: number,
  waveScale: number,
  windDir: number,
): Vec3 {
  const s = sampleWaves(x0, z0, t, waveScale, windDir);
  return { x: s.dx, y: s.dy, z: s.dz };
}

/** Invierte el desplazamiento horizontal: devuelve el punto de reposo (x0, z0) cuyo desplazado cae en (x, z). */
function restPoint(
  x: number,
  z: number,
  t: number,
  waveScale: number,
  windDir: number,
): { x0: number; z0: number; s: WaveSample } {
  const FIXED_POINT_ITERATIONS = 3;
  let x0 = x;
  let z0 = z;
  for (let i = 0; i < FIXED_POINT_ITERATIONS; i++) {
    const s = sampleWaves(x0, z0, t, waveScale, windDir);
    x0 = x - s.dx;
    z0 = z - s.dz;
  }
  return { x0, z0, s: sampleWaves(x0, z0, t, waveScale, windDir) };
}

/** Altura de la superficie del mar en (x, z) y tiempo t (punto fijo de 3 iteraciones). */
export function waterHeightAt(x: number, z: number, t: number, waveScale: number, windDir: number): number {
  return restPoint(x, z, t, waveScale, windDir).s.dy;
}

/** Normal unitaria (hacia arriba) de la superficie en (x, z) y tiempo t. */
export function waterNormalAt(x: number, z: number, t: number, waveScale: number, windDir: number): Vec3 {
  const { s } = restPoint(x, z, t, waveScale, windDir);
  // Tangentes de la superficie parametrizada por (x0, z0).
  const tx = { x: 1 + s.dxdx, y: s.dydx, z: s.dzdx };
  const tz = { x: s.dxdz, y: s.dydz, z: 1 + s.dzdz };
  // n = tz x tx: en reposo da (0, 1, 0).
  const nx = tz.y * tx.z - tz.z * tx.y;
  const ny = tz.z * tx.x - tz.x * tx.z;
  const nz = tz.x * tx.y - tz.y * tx.x;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  return { x: nx / len, y: ny / len, z: nz / len };
}
