// Generador pseudoaleatorio determinista (sfc32) y hash FNV-1a de 32 bits.
// Solo generador propio: la misma semilla y el mismo stream dan siempre la misma secuencia.

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const TWO_POW_32 = 4294967296;
const WARMUP_STEPS = 12;
const SEED_MIX_B = 0x9e3779b9;
const SEED_MIX_C = 0x85ebca6b;
const STREAM_MIX = 0x85ebca6b;

/** Hash FNV-1a de 32 bits de una cadena (sin signo). */
export function hash32(str: string): number {
  let h = FNV_OFFSET;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

/** Generador sfc32 de 32 bits. Devuelve floats en [0,1). */
export function sfc32(a: number, b: number, c: number, d: number): () => number {
  let sa = a >>> 0;
  let sb = b >>> 0;
  let sc = c >>> 0;
  let sd = d >>> 0;
  return () => {
    const t = (((sa + sb) | 0) + sd) | 0;
    sd = (sd + 1) | 0;
    sa = sb ^ (sb >>> 9);
    sb = (sc + (sc << 3)) | 0;
    sc = (sc << 21) | (sc >>> 11);
    sc = (sc + t) | 0;
    return (t >>> 0) / TWO_POW_32;
  };
}

/** Entrada de una tirada ponderada. */
export interface WeightedEntry<T> {
  w: number;
  v: T;
}

/** Generador aleatorio con utilidades de rango, elección y probabilidad. */
export class Rng {
  private readonly gen: () => number;

  constructor(seed: number) {
    this.gen = sfc32(seed, seed ^ SEED_MIX_B, seed ^ SEED_MIX_C, 1);
    for (let i = 0; i < WARMUP_STEPS; i++) this.gen();
  }

  /** Número en [0,1). */
  next(): number {
    return this.gen();
  }

  /** Número en [a,b). */
  range(a: number, b: number): number {
    return a + this.next() * (b - a);
  }

  /** Entero en [a,b], ambos incluidos. */
  int(a: number, b: number): number {
    return a + Math.floor(this.next() * (b - a + 1));
  }

  /** Elemento al azar de una lista no vacía. */
  pick<T>(arr: readonly T[]): T {
    if (arr.length === 0) throw new Error('Rng.pick: lista vacía');
    return arr[this.int(0, arr.length - 1)] as T;
  }

  /** Elige un valor según los pesos de las entradas (pesos >= 0, suma > 0). */
  weighted<T>(entries: readonly WeightedEntry<T>[]): T {
    if (entries.length === 0) throw new Error('Rng.weighted: lista vacía');
    let total = 0;
    for (const e of entries) total += e.w;
    let r = this.next() * total;
    for (const e of entries) {
      r -= e.w;
      if (r < 0) return e.v;
    }
    return (entries[entries.length - 1] as WeightedEntry<T>).v;
  }

  /** true con probabilidad p. */
  chance(p: number): boolean {
    return this.next() < p;
  }
}

/** Streams con nombre: cada nombre tiene su propio Rng, derivado de la semilla global. */
export class RngStreams {
  private readonly cache = new Map<string, Rng>();

  constructor(private readonly seed: number) {}

  /** Devuelve el Rng del stream `name` (siempre el mismo objeto para el mismo nombre). */
  stream(name: string): Rng {
    let rng = this.cache.get(name);
    if (!rng) {
      const derived = (this.seed ^ Math.imul(hash32(name), STREAM_MIX)) >>> 0;
      rng = new Rng(derived);
      this.cache.set(name, rng);
    }
    return rng;
  }
}
