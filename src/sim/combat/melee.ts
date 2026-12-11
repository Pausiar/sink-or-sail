// Golpe cuerpo a cuerpo (PLAN.md §2.7, M8.1): máquina de estados idle→windup→active→recover y barrido de una esfera
// a lo largo de un arco frente a la mirada del jugador. El barrido se hace en el marco del jugador (cubierta: coordenadas
// locales del barco; mar: coordenadas del mundo) y los objetivos llegan ya en ese mismo marco.
import type { PlayerId } from '../../shared/types';
import { TUNING } from '../../shared/tuning';
import type { PlayerInputFrame } from '../players/inputFrame';
import type { PlayerState } from '../core/state';
import { lookRay } from '../items/pickups';
import { worldLookRay } from '../items/chests';
import { swingTiming, type SwingTiming, type WeaponStats } from './weapons';

type Vec3 = { x: number; y: number; z: number };

/** Objetivo golpeable en el marco del jugador: centro y radio efectivo (m). */
export interface MeleeTarget {
  readonly id: number;
  readonly center: Vec3;
  readonly radiusM: number;
}

/** Un golpe que acierta en este tick: qué objetivo, dónde y en qué dirección horizontal (desde el jugador). */
export interface MeleeHit {
  readonly targetId: number;
  readonly point: Vec3;
  /** Dirección horizontal unitaria del golpe (x, z) hacia el objetivo. */
  readonly dirH: { readonly x: number; readonly z: number };
  readonly distM: number;
}

type Phase = 'idle' | 'windup' | 'active' | 'recover';

interface Swing {
  /** Ticks desde el inicio del swing (0 = tick en que se pulsó). */
  k: number;
  readonly weapon: WeaponStats;
  readonly timing: SwingTiming;
  readonly hit: Set<number>;
  /** Desplazamientos (ticks dentro de la ventana activa) de las muestras del barrido. */
  readonly sampleAt: readonly number[];
}

/** Fase del swing para `k` ticks desde el inicio. */
export function phaseAt(timing: SwingTiming, k: number): Phase {
  if (k < 0) return 'idle';
  if (k < timing.windupTicks) return 'windup';
  if (k < timing.windupTicks + timing.activeTicks) return 'active';
  if (k < timing.totalTicks) return 'recover';
  return 'idle';
}

/** Ticks (dentro de la ventana activa) en que se toma muestra del barrido: repartidos y sin repetir. */
export function sampleOffsets(activeTicks: number, samples: number): number[] {
  const out: number[] = [];
  for (let j = 0; j < samples; j++) {
    const off = samples === 1 ? 0 : Math.round((j * (activeTicks - 1)) / (samples - 1));
    if (out[out.length - 1] !== off) out.push(off);
  }
  return out;
}

/** Ojo y mirada del jugador en su marco (la misma geometría que la mirada de recogida y cofres). */
function aimOf(p: PlayerState): { eye: Vec3; dir: Vec3; yaw: number; pitch: number } {
  const ray = p.frame === 'deck' ? lookRay(p) : worldLookRay(p);
  return { eye: ray.eye, dir: ray.dir, yaw: p.yaw, pitch: p.pitch };
}

/** Puede empezar un golpe: a pie y libre (sin puesto, sin subir por la escala, sin trabajo en curso). */
export function canSwing(p: PlayerState): boolean {
  return p.station === null && p.climb === null && p.work === null && (p.frame === 'deck' || p.frame === 'world');
}

/** Dirección de la mirada desplazada `offRad` en yaw (el mismo pitch): el barrido recorre el arco. */
function sweepDir(yaw: number, pitch: number, offRad: number): Vec3 {
  const a = yaw + offRad;
  const cp = Math.cos(pitch);
  return { x: Math.sin(a) * cp, y: Math.sin(pitch), z: Math.cos(a) * cp };
}

/**
 * Sistema de golpes de la sim: un estado por jugador. `step` devuelve los golpes que aciertan en este tick; el
 * llamador aplica el daño y el impulso (damage.ts). Sin aleatoriedad: el barrido es geométrico.
 */
export class MeleeSystem {
  private readonly swings = new Map<PlayerId, Swing>();
  private readonly primaryHeld = new Map<PlayerId, boolean>();

  /** Fase actual del swing del jugador (diagnóstico y pruebas). */
  phaseOf(playerId: PlayerId): Phase {
    const s = this.swings.get(playerId);
    return s ? phaseAt(s.timing, s.k) : 'idle';
  }

  /**
   * Un tick de combate de `p` con su arma (`weapon`, o puños) y los objetivos de su marco. Devuelve los golpes que
   * aciertan en este tick, cada objetivo una vez por swing y como mucho `weapon.targets` por swing, el más cercano
   * primero.
   */
  step(p: PlayerState, input: PlayerInputFrame, weapon: WeaponStats, targets: readonly MeleeTarget[]): MeleeHit[] {
    const was = this.primaryHeld.get(p.id) ?? false;
    this.primaryHeld.set(p.id, input.primary);
    const pressed = input.primary && !was;
    let sw = this.swings.get(p.id);
    if (!sw && pressed && canSwing(p)) {
      const timing = swingTiming(weapon.swingS);
      sw = {
        k: 0,
        weapon,
        timing,
        hit: new Set(),
        sampleAt: sampleOffsets(timing.activeTicks, TUNING.combat.sweepSamples),
      };
      this.swings.set(p.id, sw);
    }
    if (!sw) return [];
    const out = this.process(sw, p, targets);
    sw.k += 1;
    if (sw.k >= sw.timing.totalTicks) this.swings.delete(p.id);
    return out;
  }

  private process(sw: Swing, p: PlayerState, targets: readonly MeleeTarget[]): MeleeHit[] {
    const t = sw.timing;
    const a = sw.k - t.windupTicks;
    if (a < 0 || a >= t.activeTicks) return [];
    if (!sw.sampleAt.includes(a)) return [];
    const aim = aimOf(p);
    const sample = sw.sampleAt.indexOf(a);
    const n = sw.sampleAt.length;
    const C = TUNING.combat;
    const reach = sw.weapon.reachM - C.sweepRadiusM;
    const off = ((n === 1 ? 0 : sample / (n - 1)) - 0.5) * ((C.arcDeg * Math.PI) / 180);
    const dir = sweepDir(aim.yaw, aim.pitch, off);
    const center = { x: aim.eye.x + dir.x * reach, y: aim.eye.y + dir.y * reach, z: aim.eye.z + dir.z * reach };
    const candidates: { t: MeleeTarget; d: number }[] = [];
    for (const tg of targets) {
      if (sw.hit.has(tg.id)) continue;
      const d = Math.hypot(center.x - tg.center.x, center.y - tg.center.y, center.z - tg.center.z);
      if (d <= C.sweepRadiusM + tg.radiusM) candidates.push({ t: tg, d: dist(aim.eye, tg.center) });
    }
    candidates.sort((x, y) => x.d - y.d || x.t.id - y.t.id);
    const out: MeleeHit[] = [];
    for (const c of candidates) {
      if (sw.hit.size >= sw.weapon.targets) break;
      sw.hit.add(c.t.id);
      const h = c.t.center;
      const dx = h.x - aim.eye.x;
      const dz = h.z - aim.eye.z;
      const len = Math.hypot(dx, dz) || 1;
      out.push({ targetId: c.t.id, point: { ...h }, dirH: { x: dx / len, z: dz / len }, distM: c.d });
    }
    return out;
  }
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
