/**
 * Instrumentos (PLAN.md M11.1, §2.8). Tocar (clic izquierdo) emite `NoiseEmitted` con radio; una nota sostenida
 * (3 s seguidos) da +50 % de radio. Los suscriptores son enemigos y tiburones en el radio; los jugadores son oyentes
 * sin efecto en v1 (`listenPlayers`, contador `annoyedTeammates` siempre 0). Azar solo del stream que se pasa.
 */
import type { Enemy } from '../enemies/enemyCommon';
import { setPhase } from '../enemies/enemyCommon';
import { startAttack, type Shark } from '../enemies/shark';
import type { Rng } from '../core/rng';
import type { NoiseEmittedEvent } from '../core/events';
import type { PlayerId } from '../../shared/types';
import { ITEM_DEFS, type ItemDefId } from './itemDefs';
import type { PlayerState } from '../core/state';
import type { PlayerInputFrame } from '../players/inputFrame';
import { handItem } from '../player/inventory';

/** Segundos seguidos para la nota sostenida, y su multiplicador de radio. */
export const SUSTAIN_S = 3;
export const SUSTAIN_RADIUS_FACTOR = 1.5;
/** Efectos (§2.8). Probabilidades y tiempos de v1. */
export const DRUM_DANCE_CHANCE = 0.5;
export const DRUM_DANCE_S = 3;
export const ACCORDION_SLEEP_CHANCE = 0.4;
export const ACCORDION_SLEEP_S = 5;
export const LURE_S = 20;
export const TRUMPET_FLEE_S = 30;

export const noiseStats = { annoyedTeammates: 0 };

export function isInstrument(id: ItemDefId): boolean {
  return ITEM_DEFS[id].type === 'instrument';
}

/** Radio (m) del instrumento: el de su definición, ×1,5 con nota sostenida. */
export function noiseRadiusM(id: ItemDefId, sustained: boolean): number {
  const base = ITEM_DEFS[id].data.noiseRadiusM ?? 0;
  return sustained ? base * SUSTAIN_RADIUS_FACTOR : base;
}

/** Decisión del tambor para un esqueleto: 'dance' (aturdido 3 s) con 50 %, si no 'aggro'. */
export function drumChoice(rng: Rng): 'dance' | 'aggro' {
  return rng.next() < DRUM_DANCE_CHANCE ? 'dance' : 'aggro';
}

/** Decisión del acordeón para una serpiente: 'sleep' (5 s) con 40 %, si no 'aggro'. */
export function accordionChoice(rng: Rng): 'sleep' | 'aggro' {
  return rng.next() < ACCORDION_SLEEP_CHANCE ? 'sleep' : 'aggro';
}

export interface NoiseTargets {
  readonly enemies: Enemy[];
  readonly sharks: Shark[];
}

function distXZ(ax: number, az: number, b: { x: number; z: number }): number {
  return Math.hypot(ax - b.x, az - b.z);
}

/**
 * Suscriptores del ruido (§2.8). Modifica enemigos y tiburones en el radio; devuelve cuántos se vieron afectados.
 * Gaita: todos los enemigos a aggro y tiburones con un ataque inmediato. Tambor: esqueletos bailan (50 %) o aggro.
 * Acordeón: serpientes duermen (40 %) o aggro. Trompeta: tiburones huyen 30 s y se despierta todo en el radio.
 * Guitarra: aggro en el radio. Ukelele: nada.
 */
export function applyNoise(id: ItemDefId, src: { x: number; z: number; radiusM: number }, t: NoiseTargets, rng: Rng): number {
  let affected = 0;
  const inR = (x: number, z: number) => distXZ(x, z, src) <= src.radiusM;
  if (id === 'ukulele') return 0;
  for (const e of t.enemies) {
    if (e.phase === 'dead' || !inR(e.pos.x, e.pos.z)) continue;
    affected += 1;
    if (id === 'drum' && e.kind === 'skeleton') {
      if (drumChoice(rng) === 'dance') {
        setPhase(e, 'stunned');
        e.stunLeftS = DRUM_DANCE_S;
      } else setPhase(e, 'aggro');
    } else if (id === 'bagpipe' && e.kind === 'skeleton') {
      setPhase(e, 'aggro');
      // El esqueleto camina hacia la fuente del ruido (señuelo, PLAN §2.8).
      e.lure = { x: src.x, z: src.z, leftS: LURE_S };
    } else if (id === 'accordion' && e.kind === 'serpent') {
      if (accordionChoice(rng) === 'sleep') {
        setPhase(e, 'stunned');
        e.stunLeftS = ACCORDION_SLEEP_S;
      } else setPhase(e, 'aggro');
    } else if (id === 'bagpipe' || id === 'trumpet' || id === 'guitar' || id === 'drum' || id === 'accordion') {
      setPhase(e, 'aggro');
    }
  }
  for (const sh of t.sharks) {
    if (sh.state === 'gone' || !inR(sh.x, sh.z)) continue;
    affected += 1;
    if (id === 'bagpipe') startAttack(sh);
    else if (id === 'trumpet') {
      sh.state = 'fleeing';
      sh.timerS = TRUMPET_FLEE_S;
    }
  }
  return affected;
}

/** Oyentes jugadores (v1): no hacen nada, el contador de molestia queda en 0. Devuelve los que registran el evento. */
export function listenPlayers(_ev: NoiseEmittedEvent, playerIds: readonly PlayerId[]): number {
  return playerIds.length;
}

/**
 * Un paso de tocar para un jugador. Devuelve el evento NoiseEmitted al empezar la nota y cada segundo tocando
 * (null si no emite). Solo con instrumento en la mano y clic izquierdo; soltar el clic corta la nota.
 */
export function stepInstrument(
  p: PlayerState,
  f: PlayerInputFrame,
  dtS: number,
): Omit<NoiseEmittedEvent, 'seq'> | null {
  const item = handItem(p.inventory);
  if (!f.primary || item === null || !isInstrument(item.defId) || p.station !== null) {
    p.noteS = 0;
    return null;
  }
  const before = p.noteS;
  p.noteS += dtS;
  const sustained = p.noteS >= SUSTAIN_S;
  const edge = before === 0 || Math.floor(p.noteS) !== Math.floor(before);
  if (!edge) return null;
  const radiusM = noiseRadiusM(item.defId, sustained);
  return {
    type: 'NoiseEmitted',
    playerId: p.id,
    instrument: item.defId,
    x: p.worldPos.x,
    z: p.worldPos.z,
    radiusM,
    sustained,
  };
}

