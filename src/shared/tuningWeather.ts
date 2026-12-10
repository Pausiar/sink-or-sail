// Números de viento y tormentas (PLAN §2.2). Archivo propio de M3.1: se fusionará en tuning.ts.
// Los ángulos van en grados, como en el plan; weather.ts los pasa a radianes.

export const WEATHER_TUNING = {
  wind: {
    // Fuerza base por semilla: U(4, 11) m/s (media 7,5). Las ráfagas la modulan ±25 %.
    baseSpeedMinMs: 4,
    baseSpeedMaxMs: 11,
    gustFraction: 0.25,
    gustPeriodMinS: 6,
    gustPeriodMaxS: 14,
    // Paseo de la dirección: cada 90 s un nuevo desplazamiento U(-25°, 25°) respecto a la base.
    walkAmplitudeDeg: 25,
    walkIntervalS: 90,
    // El cambio se interpola en al menos 20 s; si es grande, tarda lo necesario para no pasar de maxTurnRateDegPerS.
    walkRampS: 20,
    maxTurnRateDegPerS: 2,
    // La dirección base nunca a menos de 40° de la dirección de la que vendría el viento desde el rumbo al puerto.
    portNoGoDeg: 40,
    portNoGoTurnDeg: 60,
  },
  storms: {
    startMinS: 360,
    startMaxS: 1320,
    durationMinS: 120,
    durationMaxS: 180,
    windSpeedMinMs: 18,
    windSpeedMaxMs: 24,
    waveScale: 2.8,
    secondStormChance: 0.5,
    placementAttempts: 20,
  },
};
