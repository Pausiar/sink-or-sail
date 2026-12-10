/**
 * Constantes del ancla (PLAN.md §2.3). Archivo propio para no tocar tuning.ts mientras otros
 * agentes trabajan en él; se fusionará en tuning.ts más adelante (ver NOTES.md).
 */
export const ANCHOR_TUNING = {
  /** Masa del barco usada para convertir fuerza en aceleración (kg). Copia de §2.3 (12 000 kg en vacío). */
  shipMassKg: 12000,
  /** Duración de la caída de la cadena/ancla hasta tocar fondo (s). */
  dropTimeS: 1.5,
  /** Duración de la subida hasta `up` (s). Con mejora serían 2 s. */
  raiseTimeS: 4,
  /** Holgura de cuerda: la fuerza solo actúa a partir de esta distancia (m). 5 m (no 25): ver NOTES.md. */
  ropeLengthM: 5,
  /** Rigidez del resorte de la cuerda tensa (N/m). */
  stiffnessNPerM: 20000,
  /** Amortiguación de la cuerda tensa (N·s/m) aplicada a la velocidad de estiramiento. */
  dampingNsPerM: 20000,
  /** Límite de la fuerza del ancla (N), para evitar explosiones numéricas. */
  maxForceN: 60000,
  /** Aceleración a partir de la cual el tirón del ancla emite ShipJolt (m/s²). */
  joltAccelThresholdMs2: 2,
} as const;
