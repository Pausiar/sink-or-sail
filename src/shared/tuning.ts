/** Constantes de diseño ajustables. Ningún sistema debe usar números de diseño sueltos. */
export const TUNING = {
  /** Velocidad del sistema de prueba "spinner" (rad/s). */
  spinnerSpeedRadPerS: 0.5,
  /** Gravedad vertical del mundo físico (m/s^2). */
  gravityY: -9.81,
  /** Cámara de depuración (debugFly, PLAN.md §1.4 y M1.4). */
  camera: {
    /** Velocidad de vuelo normal (m/s). */
    debugFlySpeedMs: 10,
    /** Velocidad de vuelo con Shift (m/s). */
    debugFlySpeedFastMs: 40,
    /** Límite de inclinación vertical (grados, ±). */
    pitchLimitDeg: 89,
    /** Radianes de giro por píxel de ratón con pointer lock. */
    mouseLookSensitivity: 0.002,
  },
  /** Olas Gerstner compartidas por CPU y GPU (PLAN.md §1.7 y §2.2). */
  waves: {
    /** Longitudes de onda (m). */
    wavelengthsM: [38, 21, 13, 7],
    /** Desfase de la dirección de cada ola respecto al viento base (grados). */
    angleOffsetsDeg: [0, 35, -50, 80],
    /** Amplitudes relativas a la ola mayor. */
    relativeAmplitudes: [1, 0.55, 0.3, 0.15],
    /** Amplitud de la ola mayor en meteorología normal (m). */
    normalLargestAmplitudeM: 0.55,
    /** Pendiente total repartida entre las olas (< 1 para que no se cierren bucles). */
    steepnessTotal: 0.8,
    /** Gravedad para la velocidad de fase de aguas profundas (m/s^2). */
    gravityMs2: 9.81,
    /** Multiplicador de amplitud por meteorología: calma 0,25 m, normal 0,55 m, tormenta 1,55 m en la ola mayor. */
    waveScale: {
      clear: 0.25 / 0.55,
      overcast: 1,
      storm: 1.55 / 0.55,
      dusk: 1,
    },
  },
} as const;
