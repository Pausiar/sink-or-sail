// Amenazas del mar (PLAN.md M10.1–M10.3): integra el director, los tiburones y el kraken en el estado de la sim.
// Aquí no hay física: tiburones y tentáculos viven en coordenadas propias (plano del agua y marco local del barco).
// La sim pasa los callbacks (bus de daño del casco, combate, mordiscos a nadadores) y el stream de cada sistema.

import type { CombatEvent, WithoutSeq } from '../core/events';
import type { HullEventInput } from '../ship/hull';
import type { GameState, HullState, PlayerState } from '../core/state';
import type { PlayerId } from '../../shared/types';
import type { Rng } from '../core/rng';
import type { DirectorEvent } from './director';
import { damageShark, spawnShark, startAttack, stepShark, type SharkIsland, type SharkWorld } from '../enemies/shark';
import { createKraken, hitTentacle, stepKraken, tentacleHitbox } from '../enemies/kraken';
import { holeSlotsByWaterline, type HoleSlot } from '../ship/shipShape';
import { toShipLocal } from '../ship/hull';
import { TUNING } from '../../shared/tuning';
import { shipToWorld } from '../player/boarding';
import { hullHalfWidthAt, SHIP_SHAPE } from '../ship/shipShape';
import type { Vec3 } from '../physics/buoyancy';
import type { ShipStats } from '../items/upgrades';

const SH = TUNING.shark;
const KR = TUNING.kraken;
const H = TUNING.hull;

/** Posiciones (z local) de los cuatro tentáculos a lo largo de la borda. */
const TENTACLE_Z = [-3, -1, 1, 3] as const;

/** Callbacks y streams que necesita la sim para aplicar las amenazas. */
export interface ThreatDeps {
  readonly sharkRng: Rng;
  readonly krakenRng: Rng;
  readonly newId: () => number;
  readonly islands: readonly SharkIsland[];
  /** Altura del mar (m) en (x, z), para situar a los tiburones y los golpes. */
  readonly waterY: (x: number, z: number) => number;
  readonly emitCombat: (e: WithoutSeq<CombatEvent>) => void;
  readonly emitHull: (e: HullEventInput) => void;
  /** Mordisco a un nadador (jugador en el agua). */
  readonly bite: (p: PlayerState, dmg: number) => void;
  /** Modificadores del barco de las mejoras (M11.2), leídos en cada evento. */
  readonly mods: () => ShipStats;
}

/** Ranura bajo flotación libre más cercana al punto local (empates: id menor). */
function nearestUnderwaterFreeSlot(holes: readonly { readonly slotId: number }[], local: Vec3): HoleSlot | null {
  const taken = new Set(holes.map((h) => h.slotId));
  let best: HoleSlot | null = null;
  let bestD2 = Infinity;
  for (const slot of holeSlotsByWaterline(true)) {
    if (taken.has(slot.id)) continue;
    const dx = slot.position.x - local.x;
    const dy = slot.position.y - local.y;
    const dz = slot.position.z - local.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = slot;
    }
  }
  return best;
}

/**
 * Abre un agujero bajo flotación cerca de `local` y resta `dmg` de estructura (el doble si no hay ranura libre,
 * como en §2.4). Emite HoleOpened y StructureChanged por el bus del casco.
 */
function strikeHull(hull: HullState, local: Vec3, size: 'small' | 'large', dmg0: number, deps: ThreatDeps): void {
  const dmg = dmg0 * deps.mods().structureDamageFactor;
  const slot = nearestUnderwaterFreeSlot(hull.holes, local);
  let delta: number;
  if (slot) {
    hull.holes.push({ slotId: slot.id, size });
    deps.emitHull({ type: 'HoleOpened', slotId: slot.id, size, belowWaterline: true });
    delta = -dmg;
  } else {
    delta = -dmg * H.noSlotDamageMult;
  }
  const before = hull.structure;
  hull.structure = Math.max(0, hull.structure + delta);
  deps.emitHull({ type: 'StructureChanged', structure: hull.structure, delta: hull.structure - before });
}

/** Aplica los eventos del director que caen en este tick: ataques de tiburón y aparición del kraken. */
export function applyDirectorEvents(state: GameState, events: readonly DirectorEvent[], deps: ThreatDeps): void {
  for (const e of events) {
    if (e.type === 'SharkAttack') {
      if (!state.ship) continue;
      // Farol de proa (M11.2): los tiburones atacan menos a menudo (factor 0,7 = se queda el 70 % de los ataques).
      const attackFactor = deps.mods().sharkAttackFactor;
      if (attackFactor < 1 && deps.sharkRng.next() >= attackFactor) continue;
      const ship = { x: state.ship.pos.x, z: state.ship.pos.z };
      const world: SharkWorld = { ship, islands: deps.islands, swimmers: [] };
      if (state.sharks.length < SH.maxActive) {
        for (let tries = 0; tries < 8; tries++) {
          const angle = deps.sharkRng.range(0, 2 * Math.PI);
          const sh = spawnShark(deps.newId(), angle, world);
          if (sh) {
            state.sharks.push(sh);
            break;
          }
        }
      }
      const idle = state.sharks.find((s) => s.state === 'circling' && s.ramsLeft === 0);
      if (idle) startAttack(idle);
    } else if (e.type === 'KrakenAppear') {
      state.krakenArriveS = e.timeS + TUNING.director.krakenWarnS;
      deps.emitCombat({ type: 'KrakenWarning', arriveS: state.krakenArriveS });
    }
  }
}

/** Avanza tiburones y kraken dt segundos y aplica sus efectos (agujeros, daño, mordiscos). */
export function stepThreats(state: GameState, dt: number, deps: ThreatDeps): void {
  if (state.krakenArriveS !== null && state.timeS >= state.krakenArriveS && !state.kraken) {
    const k = createKraken(TENTACLE_Z, TENTACLE_Z.map(() => deps.newId()));
    // Golpes escalonados: el primero de cada tentáculo cae a un tiempo aleatorio dentro de su cadencia.
    for (const t of k.tentacles) t.cooldownS = deps.krakenRng.range(0, KR.strikeIntervalMaxS);
    state.kraken = k;
    state.krakenArriveS = null;
  }
  if (state.ship) stepSharks(state, dt, deps);
  if (state.kraken) stepKrakenState(state, dt, deps);
}

function stepSharks(state: GameState, dt: number, deps: ThreatDeps): void {
  const ship = state.ship!;
  const swimmers = state.players.filter((p) => p.frame === 'world');
  const world: SharkWorld = {
    ship: { x: ship.pos.x, z: ship.pos.z },
    islands: deps.islands,
    swimmers: swimmers.map((p) => ({ x: p.worldPos.x, z: p.worldPos.z })),
  };
  for (const sh of state.sharks) {
    for (const e of stepShark(sh, dt, world, deps.sharkRng)) {
      if (e.type === 'ram') {
        deps.emitCombat({ type: 'SharkRam', sharkId: e.sharkId, hole: e.hole });
        if (e.hole) {
          const local = toShipLocal(ship, { x: sh.x, y: deps.waterY(sh.x, sh.z), z: sh.z });
          strikeHull(state.hull, local, 'small', SH.ramStructureDmg, deps);
        }
      } else if (e.type === 'bite') {
        const p = swimmers[e.swimmer];
        if (p) deps.bite(p, e.dmg);
      } else if (e.type === 'flee') {
        deps.emitCombat({ type: 'SharkFlee', sharkId: e.sharkId });
      }
    }
  }
  state.sharks = state.sharks.filter((s) => s.state !== 'gone');
}

function stepKrakenState(state: GameState, dt: number, deps: ThreatDeps): void {
  const k = state.kraken!;
  for (const e of stepKraken(k, dt, deps.krakenRng)) {
    if (e.type === 'warn') {
      const t = k.tentacles.find((q) => q.id === e.tentacleId)!;
      deps.emitCombat({ type: 'TentacleWarn', tentacleId: t.id, side: t.side, z: t.z });
    } else if (e.type === 'strike') {
      const local: Vec3 = { x: e.side * hullHalfWidthAt(SHIP_SHAPE.deckY, e.z), y: 0, z: e.z };
      strikeHull(state.hull, local, 'large', KR.strikeStructureDmg, deps);
      deps.emitCombat({ type: 'TentacleStrike', tentacleId: e.tentacleId, side: e.side, z: e.z, structure: state.hull.structure });
    } else if (e.type === 'retreat') {
      deps.emitCombat({ type: 'KrakenRetreat' });
      state.kraken = null;
    }
  }
}

/** Objetivos de golpe de los tiburones (centro en mundo) para un jugador en el agua. */
export function sharkTargets(state: GameState, waterY: (x: number, z: number) => number): { id: number; center: Vec3; radiusM: number }[] {
  return state.sharks
    .filter((s) => s.state !== 'gone')
    .map((s) => ({ id: s.id, center: { x: s.x, y: waterY(s.x, s.z) + 0.5, z: s.z }, radiusM: 1 }));
}

/** Objetivos de golpe de los tentáculos alzados y de los demás (centro en el marco local del barco), para cubierta. */
export function tentacleTargets(state: GameState): { id: number; center: Vec3; radiusM: number }[] {
  if (!state.kraken) return [];
  return state.kraken.tentacles
    .filter((t) => t.state === 'warn' || t.state === 'retract')
    .map((t) => {
      const hb = tentacleHitbox(t);
      return { id: t.id, center: { x: hb.x, y: hb.y, z: hb.z }, radiusM: hb.r };
    });
}

/**
 * Golpe a un tiburón o a un tentáculo. Devuelve true si el id era de una amenaza (la sim no lo trata como objeto).
 * Emite EnemyHit (y EnemyKilled si muere) con enemyKind 'shark' o 'kraken'.
 */
export function damageThreat(
  state: GameState,
  id: number,
  dmg: number,
  point: Vec3,
  deps: ThreatDeps,
  playerId: PlayerId,
): boolean {
  const sh = state.sharks.find((s) => s.id === id);
  if (sh) {
    const dead = damageShark(sh, dmg);
    deps.emitCombat({ type: 'EnemyHit', enemyId: sh.id, enemyKind: 'shark', playerId, damage: dmg, dead, stunned: false, point: { ...point } });
    if (dead) deps.emitCombat({ type: 'EnemyKilled', enemyId: sh.id, enemyKind: 'shark', playerId });
    return true;
  }
  const k = state.kraken;
  if (k && k.tentacles.some((t) => t.id === id)) {
    const r = hitTentacle(k, id, dmg);
    if (!r.hit) return true;
    deps.emitCombat({ type: 'EnemyHit', enemyId: id, enemyKind: 'kraken', playerId, damage: dmg, dead: r.dead, stunned: false, point: { ...point } });
    if (r.dead) deps.emitCombat({ type: 'EnemyKilled', enemyId: id, enemyKind: 'kraken', playerId });
    return true;
  }
  return false;
}

/** Hitbox de un tentáculo en el mundo (para depurar y tests). */
export function tentacleWorldCenter(state: GameState, id: number): Vec3 | null {
  const t = state.kraken?.tentacles.find((q) => q.id === id);
  if (!t || !state.ship) return null;
  const hb = tentacleHitbox(t);
  return shipToWorld(state.ship, { x: hb.x, y: hb.y, z: hb.z });
}
