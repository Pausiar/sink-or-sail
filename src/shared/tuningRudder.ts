/**
 * Constantes del timón (PLAN.md §2.3, M3.3). Temporal: se fusionará en tuning.ts más adelante.
 * Ningún sistema debe usar números de diseño del timón sueltos.
 */
export const RUDDER_TUNING = {
  /** Ángulo máximo del timón a cada banda (grados, ±). */
  maxAngleDeg: 35,
  /** Velocidad máxima de giro de la rueda (grados/s). */
  wheelRateDegPerS: 60,
  /** Velocidad longitudinal mínima para que el timón gire el barco (m/s). Por debajo, par nulo. */
  minSpeedMs: 0.15,
  /**
   * Ganancia del par de guiñada: T = gain · v_long² · sin(ángulo) (N·m / (m²/s²)).
   * Calibrada para diámetro de giro ≈ 70 m a 4,5 m/s con timón a tope (ver NOTES.md, M3.3).
   */
  torqueGainNmPerM2S2: 1110,
} as const;
