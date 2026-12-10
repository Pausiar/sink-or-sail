// Reglas de victoria y derrota (PLAN.md §2.1, §2.4 y M6.5). Puro: sin Rapier, sin DOM, sin azar.
// Orden de comprobación en cada tick (decisión M6.5): 1) estructura ≤ 0 → derrota inmediata; 2) el barco en la zona
// de la bocana del puerto → victoria; 3) hundimiento que lleva sinkDelayS → derrota. Una vez terminada la partida,
// la fase no vuelve a cambiar.

import { TUNING } from '../../shared/tuning';
import type { Point2 } from '../world/worldGen';
import type { DefeatReason, WithoutSeq, RuleEvent } from '../core/events';
import type { GameState } from '../core/state';

/** Evento de fin de partida antes de que la cola le asigne `seq`. */
export type RuleEventInput = WithoutSeq<RuleEvent>;

/** true si (x, z) está dentro de la zona de victoria: el círculo de radio victoryRadiusM alrededor de `port`. */
export function inVictoryZone(x: number, z: number, port: Point2): boolean {
  return Math.hypot(x - port.x, z - port.z) <= TUNING.rules.victoryRadiusM;
}

/** Pasa la partida a `lost` y devuelve el evento de derrota. */
function lose(state: GameState, reason: DefeatReason): RuleEventInput[] {
  state.phase = 'lost';
  return [{ type: 'Defeat', reason }];
}

/**
 * Evalúa las reglas de este tick y cambia la fase si hay victoria o derrota. Con la partida ya terminada no hace
 * nada. Devuelve los eventos de fin de partida (como mucho uno por tick).
 */
export function evaluateRules(state: GameState, port: Point2): RuleEventInput[] {
  if (state.phase !== 'playing') return [];
  if (state.hull.structure <= 0) return lose(state, 'structure');
  if (state.ship && inVictoryZone(state.ship.pos.x, state.ship.pos.z, port)) {
    state.phase = 'won';
    return [{ type: 'Victory' }];
  }
  const start = state.hull.sinkStartS;
  if (state.hull.sinking && start !== null && state.timeS - start >= TUNING.rules.sinkDelayS - 1e-9) {
    return lose(state, 'sinking');
  }
  return [];
}
