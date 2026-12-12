// Lógica pura del audio del cliente (PLAN.md M12): mapeos de viento y olas, pool de voces y generador determinista.
// Sin WebAudio ni DOM: se prueba en unit tests. El audio solo lee estado y eventos; nunca toca la sim.

export type BusName = 'music' | 'sfx' | 'ambience' | 'ui';
export const BUS_NAMES: readonly BusName[] = ['music', 'sfx', 'ambience', 'ui'];

/** Voces de efectos a la vez (PLAN.md M12.1). Al llegar al tope se roba la más silenciosa. */
export const MAX_VOICES = 32;

/** Techo del máster en dBFS (PLAN.md M12.1). */
export const MASTER_CEILING_DB = -1;

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/** Ganancia del ruido de viento según el viento aparente (m/s): 0 en calma, 1 a 20 m/s. */
export function windGainFromSpeed(awsMs: number): number {
  return clamp(awsMs / 20, 0, 1) * 0.6;
}

/** Frecuencia de corte (Hz) del filtro de viento: sube con la velocidad (de 300 Hz en calma a 2 kHz a 20 m/s). */
export function windCutoffHz(awsMs: number): number {
  return 300 + clamp(awsMs / 20, 0, 1) * 1700;
}

/** Silbido en jarcia: nada hasta 12 m/s, lleno a 20 m/s (PLAN.md M12.2). */
export function whistleGain(awsMs: number): number {
  return clamp((awsMs - 12) / 8, 0, 1) * 0.12;
}

/** Tono del silbido (Hz): sube unos 25 Hz por m/s por encima de 12 m/s. */
export function whistleFreqHz(awsMs: number): number {
  return 520 + clamp(awsMs - 12, 0, 12) * 25;
}

/** Ganancia de las rompientes según la distancia a la orilla más cercana (m). Cerca, fuerte; a 300 m, nada. */
export function breakerGain(shoreDistM: number | null): number {
  if (shoreDistM === null) return 0;
  return clamp(1 - shoreDistM / 300, 0, 1) * 0.35;
}

/**
 * Intensidad de crujido 0..1 a partir de la velocidad de escora (rad/s) y la aceleración del barco (m/s²).
 * Escora rápida o tirones fuertes hacen crujir la madera más a menudo.
 */
export function creakIntensity(heelRateRadS: number, accelMs2: number): number {
  return clamp(Math.abs(heelRateRadS) / 0.25 + Math.abs(accelMs2) / 3, 0, 1);
}

/** Crujidos por segundo: 0,05 en reposo, hasta 0,65 con intensidad máxima. */
export function creakRatePerS(intensity: number): number {
  return 0.05 + 0.6 * clamp(intensity, 0, 1);
}

/** Generador determinista (mulberry32): mismo semilla, misma secuencia. Para crujidos y ruido del cliente. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pool de voces con tope. `acquire` da un id nuevo; si el pool está lleno roba la voz más silenciosa, pero solo si la
 * nueva es más fuerte que ella. Devuelve el id robado para que el motor la pare.
 */
export class VoicePool {
  private readonly levels = new Map<number, number>();
  private nextId = 1;

  constructor(private readonly max: number = MAX_VOICES) {}

  /** Voces activas ahora. */
  count(): number {
    return this.levels.size;
  }

  /**
   * Pide una voz de nivel `level`. Resultado: `{ id, stolen }` con `stolen` = id de la voz que se robó (o null), o
   * `null` si el pool está lleno y todas las voces activas suenan más que esta.
   */
  acquire(level: number): { id: number; stolen: number | null } | null {
    if (this.levels.size < this.max) {
      const id = this.nextId++;
      this.levels.set(id, level);
      return { id, stolen: null };
    }
    let quietId = -1;
    let quietLevel = Infinity;
    for (const [id, lv] of this.levels) {
      if (lv < quietLevel) {
        quietLevel = lv;
        quietId = id;
      }
    }
    if (level <= quietLevel) return null;
    this.levels.delete(quietId);
    const id = this.nextId++;
    this.levels.set(id, level);
    return { id, stolen: quietId };
  }

  /** Libera una voz que terminó (o que el motor paró tras un robo). */
  release(id: number): void {
    this.levels.delete(id);
  }
}

/**
 * Bolsa barajada (PLAN.md M12.3): valores de `items` en orden aleatorio, sin repetir hasta agotarla. Con un generador
 * con semilla es determinista. Sirve para la variación de tono ±8 %.
 */
export class ShuffleBag<T> {
  private bag: T[] = [];

  constructor(
    private readonly items: readonly T[],
    private readonly rng: () => number,
  ) {}

  next(): T {
    if (this.bag.length === 0) {
      this.bag = [...this.items];
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j]!, this.bag[i]!];
      }
    }
    return this.bag.pop()!;
  }
}

/** Variación de tono: factor de 0,92 a 1,08 (±8 %), con bolsa barajada de 9 valores. */
export const PITCH_JITTER_STEPS = [-0.08, -0.06, -0.04, -0.02, 0, 0.02, 0.04, 0.06, 0.08] as const;

/** Envolvente mínima (s) para evitar clics: ningún ataque ni release más corto. */
export const MIN_ENVELOPE_S = 0.005;
