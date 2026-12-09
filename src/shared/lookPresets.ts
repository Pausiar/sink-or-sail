/**
 * Presets de look (cielo, sol, luz hemisférica, niebla, exposición).
 * Viven aquí y no en tuning.ts para no pisar a otros agentes (decisión en NOTES.md).
 * Sin dependencias de three: son datos puros.
 */

export const LOOK_NAMES = ['clear', 'overcast', 'storm', 'dusk'] as const;
export type LookName = (typeof LOOK_NAMES)[number];

/** Vector unitario hacia el sol en coordenadas del mundo (x, y, z). */
export type SunDirection = readonly [number, number, number];

export interface LookPreset {
  /** Elevación solar sobre el horizonte (grados). */
  readonly sunElevationDeg: number;
  /** Azimut solar (grados, 0 = +Z, sentido horario visto desde arriba). */
  readonly sunAzimuthDeg: number;
  readonly sunColor: string;
  readonly sunIntensity: number;
  /** Multiplicador del disco y halo solar en el cielo (0 = sol oculto por nubes). */
  readonly sunVisibility: number;
  readonly hemiSkyColor: string;
  readonly hemiGroundColor: string;
  readonly hemiIntensity: number;
  /** Color de niebla. Es también el color del horizonte del cielo para que el horizonte funda sin línea. */
  readonly fogColor: string;
  readonly fogDensity: number;
  /** Color del cenit del cielo. */
  readonly zenithColor: string;
  readonly exposure: number;
}

/** Elevación solar por defecto de todos los presets salvo donde se indique lo contrario. */
export const SUN_ELEVATION_DEG_DEFAULT = 35;

export const LOOK_PRESETS: Readonly<Record<LookName, LookPreset>> = {
  clear: {
    sunElevationDeg: SUN_ELEVATION_DEG_DEFAULT,
    sunAzimuthDeg: 200,
    sunColor: '#fff1dc',
    sunIntensity: 3.0,
    sunVisibility: 1,
    hemiSkyColor: '#bcd7ff',
    hemiGroundColor: '#2a3b45',
    hemiIntensity: 0.6,
    fogColor: '#b7d4ee',
    fogDensity: 0.0009,
    zenithColor: '#2f67b0',
    exposure: 0.9,
  },
  overcast: {
    sunElevationDeg: SUN_ELEVATION_DEG_DEFAULT,
    sunAzimuthDeg: 200,
    sunColor: '#e8eef2',
    sunIntensity: 1.4,
    sunVisibility: 0.15,
    hemiSkyColor: '#c5ccd3',
    hemiGroundColor: '#3a444b',
    hemiIntensity: 0.8,
    fogColor: '#9aa7b1',
    fogDensity: 0.0016,
    zenithColor: '#5f6c76',
    exposure: 0.9,
  },
  storm: {
    sunElevationDeg: 25,
    sunAzimuthDeg: 200,
    sunColor: '#9aa6b0',
    sunIntensity: 0.7,
    sunVisibility: 0,
    hemiSkyColor: '#6f7f8c',
    hemiGroundColor: '#1d262c',
    hemiIntensity: 0.5,
    fogColor: '#56636d',
    fogDensity: 0.004,
    zenithColor: '#2a343c',
    exposure: 0.9,
  },
  dusk: {
    sunElevationDeg: 6,
    sunAzimuthDeg: 250,
    sunColor: '#ffb27a',
    sunIntensity: 2.2,
    sunVisibility: 1,
    hemiSkyColor: '#9fb3cf',
    hemiGroundColor: '#2b2a33',
    hemiIntensity: 0.5,
    fogColor: '#e6a27a',
    fogDensity: 0.0012,
    zenithColor: '#3d4a7a',
    exposure: 0.9,
  },
};

/** Constantes de render del cielo y de la luz (no son números de diseño de juego). */
export const SKY_LOOK = {
  /** Coseno del radio del disco solar (~0,028 rad) y ancho del borde. */
  sunDiskCos: 0.9996,
  sunDiskEdge: 0.0002,
  /** Ganancia HDR del disco solar. */
  sunDiskGain: 40,
  /** Halo: potencia del coseno y ganancia. */
  haloPower: 200,
  haloGain: 0.5,
  /** Curva del gradiente horizonte -> cenit (menor = banda de horizonte más ancha). */
  horizonCurve: 0.45,
  /** Distancia de la luz direccional al origen (m). */
  sunDistance: 100,
  /** Frustum ortográfico de sombras y resolución del mapa. */
  shadowHalfExtent: 30,
  shadowMapSize: 2048,
} as const;

/**
 * Dirección hacia el sol a partir de elevación y azimut (grados).
 * Y es la vertical; el azimut 0 apunta a +Z.
 */
export function sunDirection(elevationDeg: number, azimuthDeg: number): SunDirection {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  const c = Math.cos(el);
  return [c * Math.sin(az), Math.sin(el), c * Math.cos(az)];
}

/** Dirección del sol de un preset. */
export function presetSunDirection(preset: LookPreset): SunDirection {
  return sunDirection(preset.sunElevationDeg, preset.sunAzimuthDeg);
}
