// Efectos de golpe (PLAN.md M8.4, solo vista): pausa visual de 60 ms, sacudida por trauma, partículas de impacto,
// texto cómico ocasional y traspié al fallar. La sim nunca se pausa: la pausa solo congela la pose de las manos y las
// partículas en el reloj de render. Todo se dispara desde el mismo paso de sim que el evento MeleeHit.
// Sin azar: el texto cómico sale de un hash del `seq` del evento.
import * as THREE from 'three';
import { TUNING } from '../../../shared/tuning';
import type { SwingTiming } from '../../../sim/combat/weapons';
import type { TraumaShake } from '../camera';

/** Un swing de melee en el cliente: avanza un tick por tick de sim y sabe si ha acertado. */
export class SwingTracker {
  private cur: { k: number; timing: SwingTiming; hit: boolean } | null = null;

  /** Empieza un swing (el mismo tick en que la sim lo acepta). */
  begin(timing: SwingTiming): void {
    this.cur = { k: 0, timing, hit: false };
  }

  /** Marca que el swing actual ha acertado en este tick. */
  markHit(): void {
    if (this.cur) this.cur.hit = true;
  }

  /** Tras un tick de sim: avanza el swing. Devuelve 'hit' o 'miss' cuando termina, o null. */
  advance(): 'hit' | 'miss' | null {
    if (!this.cur) return null;
    this.cur.k += 1;
    if (this.cur.k < this.cur.timing.totalTicks) return null;
    const result = this.cur.hit ? 'hit' : 'miss';
    this.cur = null;
    return result;
  }

  /** Swing en curso: ticks dados y tiempos. null si no hay. */
  view(): { k: number; timing: SwingTiming } | null {
    return this.cur ? { k: this.cur.k, timing: this.cur.timing } : null;
  }
}

/** Entrada del registro de efectos (pruebas): qué se disparó, en qué tick de sim y de qué evento. */
export interface FxRecord {
  readonly kind: 'hit' | 'miss';
  readonly tick: number;
  readonly seq: number | null;
  readonly comic: boolean;
}

/** Fracción en [0, 1) determinista a partir del `seq` de un evento (sin Math.random). */
export function comicRoll(seq: number): number {
  // Mezcla de bits tipo murmur3 (fmix32): los seq consecutivos salen repartidos en [0, 1).
  let h = (seq + 0x9e3779b9) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Contexto de un paso de sim para disparar los efectos. */
export interface HitContext {
  /** Tick de sim del paso (el mismo que ve `__game.state().tick`). */
  readonly tick: number;
  /** Tick actual del golpe dentro del swing (para congelar la pose en la pausa visual). */
  readonly swingK: number;
  /** Marco del jugador local al golpear: el punto del golpe viene en ese marco. */
  readonly frame: 'deck' | 'world';
  /** Pasa un punto del marco del jugador a coordenadas de escena. */
  toWorld(p: { x: number; y: number; z: number }): THREE.Vector3;
}

export interface HitFxOptions {
  /** Muestra el texto cómico (la capa de DOM la pone el llamador). */
  showText?: (text: string) => void;
}

/** Partículas de impacto en un pool fijo (un solo draw call) y los efectos de golpe. */
export class HitFx {
  /** Grupo de escena con las partículas. */
  readonly group = new THREE.Group();
  /** Contadores y registro para las pruebas e2e (hook `fx()`). */
  hits = 0;
  misses = 0;
  readonly log: FxRecord[] = [];
  private readonly points: THREE.Points;
  private readonly positions: Float32Array;
  private readonly velocities: Float32Array;
  private readonly lifeS: Float32Array;
  private ring = 0;
  private hitstopLeftS = 0;
  private heldK = 0;
  private stumbleLeftS = 0;
  private comicLeftS = 0;
  private readonly showText: ((text: string) => void) | undefined;

  constructor(
    private readonly shake: TraumaShake,
    options: HitFxOptions = {},
  ) {
    const n = TUNING.combat.fxPoolSize;
    this.positions = new Float32Array(n * 3).fill(-1e4);
    this.velocities = new Float32Array(n * 3);
    this.lifeS = new Float32Array(n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    const mat = new THREE.PointsMaterial({ color: 0xe8d3a0, size: 0.06, transparent: true, opacity: 0.9, depthWrite: false });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.group.add(this.points);
    this.showText = options.showText;
  }

  /**
   * Dispara los efectos de los eventos de este paso de sim. Llamar en el mismo paso que `drainEvents`.
   * Un golpe: trauma, pausa visual, partículas y, al 20 % (hash del seq), el texto.
   */
  onStep(events: readonly { type: string; seq: number; point?: { x: number; y: number; z: number } }[], ctx: HitContext): void {
    for (const e of events) {
      if (e.type !== 'MeleeHit' || !e.point) continue;
      const C = TUNING.combat;
      this.hits += 1;
      this.shake.add(C.traumaPerHit);
      this.hitstopLeftS = C.hitstopS;
      this.heldK = ctx.swingK;
      this.emitParticles(ctx.toWorld(e.point));
      const comic = comicRoll(e.seq) < C.comicChance;
      if (comic) {
        this.comicLeftS = C.comicTextS;
        this.showText?.('¡CLONK!');
      }
      this.pushLog({ kind: 'hit', tick: ctx.tick, seq: e.seq, comic });
    }
  }

  /** Golpe que no acierta: traspié y cámara inclinada. Llamar al terminar el swing sin golpes. */
  onMiss(tick: number): void {
    this.misses += 1;
    this.stumbleLeftS = TUNING.combat.missStumbleS;
    this.pushLog({ kind: 'miss', tick, seq: null, comic: false });
  }

  private pushLog(r: FxRecord): void {
    this.log.push(r);
    if (this.log.length > 500) this.log.splice(0, this.log.length - 500);
  }

  /** Swing mostrado: durante la pausa visual se congela en el tick del golpe. */
  displayK(k: number): number {
    return this.hitstopLeftS > 0 ? this.heldK : k;
  }

  /**
   * Avanza los efectos `dtS` segundos de reloj de render. Devuelve los ángulos extra de la cámara (sacudida y traspié)
   * en el reloj `timeS`.
   */
  update(dtS: number, timeS: number): { pitch: number; yaw: number; roll: number } {
    const C = TUNING.combat;
    const visualDt = this.hitstopLeftS > 0 ? 0 : dtS;
    this.hitstopLeftS = Math.max(0, this.hitstopLeftS - dtS);
    this.advanceParticles(visualDt);
    this.shake.update(dtS);
    this.stumbleLeftS = Math.max(0, this.stumbleLeftS - dtS);
    const wasShowing = this.comicLeftS > 0;
    this.comicLeftS = Math.max(0, this.comicLeftS - dtS);
    if (wasShowing && this.comicLeftS === 0) this.showText?.('');
    const off = this.shake.offsets(timeS);
    if (this.stumbleLeftS > 0) {
      const p = 1 - this.stumbleLeftS / C.missStumbleS;
      off.roll += (C.missTiltDeg * Math.PI) / 180 * Math.sin(Math.PI * p);
    }
    return off;
  }

  private emitParticles(at: THREE.Vector3): void {
    const n = this.lifeS.length;
    for (let j = 0; j < TUNING.combat.fxParticlesPerHit; j++) {
      const i = this.ring;
      this.ring = (this.ring + 1) % n;
      const a = (j / TUNING.combat.fxParticlesPerHit) * Math.PI * 2;
      this.positions[i * 3] = at.x;
      this.positions[i * 3 + 1] = at.y;
      this.positions[i * 3 + 2] = at.z;
      this.velocities[i * 3] = Math.cos(a) * 0.8;
      this.velocities[i * 3 + 1] = 0.6 + (j % 3) * 0.2;
      this.velocities[i * 3 + 2] = Math.sin(a) * 0.8;
      this.lifeS[i] = TUNING.combat.fxParticleLifeS;
    }
    this.points.geometry.attributes.position!.needsUpdate = true;
  }

  private advanceParticles(dtS: number): void {
    if (dtS <= 0) return;
    const n = this.lifeS.length;
    for (let i = 0; i < n; i++) {
      if (this.lifeS[i]! <= 0) continue;
      this.lifeS[i] = this.lifeS[i]! - dtS;
      this.velocities[i * 3 + 1] = this.velocities[i * 3 + 1]! - 9.81 * dtS;
      for (let c = 0; c < 3; c++) this.positions[i * 3 + c] = this.positions[i * 3 + c]! + this.velocities[i * 3 + c]! * dtS;
      if (this.lifeS[i]! <= 0) this.positions[i * 3 + 1] = -1e4;
    }
    this.points.geometry.attributes.position!.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
