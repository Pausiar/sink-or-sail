// Kraken (PLAN.md §2.6, M10.3). Módulo puro. Cuatro tentáculos con hitbox en el espacio LOCAL del barco: se alzan
// fuera de la borda (nunca sobre la cubierta, así no atraviesan al jugador) con un aviso de warnS antes de golpear.
// Un golpe abre un agujero grande bajo flotación (lo aplica la sim) y resta strikeStructureDmg. Dos tentáculos
// actúan a la vez; el kraken se retira con retreatDeadCount tentáculos a 0 HP o tras retreatS desde su llegada.

import { TUNING } from '../../shared/tuning';
import type { Rng } from '../core/rng';
import { hullHalfWidthAt, SHIP_SHAPE } from '../ship/shipShape';

const K = TUNING.kraken;

export type TentacleState = 'hidden' | 'warn' | 'retract' | 'dead';

export interface Tentacle {
  readonly id: number;
  /** Lado del casco: +1 estribor, -1 babor. */
  readonly side: 1 | -1;
  /** Posición a lo largo del barco (m, eje z local) donde sale. */
  readonly z: number;
  hp: number;
  state: TentacleState;
  /** Cuenta atrás del estado (aviso o retirada), en s. */
  timerS: number;
  /** Cuenta atrás hasta el siguiente golpe (s). */
  cooldownS: number;
}

export interface Kraken {
  phase: 'active' | 'gone';
  /** Tiempo desde que llegó (s). */
  elapsedS: number;
  readonly tentacles: Tentacle[];
}

export type KrakenEvent =
  | { readonly type: 'warn'; readonly tentacleId: number }
  | { readonly type: 'strike'; readonly tentacleId: number; readonly side: 1 | -1; readonly z: number }
  | { readonly type: 'dead'; readonly tentacleId: number }
  | { readonly type: 'retreat' };

/** Kraken recién llegado: un tentáculo por cada par (id, z) de `zs` (K.tentacles), lados alternados. */
export function createKraken(zs: readonly number[], ids: readonly number[] = zs.map((_, i) => i)): Kraken {
  if (zs.length !== K.tentacles || ids.length !== K.tentacles) throw new Error('createKraken: hacen falta una posición e id por tentáculo');
  const tentacles: Tentacle[] = zs.map((z, i) => ({
    id: ids[i]!,
    side: i % 2 === 0 ? 1 : -1,
    z,
    hp: K.hp,
    state: 'hidden',
    timerS: 0,
    cooldownS: 0,
  }));
  return { phase: 'active', elapsedS: 0, tentacles };
}

/** Golpe (s) entre los de un tentáculo, uniforme en [strikeIntervalMinS, strikeIntervalMaxS]. */
function strikeCooldown(rng: Rng): number {
  return rng.range(K.strikeIntervalMinS, K.strikeIntervalMaxS);
}

/** Tentáculos que actúan ahora: los maxActive primeros vivos, por id. */
function engaged(k: Kraken): Tentacle[] {
  return k.tentacles.filter((t) => t.state !== 'dead').slice(0, K.maxActive);
}

/** Avanza el kraken dt segundos. Devuelve avisos, golpes y muertes del tick. */
export function stepKraken(k: Kraken, dt: number, rng: Rng): KrakenEvent[] {
  const out: KrakenEvent[] = [];
  if (k.phase !== 'active') return out;
  k.elapsedS += dt;

  const deadCount = k.tentacles.filter((t) => t.state === 'dead').length;
  if (deadCount >= K.retreatDeadCount || k.elapsedS >= K.retreatS) {
    for (const t of k.tentacles) if (t.state !== 'dead') t.state = 'hidden';
    k.phase = 'gone';
    out.push({ type: 'retreat' });
    return out;
  }

  for (const t of engaged(k)) {
    if (t.state === 'hidden') {
      t.cooldownS -= dt;
      if (t.cooldownS <= 0) {
        t.state = 'warn';
        t.timerS = K.warnS;
        out.push({ type: 'warn', tentacleId: t.id });
      }
    } else if (t.state === 'warn') {
      t.timerS -= dt;
      if (t.timerS <= 0) {
        out.push({ type: 'strike', tentacleId: t.id, side: t.side, z: t.z });
        t.state = 'retract';
        t.timerS = K.retractS;
        t.cooldownS = strikeCooldown(rng);
      }
    } else if (t.state === 'retract') {
      t.timerS -= dt;
      if (t.timerS <= 0) {
        t.state = 'hidden';
        t.timerS = 0;
      }
    }
  }
  return out;
}

/**
 * Daño a un tentáculo. Solo se puede golpear si está fuera de la borda (aviso o retirada). Devuelve si lo golpeó y si
 * murió con este golpe. La muerte no genera evento en stepKraken: la sim la emite desde aquí.
 */
export function hitTentacle(k: Kraken, tentacleId: number, dmg: number): { hit: boolean; dead: boolean } {
  const t = k.tentacles.find((q) => q.id === tentacleId);
  if (!t || (t.state !== 'warn' && t.state !== 'retract')) return { hit: false, dead: false };
  t.hp = Math.max(0, t.hp - dmg);
  if (t.hp === 0) {
    t.state = 'dead';
    return { hit: true, dead: true };
  }
  return { hit: true, dead: false };
}

/**
 * Hitbox de un tentáculo en coordenadas locales del barco: centro y radio (m). Fuera del casco (|x| ≥ media manga de
 * la cubierta) y por encima de la borda, así que nunca ocupa el espacio de cubierta donde está el jugador.
 */
export function tentacleHitbox(t: Tentacle): { x: number; y: number; z: number; r: number } {
  const half = hullHalfWidthAt(SHIP_SHAPE.deckY, t.z);
  const raised = t.state === 'warn' || t.state === 'retract' ? 1 : 0;
  return {
    x: t.side * (half + K.outsideM),
    y: SHIP_SHAPE.deckY + TUNING.deck.railHeightM + K.liftM * raised * 0.5,
    z: t.z,
    r: 0.5,
  };
}
