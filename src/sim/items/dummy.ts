// Saco de práctica (PLAN.md §2.7, M8.3): un objeto en la cubierta que se balancea al recibir un golpe. Vida infinita,
// no aturdible. Coordenadas locales de la cubierta. Oscilador amortiguado: periodo y amortiguación de TUNING.combat.dummy.
import { TUNING } from '../../shared/tuning';
import { SHIP_SHAPE } from '../ship/shipShape';
import type { DummyState } from '../core/state';
import { DT } from '../core/clock';

/** Saco en reposo, sin balanceo. */
export function createDummy(id: number): DummyState {
  const D = TUNING.combat.dummy;
  return { id, restX: D.x, restZ: D.z, x: 0, z: 0, vx: 0, vz: 0, health: Infinity, stunnable: false };
}

/**
 * Avanza el balanceo un paso `dt` (oscilador de masa-muelle con amortiguamiento). El desplazamiento se acota a
 * maxSwayM; al tocar el límite la velocidad en ese eje se anula.
 */
export function stepDummy(d: DummyState, dt: number = DT): void {
  const D = TUNING.combat.dummy;
  const w = (2 * Math.PI) / D.periodS;
  const k = w * w;
  const c = 2 * D.damping * w;
  d.vx += (-k * d.x - c * d.vx) * dt;
  d.vz += (-k * d.z - c * d.vz) * dt;
  d.x += d.vx * dt;
  d.z += d.vz * dt;
  const r = Math.hypot(d.x, d.z);
  if (r > D.maxSwayM) {
    const s = D.maxSwayM / r;
    d.x *= s;
    d.z *= s;
    d.vx = 0;
    d.vz = 0;
  }
}

/** Empuje horizontal (m/s) que recibe el saco de un golpe. */
export function kickDummy(d: DummyState, impulse: { readonly x: number; readonly z: number }): void {
  d.vx += impulse.x;
  d.vz += impulse.z;
}

/** Centro del saco en coordenadas locales de la cubierta (para el golpe). */
export function dummyCenter(d: DummyState): { x: number; y: number; z: number } {
  return {
    x: d.restX + d.x,
    y: SHIP_SHAPE.deckY + TUNING.combat.dummy.centerHeightM,
    z: d.restZ + d.z,
  };
}
