// Efectos de los eventos de dominio (PLAN.md M12.3). Un generador por tipo de evento de `events.ts` (más el ancla y
// la sacudida, que emite el ancla). Los agujeros tienen un chorro en bucle que nace con el agujero y se para al
// parchearlo (se concilia con el estado del casco, así un agujero abierto sin evento también suena). Lo que ocurre en
// un sitio sale con panner HRTF. Solo lee eventos y estado: no toca la sim.
import type { SimEvent } from '../../sim/simulation';
import { SHIP_SHAPE } from '../../sim/ship/shipShape';
import { playInstrument } from './instruments';
import type { Pos, Synth, Loop } from './synth';

/** Tipos de evento de dominio que tienen sonido. Lo recorre el test `sfxCoverage`. */
export const SFX_EVENT_TYPES = [
  'ShipContact',
  'ShipCollided',
  'HoleOpened',
  'HolePatched',
  'StructureChanged',
  'Victory',
  'Defeat',
  'MeleeHit',
  'EnemyHit',
  'EnemyKilled',
  'PlayerHit',
  'PlayerKo',
  'PlayerRespawn',
  'KrakenWarning',
  'TentacleWarn',
  'TentacleStrike',
  'KrakenRetreat',
  'SharkRam',
  'SharkFlee',
  'NoiseEmitted',
  'CosmeticChanged',
  'UpgradeInstalled',
  'AnchorDropped',
  'ShipJolt',
] as const;

export type SfxEventType = (typeof SFX_EVENT_TYPES)[number];

/** Lo que un generador necesita: el sintetizador, la posición del barco y los agujeros del casco. */
export interface SfxHost {
  readonly synth: Synth;
  /** Pasa un punto del barco (coordenadas locales) a mundo. */
  readonly toWorld: (local: Pos) => Pos;
}

type Ev<K extends SfxEventType> = Extract<SimEvent, { type: K }>;
type Handler<K extends SfxEventType> = (ev: Ev<K>, h: SfxHost) => void;
type HandlerMap = { [K in SfxEventType]: Handler<K> };

const noise = (type: BiquadFilterType, hz: number, q: number, gain: number) => ({ type, hz, q, gain });

/** Generador por evento. Un tipo sin entrada aquí no suena: el test `sfxCoverage` lo detecta. */
export const SFX_HANDLERS: HandlerMap = {
  ShipContact: (_ev, h) => {
    h.synth.playShot({ wave: 'sine', freq: 70, freqEnd: 40, durS: 0.25, gain: 0.15 });
  },
  ShipCollided: (ev, h) => {
    const at = { ...ev.point };
    h.synth.playShot({ wave: 'sine', freq: 60, freqEnd: 30, durS: 0.5, gain: 0.45, at });
    h.synth.playShot({ noise: noise('highpass', 2500, 0.7, 1), durS: 0.2, gain: 0.3, at });
  },
  HoleOpened: (ev, h) => {
    const slot = SHIP_SHAPE.holeSlots.find((s) => s.id === ev.slotId);
    const at = slot ? h.toWorld(slot.position) : null;
    h.synth.playShot({ noise: noise('bandpass', 2500, 1.5, 1), durS: 0.12, gain: 0.4, at });
  },
  HolePatched: (ev, h) => {
    if (!ev.closed) return;
    const slot = SHIP_SHAPE.holeSlots.find((s) => s.id === ev.holeId);
    const at = slot ? h.toWorld(slot.position) : null;
    h.synth.playShot({ wave: 'sine', freq: 180, freqEnd: 120, durS: 0.06, gain: 0.3, at });
    h.synth.playShot({ noise: noise('bandpass', 900, 1, 1), durS: 0.05, gain: 0.25, at });
  },
  StructureChanged: (ev, h) => {
    const g = Math.min(0.12, Math.max(0.04, Math.abs(ev.delta) / 40));
    h.synth.playShot({ noise: noise('bandpass', 400, 3, 1), durS: 0.15, gain: g });
  },
  Victory: (_ev, h) => {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      h.synth.playShot({ wave: 'triangle', freq: f, durS: 0.4, gain: 0.3, delayS: i * 0.25, jitter: false });
    });
  },
  Defeat: (_ev, h) => {
    h.synth.playShot({ wave: 'sine', freq: 220, freqEnd: 50, durS: 1.5, gain: 0.4, jitter: false });
  },
  MeleeHit: (ev, h) => {
    const at = { ...ev.point };
    if (ev.weaponId === 'pan') {
      h.synth.playShot({ wave: 'sine', freq: 820, durS: 0.7, gain: 0.35, partials: [2.7, 4.1, 5.6], at });
    } else if (ev.weaponId === 'oar') {
      h.synth.playShot({ noise: noise('bandpass', 600, 2, 1), durS: 0.12, gain: 0.4, at });
    } else if (ev.weaponId === 'guitar') {
      for (const f of [196, 247, 294]) h.synth.playShot({ wave: 'sine', freq: f, durS: 0.6, gain: 0.2, at, jitter: false });
    } else {
      h.synth.playShot({ noise: noise('lowpass', 900, 0.7, 1), durS: 0.1, gain: 0.3, at });
    }
    if (ev.dead) h.synth.playShot({ wave: 'sine', freq: 110, freqEnd: 55, durS: 0.4, gain: 0.25, at });
  },
  EnemyHit: (ev, h) => {
    const at = { ...ev.point };
    switch (ev.enemyKind) {
      case 'skeleton':
        h.synth.playShot({ noise: noise('bandpass', 3500, 4, 1), durS: 0.15, gain: 0.35, at });
        break;
      case 'serpent':
        h.synth.playShot({ noise: noise('highpass', 6000, 0.7, 1), durS: 0.4, gain: 0.25, at });
        break;
      case 'shark':
        h.synth.playShot({ noise: noise('bandpass', 1500, 0.8, 1), durS: 0.3, gain: 0.35, at });
        break;
      case 'kraken':
        h.synth.playShot({ wave: 'sine', freq: 45, durS: 0.8, gain: 0.5, at, jitter: false });
        break;
    }
  },
  EnemyKilled: (ev, h) => {
    if (ev.enemyKind === 'kraken') {
      h.synth.playShot({ wave: 'sine', freq: 40, freqEnd: 25, durS: 2, gain: 0.6, jitter: false });
    } else {
      h.synth.playShot({ noise: noise('lowpass', 500, 0.7, 1), durS: 0.3, gain: 0.2 });
    }
  },
  PlayerHit: (_ev, h) => {
    h.synth.playShot({ wave: 'sawtooth', freq: 180, freqEnd: 120, durS: 0.15, gain: 0.25 });
  },
  PlayerKo: (_ev, h) => {
    h.synth.playShot({ wave: 'sine', freq: 200, freqEnd: 40, durS: 0.9, gain: 0.35, jitter: false });
    h.synth.playShot({ noise: noise('lowpass', 400, 0.7, 1), durS: 0.6, gain: 0.2 });
  },
  PlayerRespawn: (_ev, h) => {
    h.synth.playShot({ wave: 'sine', freq: 300, freqEnd: 600, durS: 0.4, gain: 0.15, jitter: false });
  },
  KrakenWarning: (_ev, h) => {
    h.synth.playShot({ wave: 'sine', freq: 40, durS: 2.5, gain: 0.5, jitter: false });
    h.synth.playShot({ noise: noise('lowpass', 300, 0.7, 1), durS: 2.5, gain: 0.2 });
  },
  TentacleWarn: (ev, h) => {
    const at = h.toWorld({ x: ev.side * 3, y: 0, z: ev.z });
    h.synth.playShot({ noise: noise('bandpass', 900, 6, 1), durS: 0.3, gain: 0.2, at });
  },
  TentacleStrike: (ev, h) => {
    const at = h.toWorld({ x: ev.side * 3, y: 0, z: ev.z });
    h.synth.playShot({ noise: noise('lowpass', 900, 0.7, 1), durS: 0.5, gain: 0.5, at });
    h.synth.playShot({ wave: 'sine', freq: 60, durS: 0.4, gain: 0.3, at });
  },
  KrakenRetreat: (_ev, h) => {
    h.synth.playShot({ wave: 'sine', freq: 60, freqEnd: 30, durS: 1.2, gain: 0.4, jitter: false });
  },
  SharkRam: (_ev, h) => {
    const at = h.toWorld({ x: 0, y: 0, z: 0 });
    h.synth.playShot({ wave: 'sine', freq: 90, freqEnd: 40, durS: 0.3, gain: 0.3, at });
    h.synth.playShot({ noise: noise('bandpass', 1600, 0.8, 1), durS: 0.4, gain: 0.3, at });
  },
  SharkFlee: (_ev, h) => {
    h.synth.playShot({ noise: noise('bandpass', 1800, 1, 1), durS: 0.3, gain: 0.2 });
  },
  NoiseEmitted: (ev, h) => {
    // La nota de un instrumento: la melodía avanza por evento (ver instruments.ts).
    playInstrument(h.synth, ev, noteCounter++);
  },
  CosmeticChanged: (_ev, h) => {
    h.synth.playShot({ wave: 'sine', freq: 1400, durS: 0.04, gain: 0.1, jitter: false });
  },
  UpgradeInstalled: (_ev, h) => {
    h.synth.playShot({ noise: noise('bandpass', 900, 1, 1), durS: 0.05, gain: 0.3 });
    h.synth.playShot({ wave: 'sine', freq: 880, durS: 0.5, gain: 0.25, delayS: 0.06, jitter: false });
  },
  AnchorDropped: (ev, h) => {
    const at = { x: ev.x, y: 3, z: ev.z };
    h.synth.playShot({ noise: noise('bandpass', 2500, 2, 1), durS: 0.8, gain: 0.3, at });
    h.synth.playShot({ wave: 'sine', freq: 60, durS: 0.3, gain: 0.3, at });
  },
  ShipJolt: (ev, h) => {
    const g = Math.min(0.3, 0.02 * Math.abs(ev.accel));
    h.synth.playShot({ wave: 'sine', freq: 80, freqEnd: 40, durS: 0.2, gain: g });
  },
};

let noteCounter = 0;

/** Reproductor de efectos: despacha eventos y concilia los chorros de los agujeros con el estado del casco. */
export class SfxPlayer {
  private readonly holes = new Map<number, Loop>();

  constructor(private readonly host: SfxHost) {}

  /** Un evento de la sim. Sin generador, no suena (el test lo detecta). */
  handle(ev: SimEvent): void {
    const handler = (SFX_HANDLERS as Record<string, ((e: SimEvent, h: SfxHost) => void) | undefined>)[ev.type];
    handler?.(ev, this.host);
  }

  /**
   * Chorros de los agujeros: uno por agujero abierto, con volumen según tamaño. Un agujero que desaparece del estado
   * (parchado) se para con su rampa. Lo llama el motor cada frame con el estado del casco.
   */
  reconcileHoles(holes: readonly { slotId: number; size: 'small' | 'medium' | 'large' }[]): void {
    const open = new Set<number>();
    for (const h of holes) {
      open.add(h.slotId);
      if (this.holes.has(h.slotId)) continue;
      const slot = SHIP_SHAPE.holeSlots.find((s) => s.id === h.slotId);
      const at = slot ? this.host.toWorld(slot.position) : null;
      const gain = h.size === 'large' ? 0.25 : h.size === 'medium' ? 0.16 : 0.08;
      this.holes.set(h.slotId, this.host.synth.startNoiseLoop(1400, 0.7, gain, at));
    }
    for (const [id, loop] of this.holes) {
      if (open.has(id)) continue;
      loop.stop();
      this.holes.delete(id);
    }
  }

  /** Chorros de agujero sonando ahora (para pruebas). */
  holeLoops(): number {
    return this.holes.size;
  }

  /** Para todos los chorros (al cerrar el motor). */
  stopAll(): void {
    for (const loop of this.holes.values()) loop.stop();
    this.holes.clear();
  }
}
