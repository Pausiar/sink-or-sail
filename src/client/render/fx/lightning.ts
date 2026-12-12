import * as THREE from 'three';
import type { Storm } from '../../../sim/world/weather';
import { hash01 } from '../views/enemyViews';

/**
 * Rayos de tormenta: los destellos caen en instantes fijos del reloj de la SIM (cada 4 s dentro de la tormenta,
 * desplazados por hash), así que son los mismos en cada partida y en cada captura. Cada destello dura 0,25 s:
 * luz puntual sobre el barco y un velo blanco en pantalla (DOM, solo cliente).
 */
const PERIOD_S = 4;
const FLASH_S = 0.25;
/** Candela de la luz puntual en el pico del destello. */
const LIGHT_PEAK_CD = 900;
/** Opacidad máxima del velo en el pico. */
const VEIL_PEAK = 0.55;

export function flashTimeS(storm: Storm, k: number): number {
  return storm.startS + k * PERIOD_S + hash01(k + 17) * (PERIOD_S - 1);
}

/** Intensidad 0..1 del destello activo en `simTimeS` (1 en el instante del destello, cae a 0 en 0,25 s). Pura. */
export function flashIntensity(storm: Storm | null, simTimeS: number): number {
  if (!storm || simTimeS < storm.startS || simTimeS > storm.startS + storm.durationS) return 0;
  const k = Math.floor((simTimeS - storm.startS) / PERIOD_S);
  const dt = simTimeS - flashTimeS(storm, k);
  if (dt < 0 || dt >= FLASH_S) return 0;
  return 1 - dt / FLASH_S;
}

export class LightningView {
  private readonly light: THREE.PointLight;
  private readonly veil: HTMLDivElement | null;
  private last = 0;

  constructor(scene: THREE.Scene) {
    this.light = new THREE.PointLight(0xdfe8ff, 0, 400, 1.2);
    scene.add(this.light);
    this.veil = typeof document !== 'undefined' ? document.createElement('div') : null;
    if (this.veil) {
      this.veil.style.cssText = 'position:fixed;inset:0;background:#f4f8ff;opacity:0;pointer-events:none;z-index:5;';
      document.body.appendChild(this.veil);
    }
  }

  /** `anchor` = punto del barco; la luz cae desde el cielo, 40 m a proa y 60 m de altura. */
  update(storm: Storm | null, simTimeS: number, anchor: { x: number; y: number; z: number }): number {
    const I = flashIntensity(storm, simTimeS);
    this.light.intensity = I * LIGHT_PEAK_CD;
    this.light.position.set(anchor.x + 40, anchor.y + 60, anchor.z);
    if (this.veil) this.veil.style.opacity = String(I * VEIL_PEAK);
    this.last = I;
    return I;
  }

  lastIntensity(): number {
    return this.last;
  }

  dispose(): void {
    this.veil?.remove();
  }
}
