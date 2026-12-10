// Indicador de depuración del barco (PLAN.md M3.5): velocidad, rumbo, viento, vela, rueda y ancla.
// Texto superpuesto que se actualiza por frame desde el estado de la sim. Solo existe en DEV o VITE_TEST.

import type { AnchorPhase } from '../../sim/ship/anchor';
import type { ShipControlsState } from '../../sim/ship/shipSystem';

/** Conversión de unidades para mostrar (no es un número de diseño): 1 m/s = 1,943844 nudos. */
const KNOTS_PER_MS = 1.943844;
const RAD_TO_DEG = 180 / Math.PI;

const ANCHOR_LABEL: Record<AnchorPhase, string> = {
  up: 'arriba',
  dropping: 'cayendo',
  down: 'echada',
  raising: 'subiendo',
};

/** Rumbo de brújula en grados (0° = +Z, 90° = +X, sentido horario) de un vector horizontal (x, z). */
function bearingDeg(x: number, z: number): number {
  return (Math.atan2(x, z) * RAD_TO_DEG + 360) % 360;
}

/** Indicador de texto en la esquina superior izquierda. */
export class DebugHud {
  private readonly el: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.style.cssText =
      'position:fixed;left:12px;top:12px;padding:6px 10px;font:13px/1.4 monospace,sans-serif;' +
      'color:#fff;background:rgba(0,0,0,0.45);border-radius:4px;pointer-events:none;user-select:none;white-space:pre;';
    parent.appendChild(this.el);
  }

  /** Muestra los controles y la navegación del barco vigentes. */
  update(c: ShipControlsState): void {
    const heading = bearingDeg(Math.cos(c.headingRad), Math.sin(c.headingRad));
    // El viento "viene de" el sentido opuesto a dirRad (hacia donde sopla).
    const windFrom = bearingDeg(-Math.cos(c.wind.dirRad), -Math.sin(c.wind.dirRad));
    this.el.textContent = [
      `Velocidad ${(c.speedMs * KNOTS_PER_MS).toFixed(1)} kn (${c.speedMs.toFixed(2)} m/s)`,
      `Rumbo ${heading.toFixed(0)}°`,
      `Viento desde ${windFrom.toFixed(0)}° a ${c.wind.speed.toFixed(1)} m/s`,
      `Vela ${Math.round(c.hoist * 100)} %`,
      `Rueda ${(c.rudderAngleRad * RAD_TO_DEG).toFixed(0)}°`,
      `Ancla ${ANCHOR_LABEL[c.anchor.phase]}`,
    ].join('\n');
  }
}
