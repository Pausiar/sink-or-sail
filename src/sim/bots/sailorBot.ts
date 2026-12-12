// Bot de navegación (PLAN.md M6.8). Entrega un PlayerInputFrame por tick, como un jugador de teclado: sube al timón
// y lo ocupa con E, iza la vela al 100 %, sigue el rumbo al puerto con bordos, esquiva islas y rocas, y si hay
// agujeros baja a la bodega a parchearlos (y a achicar con el cubo si hay mucha agua). Solo LEE el estado de la
// simulación; no escribe en ella. Puro: sin azar ni reloj.

import { TUNING } from '../../shared/tuning';
import { clamp, wrapAngle } from '../../shared/math';
import type { PlayerId } from '../../shared/types';
import type { SimulationState } from '../simulation';
import type { HoleState, PlayerState, WorldObjectState, ChestState, ShipPose } from '../core/state';
import type { Enemy as EnemyState } from '../enemies/enemyCommon';
import { canSwing } from '../combat/melee';
import { tentacleTargets } from '../director/seaThreats';
import { hullHalfWidthAt } from '../ship/shipShape';
import type { Vec3 } from '../physics/buoyancy';
import { DECK_LAYOUT } from '../physics/deckWorld';
import { DECK_INTERACTABLES, pickInteractable, raySphereT } from '../player/interaction';
import { handItem } from '../player/inventory';
import { emptyInputFrame, type PlayerInputFrame } from '../players/inputFrame';
import { aimedHole } from '../ship/repair';
import type { ShipBox } from '../ship/shipShape';
import { SHIP_SHAPE, waterlineHalfBeamAt } from '../ship/shipShape';
import { floorLevelAt, lookRay, pickWorldItem } from '../items/pickups';
import { worldLookRay } from '../items/chests';
import { CHEST_HEIGHT_M } from '../items/itemDefs';
import { shipToWorld, worldToShip } from '../player/boarding';
import type { IslandSpec, WorldSpec } from '../world/worldGen';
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
/** Combate del explorador (M9.6): alcance de golpe (m), radio de retirada ante el aviso del esqueleto (m), periodo de golpe (ticks) y umbral de curación (vida). */
const FOE_REACH_M = 2;
const WINDUP_RETREAT_M = 3;
/** Distancia a la que el explorador entra a pegar: dentro del arco de los puños (1,2 m de alcance) y del remo. */
const CLOSE_IN_M = 1;
const SWING_PERIOD_TICKS = 60;
const HEAL_BELOW_HP = 40;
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
/** true si el tramo de cubierta `a`→`b` pasa por la zona del ramal (la rampa y su hueco lateral). */
function crossesRamp(a: Pt, b: Pt): boolean {
  for (let i = 0; i <= 40; i += 1) {
    const t = i / 40;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    if (Math.abs(x) < RAMP_HALF_W + 0.1 && z > RAMP_Z_TOP - 0.1 && z < RAMP_Z_FOOT + 0.1) return true;
  }
  return false;
}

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

/** Modo del bot: navegación al puerto (M6.8) o explorador, que además fondea y recoge en islas (M7.6). */
export type BotMode = 'sailor' | 'explorer';

/** Fase del explorador: navegar, fondear, desembarcar, recoger, volver y levar. */
type ExPhase = 'sail' | 'capstanDrop' | 'toRail' | 'jump' | 'swimIsland' | 'loot' | 'swimBack' | 'capstanRaise';

/** Visita de una isla: su desembarco (orilla), el punto de fondeo en el mar junto a ella. */
interface Visit {
  readonly island: IslandSpec;
  readonly landing: Pt;
  /** Fondeo actual: se replanea mientras el barco navega (viento y posición cambian). */
  anchor: Pt;
}

/** Distancia de `p` al segmento a→b (horizontal), su punto más cercano y la fracción del segmento. */
function segmentInfo(p: Pt, a: Pt, b: Pt): { d: number; t: number; at: Pt } {
  const vx = b.x - a.x;
  const vz = b.z - a.z;
  const len2 = vx * vx + vz * vz;
  const t = len2 === 0 ? 0 : clamp(((p.x - a.x) * vx + (p.z - a.z) * vz) / len2, 0, 1);
  const at = { x: a.x + vx * t, z: a.z + vz * t };
  return { d: dist2(p, at), t, at };
}

/**
 * Punto de fondeo junto a una isla: el más cercano a `prev` (salida o fondeo anterior) entre los de una corona a
 * r + anchorOffsetM, tal que el tramo recto `prev`→punto no corta ningún obstáculo con holgura. Determinista.
 */
function anchorFor(isl: IslandSpec, prev: Pt, circles: readonly Circle[], windFrom: number): Pt {
  // Pasadas: primero tramo recto libre desde `prev` y destino no a barlovento cerrado (en ceñida el barco no llega);
  // luego sin el filtro de barlovento; y al final solo con el punto libre.
  const passes = [
    { straight: true, upwind: true },
    { straight: true, upwind: false },
    { straight: false, upwind: false },
  ];
  for (const { straight, upwind } of passes) {
    let best: Pt | null = null;
    let bestLen = Infinity;
    for (let angDeg = 0; angDeg < 360; angDeg += 10) {
      for (const extra of [0, 6, 12, 18]) {
        const a = angDeg * DEG;
        const d = isl.r + B.anchorOffsetM + extra;
        const c = { x: isl.x + Math.cos(a) * d, z: isl.z + Math.sin(a) * d };
        const len = dist2(prev, c);
        if (len >= bestLen) continue;
        const bearing = Math.atan2(c.z - prev.z, c.x - prev.x);
        if (upwind && Math.abs(wrapAngle(bearing - windFrom)) < B.anchorUpwindDeg * DEG) continue;
        const pointOk = circles.every((k) => dist2(c, k) > k.r + B.anchorClearM);
        const lineOk = !straight || circles.every((k) => segmentInfo(k, prev, c).d > k.r + B.anchorClearM);
        if (pointOk && lineOk) {
          best = c;
          bestLen = len;
        }
      }
    }
    if (best) return best;
  }
  throw new Error(`sailorBot: no hay punto de fondeo junto a la isla en (${isl.x.toFixed(0)}, ${isl.z.toFixed(0)})`);
}

/** Las islas más cercanas a la ruta salida→puerto, en orden de recorrido, con su desembarco y fondeo. */
function planVisits(world: WorldSpec, circles: readonly Circle[], windFrom: number): Visit[] {
  const ranked = world.islands
    .map((isl) => ({ isl, info: segmentInfo({ x: isl.x, z: isl.z }, world.start, world.port) }))
    .sort((a, b) => a.info.d - b.info.d)
    .slice(0, B.explorerIslands);
  ranked.sort((a, b) => a.info.t - b.info.t);
  // Cada fondeo se busca del lado por el que llega el barco (salida, o el fondeo anterior): la ruta cruza la isla.
  let prev: Pt = world.start;
  return ranked.map(({ isl }) => {
    const anchor = anchorFor(isl, prev, circles, windFrom);
    prev = anchor;
    return { island: isl, landing: { x: isl.landing.x, z: isl.landing.z }, anchor };
  });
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
  /** Explorador (M7.6): modo, visitas, fase y lo necesario para cada paso. */
  private readonly mode: BotMode;
  private visits: Visit[] = [];
  private planned = false;
  private readonly world: WorldSpec;
  private phase: ExPhase = 'sail';
  private visitIdx = 0;
  /** Destino de navegación: el fondeo de la visita actual o el puerto. */
  private navTarget: Pt;
  private sideSign = 1;
  private jumpTicks = 0;
  private wKey = '';
  private wBest = Infinity;
  private wStuck = 0;
  /** Combate del explorador (M9.6): ticks hasta el siguiente golpe. */
  private swingCd = 0;
  /** Kraken (M10.5): tentáculo al que el bot se está defendiendo (null si ninguno). */
  private tentacleId: number | null = null;
  private tentacleSide: number | null = null;
  private swimIdx = 0;
  private climbTicks = 0;
  private lootTarget: { kind: 'obj' | 'chest'; id: number } | null = null;
  private readonly lootFailed = new Set<number>();
  private lootAimTicks = 0;
  private lootTaken = 0;
  private visitsDone = 0;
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
    mode: BotMode = 'sailor',
  ) {
    this.port = world.port;
    const c: Circle[] = [];
    for (const isl of world.islands) c.push({ x: isl.x, z: isl.z, r: isl.r });
    for (const g of world.rockGroups) for (const r of g.rocks) c.push({ x: r.x, z: r.z, r: r.r });
    for (const r of world.reef) c.push({ x: r.x, z: r.z, r: r.r });
    this.circles = c;
    this.mode = mode;
    this.world = world;
    this.navTarget = world.port;
  }

  /** Explorador: planea las visitas una vez, con el viento del primer tick (la ruta depende de él). */
  private planOnce(s: SimulationState): void {
    if (this.mode !== 'explorer' || this.planned) return;
    this.planned = true;
    this.visits = planVisits(this.world, this.circles, s.controls.wind.dirRad + Math.PI);
    this.navTarget = this.visits[0]?.anchor ?? this.world.port;
  }

  /** Diagnóstico del explorador: visitas completas, objetos y cofres que ha recogido o abierto. */
  /** Fase actual del explorador (diagnóstico, M9.6). En modo sailor no hay fases de explorador. */
  phaseName(): string {
    return this.mode === 'explorer' ? this.phase : 'sailor';
  }

  explorerStats(): { visits: number; taken: number } {
    return { visits: this.visitsDone, taken: this.lootTaken };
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
    this.planOnce(s);
    if (s.phase !== 'playing') return f;
    if (p.frame === 'world') {
      if (this.mode === 'explorer') this.exploreWorld(s, p, f);
      return f;
    }
    if (p.frame !== 'deck') return f;
    if (this.mode === 'explorer' && this.phase === 'sail' && this.atAnchor(s)) this.phase = 'capstanDrop';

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
      // Kraken (M10.5): un tentáculo golpeable justo ahora pide cubierta; se suelta el timón (una pulsación de E).
      if (tentacleTargets(s).length > 0) {
        f.interact = !p.interactHeld;
        return f;
      }
      // El explorador suelta el timón para fondear o desembarcar (una pulsación de E).
      if (this.mode === 'explorer' && this.phase !== 'sail') {
        f.interact = !p.interactHeld;
        return f;
      }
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
      // Explorador: cerca del fondeo arría la vela para perder velocidad y poder fondear (M7.6).
      if (this.mode === 'explorer' && this.phase === 'sail' && this.nearAnchor(s)) {
        f.moveZ = s.controls.hoist > 0 ? (s.tick % 2 === 0 ? -1 : 0) : 0;
        return f;
      }
      // Izado: pulsaciones alternas de W; cada flanco sube un paso (PLAN.md §2.3).
      f.moveZ = s.controls.hoist < 1 ? (s.tick % 2 === 0 ? 1 : 0) : 0;
      return f;
    }
    if (p.station) {
      if (this.mode === 'explorer') this.exploreDeck(s, p, f);
      return f;
    }

    // Kraken (M10.5): un tentáculo alzado en la borda se golpea con el remo antes que cualquier otra tarea.
    if (this.defendTentacle(s, p, f)) return f;

    if (needRepair) {
      this.repair(s, p, holes, f);
    } else if (needBail) {
      this.bail(s, p, f);
    } else if (this.mode === 'explorer' && this.phase !== 'sail') {
      this.exploreDeck(s, p, f);
    } else {
      this.toHelm(p, f);
    }
    return f;
  }

  /**
   * Defensa contra el kraken desde cubierta (M10.5): al tentáculo alzado más cercano (aviso o golpe, la sim ya lo
   * marca como golpeable) se va a la borda de su mismo lado, a la altura de su z, y se le golpea con el remo cuando
   * está alineado y en alcance. true si ha tomado la entrada del tick.
   */
  private defendTentacle(s: SimulationState, p: PlayerState, f: PlayerInputFrame): boolean {
    // El enfriamiento del remo baja aquí también: solo lo baja fight(), y sin esto el bot no volvería a golpear.
    this.swingCd = Math.max(0, this.swingCd - 1);
    const targets = tentacleTargets(s);
    if (targets.length === 0) return false;
    // Objetivo fijo mientras sea golpeable: si cambiara cada tick, el bot oscilaría entre dos tentáculos.
    let best = targets.find((t) => t.id === this.tentacleId);
    if (!best) {
      best = targets[0]!;
      let bestD = Infinity;
      // El costado de la última elección manda: si el bot cambiara de costado con cada tentáculo oculto, no llegaría.
      const mySide = this.tentacleSide ?? (Math.sign(p.localPos.x) || 1);
      for (const t of targets) {
        // Mismo costado primero: cruzar la cubierta (palo, escotilla) no está resuelto en el bot.
        const cross = Math.sign(t.center.x) === mySide ? 0 : 1000;
        const d = dist2({ x: p.localPos.x, z: p.localPos.z }, { x: t.center.x, z: t.center.z }) + cross;
        if (d < bestD) {
          bestD = d;
          best = t;
        }
      }
      this.tentacleId = best.id;
      this.tentacleSide = Math.sign(best.center.x) || 1;
    }
    const side = Math.sign(best.center.x) || 1;
    const half = hullHalfWidthAt(SHIP_SHAPE.deckY, best.center.z);
    const stand: Pt = { x: side * (half - B.tentacleStandInM), z: best.center.z };
    const here: Pt = { x: p.localPos.x, z: p.localPos.z };
    if (dist2(here, stand) > B.tentacleReachM) {
      this.walkTo(p, stand, false, f);
      return true;
    }
    this.aim(p, best.center, f);
    // Alineado cuando el giro pedido ya es pequeño (la mirada llega en pocos pasos).
    const aligned = Math.abs(f.lookYawDelta) < 0.03 && Math.abs(f.lookPitchDelta) < 0.03;
    if (aligned && this.swingCd === 0 && canSwing(p)) {
      f.primary = true;
      this.swingCd = B.tentacleSwingTicks;
    }
    return true;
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
    const bearing = Math.atan2(this.navTarget.z - pos.z, this.navTarget.x - pos.x);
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
    // Lado por el que se rodea el ramal en cubierta (determinista: el lado en que está el jugador, o babor a 0).
    const sgn = here.x < 0 ? -1 : 1;
    // Rodeo del ramal por el costado: de la cabeza de la escalera (fuera de la rampa) al pie, sin pisarla (M7.6).
    const around = (): Waypoint[] => [
      { x: sgn * APPROACH_X_M, z: RAMP_Z_TOP - B.stairMarginM, tol: B.axisReachM },
      { x: sgn * APPROACH_X_M, z: RAMP_Z_FOOT + B.stairMarginM, tol: B.axisReachM },
    ];
    // Sobre la rampa el lado no cambia de golpe: se centra en el eje (x = 0) y se sale por la cabeza de la escalera.
    const onRampNow = Math.abs(here.x) < RAMP_HALF_W + 0.05 && here.z > RAMP_Z_TOP && here.z < RAMP_Z_FOOT;
    if (onRampNow) {
      const axis: Waypoint = { x: 0, z: here.z, tol: B.axisReachM };
      if (targetHold) {
        this.route = [axis, axisPt(STAIR_FOOT), ...enterPath(target)];
      } else {
        this.route = [axis, axisPt(STAIR_TOP)];
        if (crossesRamp(STAIR_TOP, target)) this.route.push(...around());
      }
      return;
    }
    const hereHold = inHold(p);
    if (hereHold && targetHold) this.route = [...pathToFoot(here), ...enterPath(target)];
    else if (!hereHold && targetHold) this.route = [axisPt(STAIR_TOP), ...enterPath(target)];
    else if (hereHold && !targetHold) this.route = [...pathToFoot(here), axisPt(STAIR_TOP)];
    else if (crossesRamp(here, target)) this.route = around();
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
    const key = `${targetHold}:${inHold(p)}:${target.x.toFixed(2)}:${target.z.toFixed(2)}`;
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

  /** true si el barco está fondeado-listo: junto al punto de fondeo de la visita actual y casi parado. */
  /** Explorador: a menos de anchorSlowM del fondeo de la visita (o del puerto), para arriar la vela. */
  private nearAnchor(s: SimulationState): boolean {
    if (!s.ship) return false;
    return dist2({ x: s.ship.pos.x, z: s.ship.pos.z }, this.navTarget) < B.anchorSlowM;
  }

  private atAnchor(s: SimulationState): boolean {
    const v = this.visits[this.visitIdx];
    if (!v || !s.ship) return false;
    return dist2({ x: s.ship.pos.x, z: s.ship.pos.z }, v.anchor) < B.anchorArriveM && s.controls.speedMs < B.anchorSpeedMs;
  }

  /** Lado de la borda (+1 estribor, −1 babor) hacia el desembarco de la visita, en coordenadas del barco. */
  private landingSide(s: SimulationState, landing: Pt): number {
    if (!s.ship) return 1;
    const loc = worldToShip(s.ship as ShipPose, { x: landing.x, y: s.ship.pos.y, z: landing.z });
    return loc.x >= 0 ? 1 : -1;
  }

  /** Acciones del explorador en cubierta: fondear, ir a la borda y saltar, o levar y volver al rumbo. */
  private exploreDeck(s: SimulationState, p: PlayerState, f: PlayerInputFrame): void {
    if (p.station?.type === 'capstan') {
      // Una pulsación más de E suelta el cabrestante; la anterior ya fondeó o viró el ancla.
      f.interact = !p.interactHeld;
      return;
    }
    const capstan = DECK_INTERACTABLES.find((it) => it.id === 'capstan');
    if (!capstan?.stand) throw new Error('sailorBot: no hay cabrestante');
    const anchor = s.controls.anchor.phase;
    const v = this.visits[this.visitIdx];
    switch (this.phase) {
      case 'capstanDrop': {
        if (anchor !== 'up') {
          this.phase = 'toRail';
          this.goalKey = '';
          return;
        }
        this.capstanPress(p, capstan, f);
        return;
      }
      case 'capstanRaise': {
        if (anchor === 'up') {
          this.finishVisit();
          return;
        }
        if (anchor === 'raising') return;
        this.capstanPress(p, capstan, f);
        return;
      }
      case 'toRail': {
        if (!v) return;
        const sgn = this.landingSide(s, v.landing);
        const stand: Pt = { x: sgn * (waterlineHalfBeamAt(0) - 0.3), z: 0 };
        const r = this.walkTo(p, stand, false, f);
        if (r.stuck) this.goalKey = '';
        if (r.arrived) {
          this.sideSign = sgn;
          this.phase = 'jump';
          this.jumpTicks = 0;
        }
        return;
      }
      case 'jump': {
        this.jumpTicks += 1;
        f.moveX = this.sideSign;
        f.sprint = true;
        const want = this.sideSign > 0 ? Math.PI / 2 : -Math.PI / 2;
        f.lookYawDelta = clamp(wrapAngle(want - p.yaw), -B.walkYawStepRad, B.walkYawStepRad);
        if (p.grounded && p.localPos.x * this.sideSign > B.jumpFromX) f.jump = true;
        if (this.jumpTicks > B.jumpMaxS * TICK_HZ) this.phase = 'toRail';
        return;
      }
      case 'swimBack': {
        // Ya en cubierta tras la escala: pasa a levar el ancla.
        this.phase = 'capstanRaise';
        this.climbTicks = 0;
        this.goalKey = '';
        return;
      }
      default:
        // Desde el agua sin escala (o sin fase): al timón a esperar la siguiente orden.
        this.phase = 'sail';
        return;
    }
  }

  /** Va al cabrestante y pulsa E (flanco) cuando lo tiene a mano: cada pulsación alterna el ancla. */
  private capstanPress(p: PlayerState, capstan: { pos: { x: number; z: number }; stand?: { x: number; z: number } }, f: PlayerInputFrame): void {
    const stand = capstan.stand!;
    const r = this.walkTo(p, stand, false, f, true);
    if (r.stuck) this.goalKey = '';
    if (!r.arrived) return;
    this.aim(p, { x: capstan.pos.x, y: SHIP_SHAPE.deckY + I.focusHeightM, z: capstan.pos.z }, f);
    const it = pickInteractable(p.localPos, p.yaw, p.pitch);
    if (it?.type === 'capstan') f.interact = !p.interactHeld;
  }

  /** Vuelve de la visita: lista para levar y pasar al siguiente destino. */
  private finishVisit(): void {
    this.visitsDone += 1;
    this.visitIdx += 1;
    this.navTarget = this.visits[this.visitIdx]?.anchor ?? this.port;
    this.phase = 'sail';
    this.lootTarget = null;
    this.lootFailed.clear();
    this.swimIdx = 0;
    this.wKey = '';
    this.goalKey = '';
  }

  /** Avanza hacia `target` (x, z) en el mundo a nado o a pie, con el mismo criterio de atasco que `walkTo`. */
  private walkWorld(p: PlayerState, target: Pt, tolM: number, f: PlayerInputFrame): { arrived: boolean; stuck: boolean } {
    const here: Pt = { x: p.worldPos.x, z: p.worldPos.z };
    const key = `${target.x.toFixed(2)}:${target.z.toFixed(2)}`;
    if (key !== this.wKey) {
      this.wKey = key;
      this.wBest = Infinity;
      this.wStuck = 0;
    }
    const d = dist2(here, target);
    if (d < this.wBest - 0.02) {
      this.wBest = d;
      this.wStuck = 0;
    } else {
      this.wStuck += 1;
    }
    if (d < tolM) return { arrived: true, stuck: false };
    const yaw = Math.atan2(target.x - here.x, target.z - here.z);
    const err = wrapAngle(yaw - p.yaw);
    f.lookYawDelta = clamp(err, -B.walkYawStepRad, B.walkYawStepRad);
    f.moveZ = Math.abs(err) < 0.6 ? 1 : 0;
    return { arrived: false, stuck: this.wStuck > STUCK_TICKS };
  }

  /** Mira un punto del mundo desde los ojos del jugador en el mar o en la isla. true si ya lo mira con precisión. */
  private aimWorld(p: PlayerState, target: Vec3, f: PlayerInputFrame): boolean {
    const eye = worldLookRay(p).eye;
    const dx = target.x - eye.x;
    const dy = target.y - eye.y;
    const dz = target.z - eye.z;
    const yaw = Math.atan2(dx, dz);
    const lim = TUNING.camera.pitchLimitDeg * DEG;
    const pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -lim, lim);
    const dYaw = wrapAngle(yaw - p.yaw);
    const dPitch = pitch - p.pitch;
    f.lookYawDelta = clamp(dYaw, -B.lookStepRad, B.lookStepRad);
    f.lookPitchDelta = clamp(dPitch, -B.lookStepRad, B.lookStepRad);
    return Math.abs(dYaw) < 0.03 && Math.abs(dPitch) < 0.03;
  }

  /** Fase del explorador fuera del barco: nadar al desembarco, recoger en la isla y volver a la escala. */
  /**
   * Combate fuera del barco (M9.6): cura con lo que lleva en la mano si la vida está baja; ataca con el remo (o puños) a
   * menos de FOE_REACH_M; retrocede mirando al esqueleto mientras avisa un golpe (windup) a menos de WINDUP_RETREAT_M.
   * true si ha tomado la entrada del tick (no hay que seguir con la ruta).
   */
  private fight(s: SimulationState, p: PlayerState, f: PlayerInputFrame): boolean {
    const hand = handItem(p.inventory);
    if (p.health < HEAL_BELOW_HP && (hand?.defId === 'banana' || hand?.defId === 'rum')) {
      f.consume = !p.consumeHeld;
    }
    this.swingCd = Math.max(0, this.swingCd - 1);
    const me: Pt = { x: p.worldPos.x, z: p.worldPos.z };
    let foe: EnemyState | null = null;
    let best = Infinity;
    for (const e of s.enemies) {
      if (e.phase === 'dead' || e.phase === 'hidden') continue;
      const d = dist2(me, { x: e.pos.x, z: e.pos.z });
      if (d < best) {
        best = d;
        foe = e;
      }
    }
    if (!foe || Math.sqrt(best) > (foe.kind === 'skeleton' ? WINDUP_RETREAT_M : FOE_REACH_M)) return false;
    const dd = Math.sqrt(best);
    const aligned = this.aimWorld(p, { x: foe.pos.x, y: foe.pos.y + 0.9, z: foe.pos.z }, f);
    if (foe.kind === 'skeleton' && foe.phase === 'windup' && dd < WINDUP_RETREAT_M) {
      f.moveZ = -1;
      return true;
    }
    if (dd > CLOSE_IN_M) {
      // Fuera del alcance de los puños (el remo llega más): se acerca con la mirada puesta en el enemigo.
      if (aligned) f.moveZ = 1;
      return true;
    }
    if (aligned && this.swingCd === 0 && canSwing(p)) {
      // Una pulsación cada SWING_PERIOD_TICKS: siempre es flanco para el sistema de golpes.
      f.primary = true;
      this.swingCd = SWING_PERIOD_TICKS;
    }
    return true;
  }

  private exploreWorld(s: SimulationState, p: PlayerState, f: PlayerInputFrame): void {
    const v = this.visits[this.visitIdx];
    if (!v) return;
    if (this.fight(s, p, f)) return;
    if (this.phase !== 'swimIsland' && this.phase !== 'loot' && this.phase !== 'swimBack') this.phase = 'swimIsland';
    if (this.phase === 'swimIsland') {
      const r = this.walkWorld(p, v.landing, B.landTolM, f);
      if (r.arrived) {
        this.phase = 'loot';
        this.lootTarget = null;
        this.lootAimTicks = 0;
      } else if (r.stuck) this.wKey = '';
      return;
    }
    if (this.phase === 'loot') {
      this.loot(s, p, v, f);
      return;
    }
    this.swimBack(s, p, f);
  }

  /** Recoge lo visible a `lootRadiusM` del desembarco: el más cercano primero. Un objeto o cofre que no se coge en STUCK_TICKS se descarta. */
  private loot(s: SimulationState, p: PlayerState, v: Visit, f: PlayerInputFrame): void {
    const near = (x: number, z: number): boolean => dist2({ x, z }, v.landing) <= B.lootRadiusM;
    const cands: { kind: 'obj' | 'chest'; id: number; pos: Vec3 }[] = [];
    for (const o of s.worldObjects as readonly WorldObjectState[]) {
      if (near(o.pos.x, o.pos.z) && !this.lootFailed.has(o.id)) cands.push({ kind: 'obj', id: o.id, pos: o.pos });
    }
    for (const c of s.chests as readonly ChestState[]) {
      if (!c.opened && near(c.pos.x, c.pos.z) && !this.lootFailed.has(c.id)) {
        cands.push({ kind: 'chest', id: c.id, pos: { x: c.pos.x, y: c.pos.y + CHEST_HEIGHT_M / 2, z: c.pos.z } });
      }
    }
    // Lo que tenía en el punto de mira ya no está: se ha cogido o abierto.
    if (this.lootTarget && !cands.some((c) => c.kind === this.lootTarget!.kind && c.id === this.lootTarget!.id)) {
      this.lootTaken += 1;
      this.lootTarget = null;
      this.lootAimTicks = 0;
    }
    if (cands.length === 0) {
      this.phase = 'swimBack';
      this.swimIdx = 0;
      this.wKey = '';
      return;
    }
    if (!this.lootTarget) {
      const here: Pt = { x: p.worldPos.x, z: p.worldPos.z };
      let best = cands[0]!;
      for (const c of cands) if (dist2(here, { x: c.pos.x, z: c.pos.z }) < dist2(here, { x: best.pos.x, z: best.pos.z })) best = c;
      this.lootTarget = { kind: best.kind, id: best.id };
      this.lootAimTicks = 0;
    }
    const t = cands.find((c) => c.kind === this.lootTarget!.kind && c.id === this.lootTarget!.id)!;
    const r = this.walkWorld(p, { x: t.pos.x, z: t.pos.z }, B.lootReachM, f);
    if (r.stuck) {
      this.lootFailed.add(t.id);
      this.lootTarget = null;
      this.wKey = '';
      return;
    }
    if (!r.arrived) return;
    const aligned = this.aimWorld(p, t.pos, f);
    if (!aligned) return;
    this.lootAimTicks += 1;
    if (this.lootAimTicks > STUCK_TICKS) {
      this.lootFailed.add(t.id);
      this.lootTarget = null;
      this.lootAimTicks = 0;
      return;
    }
    // Cofre: sostener E hasta que se abra. Objeto: una pulsación (flanco) lo coge.
    f.interact = t.kind === 'chest' ? true : !p.interactHeld;
  }

  /** Vuelve nadando a la escala de popa y pulsa E (con la mirada en ella) para subir a cubierta. */
  private swimBack(s: SimulationState, p: PlayerState, f: PlayerInputFrame): void {
    if (!s.ship) return;
    if (p.climb !== null) {
      // Ya sube: sin entrada hasta llegar a cubierta.
      this.climbTicks += 1;
      return;
    }
    const ladderZ = SHIP_SHAPE.boardingLadder.zM;
    const out = ladderZ - P.ladderOutsetM;
    // Se sale por el costado en que está el nadador y se rodea la popa (cruzar el casco de frente lo bloquea, M7.6).
    const wps = [
      shipToWorld(s.ship, { x: 2.6, y: 0, z: out }),
      shipToWorld(s.ship, { x: 0, y: 0, z: out }),
    ];
    const wp = wps[this.swimIdx];
    if (wp) {
      const r = this.walkWorld(p, { x: wp.x, z: wp.z }, 0.6, f);
      if (r.arrived) {
        this.swimIdx += 1;
        this.wKey = '';
      } else if (r.stuck) this.wKey = '';
      return;
    }
    const ladderC = shipToWorld(s.ship, {
      x: 0,
      y: (SHIP_SHAPE.boardingLadder.bottomY + SHIP_SHAPE.boardingLadder.topY) / 2,
      z: ladderZ,
    });
    const aligned = this.aimWorld(p, ladderC, f);
    if (!aligned) return;
    f.interact = !p.interactHeld;
    this.climbTicks += 1;
    if (this.climbTicks > 30 && p.climb === null) {
      // E no ha dado inicio a la subida (fuera de alcance): se vuelve a la ruta.
      this.climbTicks = 0;
      this.swimIdx = 0;
      this.wKey = '';
    }
  }
}
