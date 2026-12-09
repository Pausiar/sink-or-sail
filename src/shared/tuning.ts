/** Constantes de diseño ajustables. Ningún sistema debe usar números de diseño sueltos. */
export const TUNING = {
  /** Velocidad del sistema de prueba "spinner" (rad/s). */
  spinnerSpeedRadPerS: 0.5,
  /** Gravedad vertical del mundo físico (m/s^2). */
  gravityY: -9.81,
} as const;
