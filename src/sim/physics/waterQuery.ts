// Consulta del agua en coordenadas de mundo para la física (PLAN.md §1.7, M2.3).
// Envuelve waterHeightAt / waterNormalAt de src/shared/waves.ts con el tiempo de la sim y la meteorología.
// Pura: el estado de clima entra por parámetro.

import { waterHeightAt, waterNormalAt, type Vec3 } from '../../shared/waves';

/** Estado del agua que depende de la sim: tiempo (s), multiplicador de olas y dirección del viento (rad). */
export interface WaterEnv {
  readonly timeS: number;
  readonly waveScale: number;
  readonly windDir: number;
}

/** Altura de la superficie del mar en (x, z) de mundo. */
export function waterHeightWorld(env: WaterEnv, x: number, z: number): number {
  return waterHeightAt(x, z, env.timeS, env.waveScale, env.windDir);
}

/** Normal unitaria (hacia arriba) de la superficie del mar en (x, z) de mundo. */
export function waterNormalWorld(env: WaterEnv, x: number, z: number): Vec3 {
  return waterNormalAt(x, z, env.timeS, env.waveScale, env.windDir);
}
