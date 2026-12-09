// Utilidades matemáticas puras, compartidas por sim y cliente.

/** Limita x al intervalo [min,max]. */
export function clamp(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

/** Interpolación lineal entre a y b con factor t (sin limitar). */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Suavizado exponencial independiente del paso: tiende a target con tasa lambda. */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

/** Normaliza un ángulo en radianes al intervalo [-PI,PI). */
export function wrapAngle(a: number): number {
  const TWO_PI = 2 * Math.PI;
  let r = (a + Math.PI) % TWO_PI;
  if (r < 0) r += TWO_PI;
  return r - Math.PI;
}
