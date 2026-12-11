// Navegación de los enemigos por isla (PLAN.md M9.1). Una rejilla por isla construida desde su heightfield: celda
// `navCellM`, transitable si la pendiente es menor que `navMaxSlopeDeg` y la altura mayor que `navMinHeightM`, y dentro
// del disco de la isla. A* con 8 vecinos. Presupuesto de búsquedas por tick compartido (`NavBudget`). El agente
// replanifica como mucho cada `navReplanS` y, si se atasca (poco avance en `stuckWindowS`), escala: paso lateral,
// replanificación y, si el llamador lo permite, teletransporte invisible al nodo transitable más cercano. Puro.
import { TUNING } from '../../shared/tuning';
import { sampleIslandHeight, slopeDegAt, type IslandField } from '../world/islands';

type V2 = { x: number; z: number };

/** Rejilla de navegación de una isla. `walk[i * nz + j]` = 1 si la celda es transitable. */
export interface NavGrid {
  readonly cell: number;
  readonly x0: number;
  readonly z0: number;
  readonly nx: number;
  readonly nz: number;
  readonly walk: Uint8Array;
}

/** Presupuesto de búsquedas A* por tick (compartido por todos los enemigos de la sim). */
export class NavBudget {
  private used = 0;

  reset(): void {
    this.used = 0;
  }

  /** Pide una búsqueda; false si ya se agotó el presupuesto de este tick. */
  take(): boolean {
    if (this.used >= TUNING.enemies.navSearchesPerTick) return false;
    this.used += 1;
    return true;
  }
}

/** Construye la rejilla de una isla desde su heightfield (pura). */
export function buildNavGrid(field: IslandField): NavGrid {
  const E = TUNING.enemies;
  const cell = E.navCellM;
  const nx = Math.ceil((2 * field.r) / cell) + 1;
  const nz = nx;
  const x0 = field.x - field.r;
  const z0 = field.z - field.r;
  const walk = new Uint8Array(nx * nz);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      if (Math.hypot(x - field.x, z - field.z) > field.r) continue;
      const h = sampleIslandHeight(field, x, z);
      if (h <= E.navMinHeightM) continue;
      if (slopeDegAt(field, x, z) >= E.navMaxSlopeDeg) continue;
      walk[i * nz + j] = 1;
    }
  }
  return { cell, x0, z0, nx, nz, walk };
}

/** Centro en coordenadas del mundo de la celda (i, j). */
export function cellCenter(g: NavGrid, i: number, j: number): V2 {
  return { x: g.x0 + i * g.cell, z: g.z0 + j * g.cell };
}

/** Índices de la celda más cercana a (x, z), dentro de la rejilla. */
export function cellOf(g: NavGrid, x: number, z: number): { i: number; j: number } {
  const i = Math.min(g.nx - 1, Math.max(0, Math.round((x - g.x0) / g.cell)));
  const j = Math.min(g.nz - 1, Math.max(0, Math.round((z - g.z0) / g.cell)));
  return { i, j };
}

/** true si la celda (i, j) existe y es transitable. */
export function isWalkable(g: NavGrid, i: number, j: number): boolean {
  return i >= 0 && j >= 0 && i < g.nx && j < g.nz && g.walk[i * g.nz + j] === 1;
}

/** Punto transitable más cercano a (x, z) (anillos de celdas), o null si la isla no tiene ninguno. */
export function nearestWalkable(g: NavGrid, x: number, z: number): V2 | null {
  const c = cellOf(g, x, z);
  const maxR = Math.max(g.nx, g.nz);
  for (let r = 0; r <= maxR; r++) {
    let best: V2 | null = null;
    let bestD = Infinity;
    for (let di = -r; di <= r; di++) {
      for (let dj = -r; dj <= r; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = c.i + di;
        const j = c.j + dj;
        if (!isWalkable(g, i, j)) continue;
        const p = cellCenter(g, i, j);
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/** Cola de prioridad mínima (índice de nodo, coste estimado) para el A*. */
class MinHeap {
  private readonly node: number[] = [];
  private readonly key: number[] = [];

  get size(): number {
    return this.node.length;
  }

  push(n: number, k: number): void {
    this.node.push(n);
    this.key.push(k);
    let i = this.node.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((this.key[p] as number) <= k) break;
      this.swap(i, p);
      i = p;
    }
  }

  pop(): number {
    const top = this.node[0] as number;
    const lastN = this.node.pop() as number;
    const lastK = this.key.pop() as number;
    if (this.node.length > 0) {
      this.node[0] = lastN;
      this.key[0] = lastK;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.node.length && (this.key[l] as number) < (this.key[m] as number)) m = l;
        if (r < this.node.length && (this.key[r] as number) < (this.key[m] as number)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.node[a], this.node[b]] = [this.node[b] as number, this.node[a] as number];
    [this.key[a], this.key[b]] = [this.key[b] as number, this.key[a] as number];
  }
}

/**
 * Camino A* de (from) a (to) en la rejilla, 8 vecinos (diagonales sin cortar esquinas). Devuelve los centros de celda
 * desde el primero después del origen hasta el destino, o null si no hay camino. Sin presupuesto: el llamador lo cuenta.
 */
export function findPath(g: NavGrid, from: V2, to: V2): V2[] | null {
  const s = cellOf(g, from.x, from.z);
  const t = cellOf(g, to.x, to.z);
  if (!isWalkable(g, s.i, s.j) || !isWalkable(g, t.i, t.j)) return null;
  const N = g.nx * g.nz;
  const idx = (i: number, j: number): number => i * g.nz + j;
  const gScore = new Float64Array(N).fill(Infinity);
  const parent = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const sIdx = idx(s.i, s.j);
  const tIdx = idx(t.i, t.j);
  const h = (i: number, j: number): number => {
    const dx = Math.abs(i - t.i);
    const dz = Math.abs(j - t.j);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  };
  const open = new MinHeap();
  gScore[sIdx] = 0;
  open.push(sIdx, h(s.i, s.j));
  const DI = [1, -1, 0, 0, 1, 1, -1, -1];
  const DJ = [0, 0, 1, -1, 1, -1, 1, -1];
  while (open.size > 0) {
    const cur = open.pop();
    if (closed[cur]) continue;
    if (cur === tIdx) break;
    closed[cur] = 1;
    const ci = Math.floor(cur / g.nz);
    const cj = cur - ci * g.nz;
    for (let k = 0; k < 8; k++) {
      const ni = ci + (DI[k] as number);
      const nj = cj + (DJ[k] as number);
      if (!isWalkable(g, ni, nj)) continue;
      const diag = DI[k] !== 0 && DJ[k] !== 0;
      // Sin cortar esquinas: una diagonal exige que sus dos ortogonales sean transitables.
      if (diag && (!isWalkable(g, ci + (DI[k] as number), cj) || !isWalkable(g, ci, cj + (DJ[k] as number)))) continue;
      const n = idx(ni, nj);
      if (closed[n]) continue;
      const ng = (gScore[cur] as number) + (diag ? Math.SQRT2 : 1);
      if (ng < (gScore[n] as number)) {
        gScore[n] = ng;
        parent[n] = cur;
        open.push(n, ng + h(ni, nj));
      }
    }
  }
  if (gScore[tIdx] === Infinity) return null;
  const out: V2[] = [];
  for (let at = tIdx; at !== -1 && at !== sIdx; at = parent[at] as number) {
    const i = Math.floor(at / g.nz);
    out.push(cellCenter(g, i, at - i * g.nz));
  }
  out.reverse();
  return out;
}

/** Resultado de un paso del agente: velocidad deseada y, si toca, el teletransporte al nodo válido más cercano. */
export interface NavStep {
  readonly vx: number;
  readonly vz: number;
  readonly teleport: V2 | null;
}

/** Agente que sigue una ruta hacia un objetivo y se recupera de los atascos (M9.1). */
export class NavAgent {
  private path: V2[] = [];
  private idx = 0;
  private replanS = 0;
  private needPlan = true;
  private lastGoal: V2 | null = null;
  private winS = 0;
  /** Distancia al objetivo al empezar la ventana de atasco. */
  private winDist: number | null = null;
  private stage = 0;
  private sidestep: { p: V2; untilS: number } | null = null;
  /** Escalones de recuperación usados seguidos (diagnóstico). */
  recoveries = 0;

  /** true si el agente tiene una ruta planificada. */
  get hasPath(): boolean {
    return this.path.length > 0;
  }

  /**
   * Un paso de `dtS`. Desde `pos` hacia `goal` a `speedMs` (0 = quieto). Pide búsquedas a `budget`; `canTeleport`
   * permite el último escalón (teletransporte invisible).
   */
  update(
    dtS: number,
    g: NavGrid,
    pos: V2,
    goal: V2,
    speedMs: number,
    budget: NavBudget,
    canTeleport: boolean,
  ): NavStep {
    const E = TUNING.enemies;
    this.replanS = Math.max(0, this.replanS - dtS);
    if (!this.lastGoal || Math.hypot(goal.x - this.lastGoal.x, goal.z - this.lastGoal.z) > g.cell) {
      this.needPlan = true;
    }
    if (this.needPlan && this.replanS <= 0 && budget.take()) {
      this.path = findPath(g, pos, goal) ?? [];
      this.idx = 0;
      this.lastGoal = { ...goal };
      this.needPlan = false;
      this.replanS = E.navReplanS;
    }
    if (this.sidestep && this.sidestep.untilS <= 0) this.sidestep = null;
    if (this.sidestep) this.sidestep.untilS -= dtS;
    // Siguiente punto de la ruta (se salta los ya alcanzados).
    while (this.idx < this.path.length - 1 && dist(pos, this.path[this.idx] as V2) < g.cell * 0.6) this.idx += 1;
    const target = this.sidestep?.p ?? this.path[this.idx] ?? goal;
    const dx = target.x - pos.x;
    const dz = target.z - pos.z;
    const len = Math.hypot(dx, dz);
    const wanting = speedMs > 0 && dist(pos, goal) > g.cell;
    const v = wanting && len > 1e-6 ? speedMs : 0;
    const vx = v > 0 ? (dx / len) * v : 0;
    const vz = v > 0 ? (dz / len) * v : 0;

    // Atasco: en cada ventana, si quería moverse y no se acercó al objetivo lo mínimo, escala un escalón. El progreso
    // es la reducción de la distancia al objetivo (decisión, NOTES.md): un paso lateral no cuenta como avance.
    let teleport: V2 | null = null;
    this.winS += dtS;
    const toGoal = dist(pos, goal);
    if (this.winDist === null) this.winDist = toGoal;
    if (this.winS >= E.stuckWindowS) {
      const gained = this.winDist - toGoal;
      if (wanting && gained < E.stuckMinMoveM) {
        this.stage += 1;
        this.recoveries += 1;
        if (this.stage === 1) {
          // Desvío lateral perpendicular a la marcha, al lado transitable.
          const side = pickSide(g, pos, dx, dz);
          this.sidestep = { p: side, untilS: E.stuckWindowS };
        } else if (this.stage === 2) {
          this.needPlan = true;
          this.replanS = 0;
        } else if (canTeleport) {
          teleport = nearestWalkable(g, pos.x, pos.z);
          this.stage = 0;
        } else {
          this.stage = 0;
        }
      } else {
        this.stage = 0;
      }
      this.winS = 0;
      this.winDist = toGoal;
    }
    return { vx, vz, teleport };
  }
}

/** Distancia horizontal entre dos puntos (m). */
function dist(a: V2, b: V2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Punto a `stuckStepM` lateral respecto a (dx, dz), en el lado que sea transitable. */
function pickSide(g: NavGrid, pos: V2, dx: number, dz: number): V2 {
  const len = Math.hypot(dx, dz) || 1;
  const px = -dz / len;
  const pz = dx / len;
  const d = TUNING.enemies.stuckStepM;
  const a = { x: pos.x + px * d, z: pos.z + pz * d };
  const b = { x: pos.x - px * d, z: pos.z - pz * d };
  const ca = cellOf(g, a.x, a.z);
  if (isWalkable(g, ca.i, ca.j)) return a;
  return b;
}
