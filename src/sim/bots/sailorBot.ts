// Bot de navegación (PLAN.md M6.8). Entrega un PlayerInputFrame por tick, como un jugador de teclado: sube al timón
// y lo ocupa con E, iza la vela al 100 %, sigue el rumbo al puerto con bordos, esquiva islas y rocas, y si hay
// agujeros baja a la bodega a parchearlos (y a achicar con el cubo si hay mucha agua). Solo LEE el estado de la
// simulación; no escribe en ella. Puro: sin azar ni reloj.

import { TUNING } from '../../shared/tuning';
import { clamp, wrapAngle } from '../../shared/math';
import type { PlayerId } from '../../shared/types';
import type { SimulationState } from '../simulation';
import type { HoleState, PlayerState } from '../core/state';
import type { Vec3 } from '../physics/buoyancy';
import { DECK_LAYOUT } from '../physics/deckWorld';
import { DECK_INTERACTABLES, pickInteractable, raySphereT } from '../player/interaction';
import { handItem } from '../player/inventory';
import { emptyInputFrame, type PlayerInputFrame } from '../players/inputFrame';
import { aimedHole } from '../ship/repair';
import type { ShipBox } from '../ship/shipShape';
import { SHIP_SHAPE, waterlineHalfBeamAt } from '../ship/shipShape';
import { floorLevelAt, lookRay, pickWorldItem } from '../items/pickups';
import type { WorldSpec } from '../world/worldGen';
import { TICK_HZ } from '../core/clock';

const B = TUNING.sailorBot;
const R = TUNING.repair;
const I = TUNING.interaction;
const P = TUNING.player;
const DEG = Math.PI / 180;
const RUDDER_MAX_RAD = TUNING.rudder.maxAngleDeg * DEG;
const HOLD_FLOOR = SHIP_SHAPE.hold.floorY;
const HOLD_HALF_W = SHIP_SHAPE.hold.widthM / 2;
const HOLD_HALF_LEN = SHIP_SHAPE.hold.lengthM / 2;
const HELM = DECK_INTERACTABLES.find((it) => it.id === 'helm');
if (!HELM?.stand) throw new Error('sailorBot: no hay puesto de timón');
const HELM_STAND: Pt = HELM.stand;
const HELM_CENTER: Vec3 = { x: HELM.pos.x, y: SHIP_SHAPE.deckY + I.focusHeightM, z: HELM.pos.z };

/** Escalera: la rampa tiene media longitud `STAIR_HALF_RUN` a cada lado del eje zM. Puntos de paso a sus extremos. */
const STAIR_HALF_RUN = SHIP_SHAPE.stair.zM - DECK_LAYOUT.hatchZFromM;
/** Extremo de cubierta (−z) y extremo de bodega (+z) de la rampa, sobre su eje (x = 0). */
/** Punto de paso de la ruta; `tol` (m) sobrescribe la tolerancia de llegada por defecto. */
interface Waypoint extends Pt {
  readonly tol?: number;
}
/** Extremo de la rampa como punto de paso: hay que llegar centrado en su eje. */
const axisPt = (p: Pt): Waypoint => ({ x: p.x, z: p.z, tol: B.axisReachM });
const STAIR_TOP: Pt = { x: 0, z: SHIP_SHAPE.stair.zM - STAIR_HALF_RUN - B.stairMarginM };
const STAIR_FOOT: Pt = { x: 0, z: SHIP_SHAPE.stair.zM + STAIR_HALF_RUN + B.stairMarginM };

/** Rampa: extremos sobre el eje (zTop en cubierta, zFoot en la bodega) y medio ancho (m). */
const RAMP_Z_TOP = SHIP_SHAPE.stair.zM - STAIR_HALF_RUN;
const RAMP_Z_FOOT = SHIP_SHAPE.stair.zM + STAIR_HALF_RUN;
const RAMP_HALF_W = SHIP_SHAPE.stair.widthM / 2;
/** Punto lateral junto al pie de la rampa, fuera de su ancho con la cápsula (m, |x|). */
const APPROACH_X_M = RAMP_HALF_W + P.capsuleRadiusM + 0.4;
/** Obstáculos fijos del suelo de la bodega (banco, caja de tablas, espejo). */
const HOLD_SOLIDS: readonly ShipBox[] = [SHIP_SHAPE.bench, SHIP_SHAPE.plankBox, SHIP_SHAPE.mirror];
/** Rejilla de planificación en la bodega (m). */
const PLAN_GRID_M = 0.1;
const PLAN_NX = Math.round((2 * HOLD_HALF_W) / PLAN_GRID_M) + 1;
const PLAN_NZ = Math.round((2 * HOLD_HALF_LEN) / PLAN_GRID_M) + 1;

/**
 * true si el centro de la cápsula en (x, z) choca con paredes, cajas, espejo o la rampa, usando la misma geometría
 * estática que la sim (la cápsula de radio P.capsuleRadiusM). Sin física: solo geometría de SHIP_SHAPE.
 */
function holdBlocked(x: number, z: number): boolean {
  const r = P.capsuleRadiusM;
  if (Math.abs(x) > HOLD_HALF_W - r || Math.abs(z) > HOLD_HALF_LEN - r) return true;
  // Margen de 0,1 m alrededor de la rampa: los segmentos entre puntos de paso no rozan su esquina.
  if (Math.abs(x) < RAMP_HALF_W + r + 0.1 && z > RAMP_Z_TOP - r - 0.1 && z < RAMP_Z_FOOT + r + 0.1) return true;
  for (const b of HOLD_SOLIDS) {
    if (Math.abs(x - b.center.x) < b.sizeM[0] / 2 + r && Math.abs(z - b.center.z) < b.sizeM[2] / 2 + r) return true;
  }
  return false;
}

interface HoldPlan {
  /** Celda padre hacia el pie de la rampa (-1 si no es alcanzable desde ahí). */
  readonly parent: Int32Array;
}

const cellX = (i: number): number => -HOLD_HALF_W + i * PLAN_GRID_M;
const cellZ = (j: number): number => -HOLD_HALF_LEN + j * PLAN_GRID_M;
const cellIdx = (i: number, j: number): number => i * PLAN_NZ + j;

let planCache: HoldPlan | null = null;

/** Inundación BFS desde el pie de la rampa sobre la rejilla libre: da la ruta de cualquier celda al pie. */
function holdPlan(): HoldPlan {
  if (planCache) return planCache;
  const n = PLAN_NX * PLAN_NZ;
  const free = new Uint8Array(n);
  for (let i = 0; i < PLAN_NX; i++) {
    for (let j = 0; j < PLAN_NZ; j++) free[cellIdx(i, j)] = holdBlocked(cellX(i), cellZ(j)) ? 0 : 1;
  }
  const parent = new Int32Array(n).fill(-1);
  // Raíces: los dos puntos laterales junto al pie de la rampa (por fuera de ella). El pie se añade al final.
  const queue: number[] = [];
  for (const sgn of [-1, 1]) {
    const ri = Math.round((sgn * APPROACH_X_M + HOLD_HALF_W) / PLAN_GRID_M);
    const rj = Math.round((STAIR_FOOT.z + HOLD_HALF_LEN) / PLAN_GRID_M);
    const root = cellIdx(ri, rj);
    if (!free[root]) throw new Error('sailorBot: el punto lateral de la rampa no es caminable en la rejilla');
    parent[root] = root;
    queue.push(root);
  }
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q]!;
    const i = Math.floor(c / PLAN_NZ);
    const j = c % PLAN_NZ;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const a = i + di;
      const b = j + dj;
      if (a < 0 || b < 0 || a >= PLAN_NX || b >= PLAN_NZ) continue;
      const n2 = cellIdx(a, b);
      if (!free[n2] || parent[n2] !== -1) continue;
      // Sin cortar esquinas: las dos celdas ortogonales vecinas también deben estar libres.
      if (di !== 0 && dj !== 0 && (!free[cellIdx(i + di, j)] || !free[cellIdx(i, j + dj)])) continue;
      parent[n2] = c;
      queue.push(n2);
    }
  }
  planCache = { parent };
  return planCache;
}

/** Celda alcanzable más cercana a `p`, o -1 si no hay ninguna. */
function nearestReachable(p: Pt): number {
  const plan = holdPlan();
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < PLAN_NX; i++) {
    for (let j = 0; j < PLAN_NZ; j++) {
      const c = cellIdx(i, j);
      if (plan.parent[c] === -1) continue;
      const d = dist2(p, { x: cellX(i), z: cellZ(j) });
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
  }
  return best;
}

/** true si el pie en (x, z) está en la zona de la bodega que une con la rampa. */
function planReachable(x: number, z: number): boolean {
  const i = Math.round((x + HOLD_HALF_W) / PLAN_GRID_M);
  const j = Math.round((z + HOLD_HALF_LEN) / PLAN_GRID_M);
  if (i < 0 || j < 0 || i >= PLAN_NX || j >= PLAN_NZ) return false;
  return holdPlan().parent[cellIdx(i, j)] !== -1;
}

/**
 * Ruta de `from` (en la bodega) al pie de la rampa, con puntos cada ~0,3 m. Termina en STAIR_FOOT.
 * Vacía si `from` no tiene camino.
 */
function pathToFoot(from: Pt): Waypoint[] {
  const plan = holdPlan();
  let c = nearestReachable(from);
  if (c < 0) return [];
  const cells: Waypoint[] = [];
  let k = 0;
  while (plan.parent[c] !== c) {
    if (k % 3 === 0) cells.push({ x: cellX(Math.floor(c / PLAN_NZ)), z: cellZ(c % PLAN_NZ), tol: B.planReachM });
    c = plan.parent[c]!;
    k += 1;
  }
  cells.push({ x: cellX(Math.floor(c / PLAN_NZ)), z: cellZ(c % PLAN_NZ), tol: B.planReachM });
  // Último tramo: se llega al pie desde un lado, por fuera de la rampa (entrar en diagonal la rozaría).
  cells.push(axisPt(STAIR_FOOT));
  return cells;
}

/** Ruta del pie de la rampa hasta `target` dentro de la bodega (vacía si no hay camino). */
function enterPath(target: Pt): Waypoint[] {
  return pathToFoot(target).reverse();
}

const STAND_Z_MAX = HOLD_HALF_LEN - P.capsuleRadiusM - B.standMarginM;
const STAND_X_MAX = HOLD_HALF_W - P.capsuleRadiusM - B.standMarginM;
const STAND_Z_MIN = -HOLD_HALF_LEN + P.capsuleRadiusM + B.standMarginM;
/** Ticks sin avanzar (o mirando sin efecto) antes de dar un objetivo por inalcanzable. */
const STUCK_TICKS = B.stuckS * TICK_HZ;
/** Punto de llenado del cubo: centro de la bodega. */
const FILL_SPOT: Pt = { x: 0, z: 0 };

interface Pt {
  readonly x: number;
  readonly z: number;
}

/** Obstáculo circular en planta: isla o roca. */
interface Circle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

function dist2(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** true si el pie está en la bodega. */
function inHold(p: PlayerState): boolean {
  return floorLevelAt(p.localPos.y) === HOLD_FLOOR;
}

/** Punto junto a la borda en cubierta: el cubo se vacía allí (ver repair.ts, atRail). */
function railStand(): Pt {
  return { x: waterlineHalfBeamAt(0) - 0.3, z: 0 };
}

/** Escota de la bodega más cercana al jugador. */
function nearestScupper(p: PlayerState): Vec3 {
  let best: Vec3 | undefined;
  let bestD = Infinity;
  for (const sc of SHIP_SHAPE.scuppers) {
    const d = Math.hypot(sc.x - p.localPos.x, sc.z - p.localPos.z);
    if (d < bestD) {
      best = sc;
      bestD = d;
    }
  }
  if (!best) throw new Error('sailorBot: no hay escotas');
  return best;
}

/** true si el rayo de la mirada alcanza la escota (mismo criterio que repair.ts). */
function aimsScupper(p: PlayerState, scup: Vec3): boolean {
  const { eye, dir } = lookRay(p);
  const t = raySphereT(eye, dir, scup, R.scupperRadiusM);
  return t !== null && t <= I.rangeM;
}

/** Hay un cubo en el mundo o en el inventario del jugador. */
function bucketKnown(s: SimulationState, p: PlayerState): boolean {
  if (p.inventory.slots.some((it) => it !== null && it.defId === 'bucket')) return true;
  return s.items.some((it) => it.item.defId === 'bucket');
}

/** Bot de navegación de un jugador (id `playerId`). Un bot por partida. */
export class SailorBot {
  private readonly circles: Circle[];
  private readonly port: Pt;
  /** Amura actual del bordo: +1 o -1 (lado del viento). */
  private tackSign = 0;
  private distSinceTackM = 0;
  /** Ticks con velocidad baja al timón, y ticks restantes de arriado para soltarse. */
  private slowTicks = 0;
  private freeingTicks = 0;
  private lastShip: Pt | null = null;
  /** Desvío activo para esquivar (+1, -1) o 0 si ninguno. */
  private avoidSign = 0;
  private bailing = false;
  /** Ranuras de agujero que el bot ha dado por inalcanzables (sin pie alcanzable o atascado). */
  private readonly unreachable = new Set<number>();
  /** Escotas de la bodega sin pie alcanzable o atascado: el cubo se vacía por la borda. */
  private scupperBlocked = false;
  /** La caja de tablas no es alcanzable: sin tablas, los agujeros se dan por inalcanzables. */
  private chestBlocked = false;
  /** Caché de pies alcanzables por punto de mira (clave: punto, radio y alcance). */
  private readonly standCache = new Map<string, Pt[]>();
  /** Objetivo de caminata actual: clave, puntos de paso por la escalera y el índice del siguiente. */
  private goalKey = '';
  /** Agujero y pie de reparación elegidos (se mantienen mientras el agujero siga abierto y alcanzable). */
  private repairHoleId: number | null = null;
  private repairStand: Pt | null = null;
  private route: Waypoint[] = [];
  private routeIdx = 0;
  private bestDist = Infinity;
  private stuckTicks = 0;
  /** Ticks mirando el mismo agujero sin que se cierre (si pasa de STUCK_TICKS, se da por inalcanzable). */
  private aimTicks = 0;

  constructor(
    private readonly playerId: PlayerId,
    world: WorldSpec,
  ) {
    this.port = world.port;
    const c: Circle[] = [];
    for (const isl of world.islands) c.push({ x: isl.x, z: isl.z, r: isl.r });
    for (const g of world.rockGroups) for (const r of g.rocks) c.push({ x: r.x, z: r.z, r: r.r });
    for (const r of world.reef) c.push({ x: r.x, z: r.z, r: r.r });
    this.circles = c;
  }

  /** Número de ranuras de agujero dadas por inalcanzables (diagnóstico de los scripts). */
  unreachableCount(): number {
    return this.unreachable.size;
  }

  /** true si el bot ha dado por inaccesible el sitio de las escotas (diagnóstico). */
  scuppersBlocked(): boolean {
    return this.scupperBlocked;
  }

  /** Frame de entrada del bot para este tick, a partir del estado previo al tick. */
  frame(s: SimulationState): PlayerInputFrame {
    const f = emptyInputFrame();
    const p = s.players.find((q) => q.id === this.playerId);
    if (!p || !s.ship) return f;
    this.trackDistance(s);
    if (s.phase !== 'playing' || p.frame !== 'deck') return f;

    const hull = s.hull;
    const holes = hull.holes.filter((h) => !this.unreachable.has(h.slotId));
    if (this.bailing) {
      if (hull.floodL < B.bailStopL) this.bailing = false;
    } else if (hull.floodL > B.bailStartL) {
      this.bailing = true;
    }
    const needRepair = holes.length > 0;
    // Achique: sin agujeros reparables pendientes, o por encima de bailCriticalL aunque los haya (PLAN §2.3, M6.8).
    const needBail = this.bailing && bucketKnown(s, p) && (!needRepair || hull.floodL > B.bailCriticalL);

    if (p.station?.type === 'helm') {
      // Con trabajo pendiente se suelta el timón (una pulsación de E) y se baja a la bodega.
      if (needRepair || needBail) {
        f.interact = !p.interactHeld;
        return f;
      }
      f.moveX = this.steerCommand(s);
      // Barco clavado (contra una isla o en ceñida): arría la vela un rato para soltar el empuje del viento.
      if (this.freeingTicks === 0 && s.controls.speedMs < B.pinSpeedMs && s.controls.hoist > 0.5) {
        this.slowTicks += 1;
        if (this.slowTicks > B.pinS * TICK_HZ) {
          this.freeingTicks = B.freeS * TICK_HZ;
          this.slowTicks = 0;
        }
      } else if (this.freeingTicks === 0) {
        this.slowTicks = 0;
      }
      if (this.freeingTicks > 0) {
        this.freeingTicks -= 1;
        f.moveZ = s.controls.hoist > 0 ? (s.tick % 2 === 0 ? -1 : 0) : 0;
        return f;
      }
      // Izado: pulsaciones alternas de W; cada flanco sube un paso (PLAN.md §2.3).
      f.moveZ = s.controls.hoist < 1 ? (s.tick % 2 === 0 ? 1 : 0) : 0;
      return f;
    }
    if (p.station) return f;

    if (needRepair) {
      this.repair(s, p, holes, f);
    } else if (needBail) {
      this.bail(s, p, f);
    } else {
      this.toHelm(p, f);
    }
    return f;
  }

  /** Suma la distancia horizontal recorrida, para cambiar de bordo cada tackSpacingM. */
  private trackDistance(s: SimulationState): void {
    if (!s.ship) return;
    const cur = { x: s.ship.pos.x, z: s.ship.pos.z };
    if (this.lastShip) this.distSinceTackM += dist2(cur, this.lastShip);
    this.lastShip = cur;
  }

  /**
   * Rumbo de navegación: directo al puerto, o con bordos si el puerto cae a menos de tackTriggerDeg del viento. Los
   * bordos alternan ±tackAngleDeg cada tackSpacingM de recorrido (PLAN §2.3, M6.8). Fuera de ceñida se abate hacia el
   * lado en que ya está la proa, porque cruzar el viento de frente lo dejaría parado.
   */
  private navHeading(s: SimulationState): number {
    const pos = s.ship?.pos ?? { x: 0, z: 0 };
    const bearing = Math.atan2(this.port.z - pos.z, this.port.x - pos.x);
    const windFrom = s.controls.wind.dirRad + Math.PI;
    const offset = wrapAngle(bearing - windFrom);
    if (Math.abs(offset) >= B.tackTriggerDeg * DEG) {
      this.tackSign = 0;
      this.distSinceTackM = 0;
      return bearing;
    }
    if (this.tackSign === 0) this.tackSign = offset >= 0 ? 1 : -1;
    const headingOff = wrapAngle(s.controls.headingRad - windFrom);
    if (Math.abs(headingOff) < B.outOfIronsDeg * DEG) {
      this.tackSign = headingOff >= 0 ? 1 : -1;
      this.distSinceTackM = 0;
    }
    if (this.distSinceTackM >= B.tackSpacingM) {
      this.tackSign = -this.tackSign;
      this.distSinceTackM = 0;
    }
    return windFrom + this.tackSign * B.tackAngleDeg * DEG;
  }

  /** Holgura mínima (m) entre el pasillo de proa y los obstáculos del tramo de lookAheadM; negativa si choca. */
  private clearance(s: SimulationState, heading: number): number {
    const pos = s.ship?.pos ?? { x: 0, z: 0 };
    const dx = Math.cos(heading);
    const dz = Math.sin(heading);
    let best = Infinity;
    for (const c of this.circles) {
      const along = clamp((c.x - pos.x) * dx + (c.z - pos.z) * dz, 0, B.lookAheadM);
      const px = pos.x + dx * along - c.x;
      const pz = pos.z + dz * along - c.z;
      const gap = Math.hypot(px, pz) - c.r - B.corridorHalfWidthM;
      if (gap < best) best = gap;
    }
    return best;
  }

  /** Rumbo a seguir: el de navegación, desviado avoidDeviationDeg si el tramo de lookAheadM corta un obstáculo. */
  private desiredHeading(s: SimulationState): number {
    const base = this.navHeading(s);
    const dev = B.avoidDeviationDeg * DEG;
    if (this.avoidSign !== 0) {
      if (this.clearance(s, base) >= 0) this.avoidSign = 0;
      else return this.keepOffWind(s, base + this.avoidSign * dev);
    }
    if (this.clearance(s, base) < 0) {
      const left = base + dev;
      const right = base - dev;
      const cl = this.clearance(s, left);
      const cr = this.clearance(s, right);
      if (cl >= 0) this.avoidSign = 1;
      else if (cr >= 0) this.avoidSign = -1;
      else this.avoidSign = cl >= cr ? 1 : -1;
      return this.keepOffWind(s, base + this.avoidSign * dev);
    }
    return base;
  }

  /**
   * Un rumbo deseado no entra en la zona sin navegación: la desviación por obstáculos (M6.8) no puede llevar la proa
   * a menos de closeHauledDeg del viento, porque en ceñida el barco se para y el timón ya no gobierna.
   */
  private keepOffWind(s: SimulationState, h: number): number {
    const windFrom = s.controls.wind.dirRad + Math.PI;
    const twa = wrapAngle(h - windFrom);
    const lim = B.closeHauledDeg * DEG;
    if (Math.abs(twa) >= lim) return h;
    return windFrom + (twa >= 0 ? lim : -lim);
  }

  /**
   * Órdenes del timón (steerDelta en [-1, 1]). Convenio de §2.3 y rudder.ts: un ángulo positivo da par de guiñada
   * positivo y el rumbo baja. Un PD sobre el rumbo da el ángulo de timón deseado; la rueda lo persigue.
   */
  private steerCommand(s: SimulationState): number {
    const ship = s.ship;
    if (!ship) return 0;
    const error = wrapAngle(s.controls.headingRad - this.desiredHeading(s));
    const headingRate = -ship.angvel.y;
    const rudderCmd = clamp(
      B.steerKpRudderPerRad * error + B.steerKdRudderPerRadPerS * headingRate,
      -RUDDER_MAX_RAD,
      RUDDER_MAX_RAD,
    );
    return clamp(B.steerWheelGainPerRad * (rudderCmd - s.controls.rudderAngleRad), -1, 1);
  }

  /**
   * Ruta a un objetivo. Si el objetivo está en otro nivel, hay que pasar por la escalera: sus dos extremos, sobre el
   * eje (x = 0), en el orden de la marcha. Se fija al cambiar de objetivo.
   */
  private setRoute(p: PlayerState, target: Pt, targetHold: boolean): void {
    this.route = [];
    this.routeIdx = 0;
    const here: Pt = { x: p.localPos.x, z: p.localPos.z };
    // Sobre la rampa el lado no cambia de golpe: se sigue hacia el extremo del lado del objetivo (sin dar la vuelta).
    const onRampNow = Math.abs(here.x) < RAMP_HALF_W + 0.05 && here.z > RAMP_Z_TOP && here.z < RAMP_Z_FOOT;
    if (onRampNow) {
      // Se centra en el eje de la rampa (x = 0) antes de seguirla: de lado, la cápsula roza el borde y se atasca.
      const axis: Waypoint = { x: 0, z: here.z, tol: B.axisReachM };
      this.route = targetHold ? [axis, axisPt(STAIR_FOOT), ...enterPath(target)] : [axis, axisPt(STAIR_TOP)];
      return;
    }
    const hereHold = inHold(p);
    if (hereHold && targetHold) this.route = [...pathToFoot(here), ...enterPath(target)];
    else if (!hereHold && targetHold) this.route = [axisPt(STAIR_TOP), ...enterPath(target)];
    else if (hereHold && !targetHold) this.route = [...pathToFoot(here), axisPt(STAIR_TOP)];
  }

  /**
   * Lleva el pie a `target` (con `targetHold` indicando si está en la bodega) siguiendo la ruta. Devuelve si ha
   * llegado y si se ha atascado (sin avanzar en stuckS).
   */
  private walkTo(
    p: PlayerState,
    target: Pt,
    targetHold: boolean,
    f: PlayerInputFrame,
    precise = false,
  ): { arrived: boolean; stuck: boolean } {
    const here: Pt = { x: p.localPos.x, z: p.localPos.z };
    const key = `${targetHold}:${target.x.toFixed(2)}:${target.z.toFixed(2)}`;
    if (key !== this.goalKey) {
      this.goalKey = key;
      this.bestDist = Infinity;
      this.stuckTicks = 0;
      this.setRoute(p, target, targetHold);
    }
    const prevIdx = this.routeIdx;
    while (
      this.routeIdx < this.route.length &&
      dist2(here, this.route[this.routeIdx]!) <= (this.route[this.routeIdx]!.tol ?? B.waypointReachM)
    ) {
      this.routeIdx += 1;
    }
    if (this.routeIdx !== prevIdx) {
      // Otro waypoint: la distancia previa no es comparable, se empieza a medir el progreso de nuevo.
      this.bestDist = Infinity;
      this.stuckTicks = 0;
    }
    const wp = this.routeIdx < this.route.length ? this.route[this.routeIdx]! : target;
    const d = dist2(here, wp);
    if (d < this.bestDist - 0.02) {
      this.bestDist = d;
      this.stuckTicks = 0;
    } else {
      this.stuckTicks += 1;
    }
    const stuck = this.stuckTicks > STUCK_TICKS;
    const tol = precise ? B.preciseArriveM : B.arriveM;
    // Solo el objetivo final da por llegada; un punto intermedio se cumple en el bucle de arriba (si no, se congela).
    if (wp === target && d < tol) {
      this.stuckTicks = 0;
      return { arrived: true, stuck: false };
    }
    const yaw = Math.atan2(wp.x - here.x, wp.z - here.z);
    const err = wrapAngle(yaw - p.yaw);
    f.lookYawDelta = clamp(err, -B.walkYawStepRad, B.walkYawStepRad);
    f.moveZ = Math.abs(err) < 0.6 ? 1 : 0;
    return { arrived: false, stuck };
  }

  /** Gira la mirada hacia un punto (desde los ojos del jugador), con un paso acotado por tick. */
  private aim(p: PlayerState, target: Vec3, f: PlayerInputFrame): void {
    const eye = lookRay(p).eye;
    const dx = target.x - eye.x;
    const dy = target.y - eye.y;
    const dz = target.z - eye.z;
    const yaw = Math.atan2(dx, dz);
    const lim = TUNING.camera.pitchLimitDeg * DEG;
    const pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -lim, lim);
    f.lookYawDelta = clamp(wrapAngle(yaw - p.yaw), -B.lookStepRad, B.lookStepRad);
    f.lookPitchDelta = clamp(pitch - p.pitch, -B.lookStepRad, B.lookStepRad);
  }

  /**
   * Pies de la bodega desde los que el jugador alcanza `target` (radio `radiusM`, alcance `reachM`), según la misma
   * geometría que repair.ts: distancia de los ojos al centro menos el radio. Solo puntos fuera de la barrera.
   */
  private standsFor(target: Vec3, radiusM: number, reachM: number): Pt[] {
    const key = `${target.x.toFixed(3)},${target.y.toFixed(3)},${target.z.toFixed(3)},${radiusM},${reachM}`;
    const cached = this.standCache.get(key);
    if (cached) return cached;
    const out: Pt[] = [];
    const eyeY = HOLD_FLOOR + P.eyeHeightM;
    const g = B.standGridM;
    for (let x = -STAND_X_MAX; x <= STAND_X_MAX + 1e-9; x += g) {
      for (let z = STAND_Z_MIN; z <= STAND_Z_MAX + 1e-9; z += g) {
        if (holdBlocked(x, z) || !planReachable(x, z)) continue;
        if (dist3({ x, y: eyeY, z }, target) - radiusM <= reachM - B.standReachMarginM) out.push({ x, z });
      }
    }
    this.standCache.set(key, out);
    return out;
  }

  /** Pie alcanzable más cercano a `from`, o null si no hay ninguno. */
  private nearestStand(stands: readonly Pt[], from: Pt): Pt | null {
    let best: Pt | null = null;
    let bestD = Infinity;
    for (const s of stands) {
      const d = dist2(from, s);
      if (d < bestD) {
        best = s;
        bestD = d;
      }
    }
    return best;
  }

  /** Vuelve al timón: camina al puesto, mira la rueda y pulsa E (flanco) para ocuparlo. */
  private toHelm(p: PlayerState, f: PlayerInputFrame): void {
    const r = this.walkTo(p, HELM_STAND, false, f);
    if (r.stuck) {
      // Sin avance: se replanifica la ruta desde donde está en el siguiente tick.
      this.goalKey = '';
      return;
    }
    if (!r.arrived) return;
    this.aim(p, HELM_CENTER, f);
    const it = pickInteractable(p.localPos, p.yaw, p.pitch);
    if (it?.type === 'helm') f.interact = !p.interactHeld;
  }

  /** Parchea el agujero alcanzable más cercano: camina a un pie desde el que llega, lo mira y mantiene E. */
  private repair(s: SimulationState, p: PlayerState, holes: readonly HoleState[], f: PlayerInputFrame): void {
    if (p.inventory.planks < B.plankRefillBelow && p.inventory.tar === 0 && !this.chestBlocked) {
      this.refillPlanks(p, f);
      return;
    }
    const here: Pt = { x: p.localPos.x, z: p.localPos.z };
    // Objetivo fijo mientras el agujero siga abierto: si se re-elige en cada tick, dos pies casi equidistantes se
    // alternan y el bot da vueltas (M6.8).
    let best: { h: HoleState; stand: Pt } | null = null;
    const kept = this.repairHoleId === null ? undefined : holes.find((h) => h.slotId === this.repairHoleId);
    if (kept && this.repairStand) {
      best = { h: kept, stand: this.repairStand };
    } else {
      let bestD = Infinity;
      for (const h of holes) {
        const slot = SHIP_SHAPE.holeSlots[h.slotId];
        if (!slot) throw new Error(`repair: no hay ranura ${h.slotId}`);
        const stand = this.nearestStand(this.standsFor(slot.position, R.holeRadiusM, R.reachM), here);
        if (!stand) {
          // Ningún pie de la bodega llega a ese agujero (está fuera de la zona de pies alcanzable).
          this.unreachable.add(h.slotId);
          continue;
        }
        const d = dist2(here, stand);
        if (d < bestD) {
          bestD = d;
          best = { h, stand };
        }
      }
      if (!best) return;
      this.repairHoleId = best.h.slotId;
      this.repairStand = best.stand;
    }
    const slot = SHIP_SHAPE.holeSlots[best.h.slotId];
    if (!slot) return;
    const r = this.walkTo(p, best.stand, true, f, true);
    if (r.stuck) {
      this.unreachable.add(best.h.slotId);
      this.goalKey = '';
      this.repairHoleId = null;
      this.repairStand = null;
      return;
    }
    if (!r.arrived) return;
    this.aim(p, slot.position, f);
    const hole = aimedHole(p, s.hull);
    if (hole && hole.slotId === best.h.slotId) {
      f.interact = true;
      this.aimTicks += 1;
      if (this.aimTicks > STUCK_TICKS) {
        // Mantiene E sin que el agujero se cierre: no progresa; se descarta.
        this.unreachable.add(best.h.slotId);
        this.aimTicks = 0;
      }
    } else {
      this.aimTicks = 0;
    }
  }

  /** Va a la caja de tablas (en la bodega) y pulsa E (flanco) para coger tablas. */
  private refillPlanks(p: PlayerState, f: PlayerInputFrame): void {
    const box = SHIP_SHAPE.plankBox;
    const stand: Pt = { x: box.center.x, z: box.center.z - B.chestStandOffsetM };
    const r = this.walkTo(p, stand, true, f, true);
    if (r.stuck) {
      this.chestBlocked = true;
      this.goalKey = '';
      return;
    }
    if (!r.arrived) return;
    this.aim(p, { x: box.center.x, y: box.center.y, z: box.center.z }, f);
    const it = pickInteractable(p.localPos, p.yaw, p.pitch);
    if (it?.type === 'plankChest') f.interact = !p.interactHeld;
  }

  /** Achica: coge el cubo, lo llena en la bodega y lo vacía en una escota alcanzable o por la borda. */
  private bail(s: SimulationState, p: PlayerState, f: PlayerInputFrame): void {
    const hand = handItem(p.inventory);
    if (!hand || hand.defId !== 'bucket') {
      this.fetchBucket(s, p, f);
      return;
    }
    if (hand.liters < R.bucketCapacityL) {
      if (s.hull.floodL < R.bucketFillMinL) {
        this.bailing = false;
        return;
      }
      const r = this.walkTo(p, FILL_SPOT, true, f);
      if (!r.arrived) return;
      this.aim(p, { x: FILL_SPOT.x, y: HOLD_FLOOR, z: FILL_SPOT.z }, f);
      f.interact = true;
      return;
    }
    // Cubo lleno: vaciar. En la bodega, mirando una escota alcanzable; si no, por la borda en cubierta.
    if (inHold(p) && !this.scupperBlocked) {
      const scup = nearestScupper(p);
      const stand = this.nearestStand(this.standsFor(scup, R.scupperRadiusM, I.rangeM), { x: p.localPos.x, z: p.localPos.z });
      if (!stand) {
        this.scupperBlocked = true;
        return;
      }
      const r = this.walkTo(p, stand, true, f, true);
      if (r.stuck) {
        this.scupperBlocked = true;
        this.goalKey = '';
        return;
      }
      if (!r.arrived) return;
      this.aim(p, scup, f);
      if (aimsScupper(p, scup)) f.interact = true;
      return;
    }
    const r = this.walkTo(p, railStand(), false, f);
    if (!r.arrived) return;
    f.interact = true;
  }

  /** Va al cubo del mundo y lo coge (E por flanco) cuando lo mira. */
  private fetchBucket(s: SimulationState, p: PlayerState, f: PlayerInputFrame): void {
    const item = s.items.find((it) => it.item.defId === 'bucket');
    if (!item) {
      this.bailing = false;
      return;
    }
    const r = this.walkTo(p, { x: item.pos.x, z: item.pos.z }, item.floorY === HOLD_FLOOR, f);
    if (!r.arrived) return;
    this.aim(p, { x: item.pos.x, y: item.pos.y + 0.2, z: item.pos.z }, f);
    const { eye, dir } = lookRay(p);
    if (pickWorldItem(s.items, eye, dir)?.id === item.id) f.interact = !p.interactHeld;
  }
}
