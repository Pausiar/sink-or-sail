// Constantes de la vela (PLAN.md §2.3, M3.2). Archivo propio para no tocar tuning.ts mientras otros agentes trabajan en él.
// Decisión: se fusionará en tuning.ts después (anotado en NOTES.md).

/** Tabla por tramos lineales: [ángulo del viento aparente respecto a proa (grados, 0..180), valor]. */
export type PiecewiseTable = readonly (readonly [number, number])[];

export const SAIL_TUNING = {
  /** Densidad del aire (kg/m^3). */
  airDensityKgM3: 1.225,
  /** Área de la vela mayor (m^2). */
  areaM2: 42,
  /** Altura del centro vélico sobre la cubierta (m). */
  centerHeightAboveDeckM: 5,
  /** Fuerza lateral (escora) como fracción de la fuerza de avance. */
  lateralFraction: 0.25,
  /** Velocidad máxima del barco (m/s). Por encima, el empuje es 0. */
  maxSpeedMs: 7.5,
  /** Fracción de maxSpeedMs desde la que el empuje empieza a reducirse (cap suave). */
  capStartFraction: 0.8,
  /** Cdrive(ángulo del viento aparente en grados): zona muerta 0–40°, 0,9 a 70°, 1,0 en 100–130°, 0,75 a 180°. */
  cdriveKnotsDeg: [
    [0, 0],
    [40, 0],
    [70, 0.9],
    [100, 1],
    [130, 1],
    [180, 0.75],
  ] as PiecewiseTable,
  /** Viento real de referencia de la polar (m/s). */
  polarReferenceWindMs: 8,
  /** Polar objetivo (§2.3) a viento de referencia: [ángulo del viento real (grados), velocidad (m/s)]. */
  polarKnotsDeg: [
    [40, 0],
    [45, 2.8],
    [90, 4.6],
    [135, 5.2],
    [180, 4.0],
  ] as PiecewiseTable,
} as const;
