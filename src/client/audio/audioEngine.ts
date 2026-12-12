// Motor de audio del cliente (PLAN.md M12.1 a M12.4). Solo lee estado y eventos de la sim; nunca la modifica ni usa su
// reloj. El AudioContext se crea en el primer gesto del usuario (unlock), no antes: así el navegador lo deja arrancar.
import type { SimEvent } from '../../sim/simulation';
import { createBuses, MASTER_GAIN, setBusVolume, type Buses } from './buses';
import { TUNING } from '../../shared/tuning';
import { Creaks } from './creaks';
import { NodeLedger } from './ledger';
import { makePinkBuffer, makeWhiteBuffer } from './noise';
import { OceanAmbience } from './ocean';
import { Sequencer, type Intensity, type MusicState } from './music';
import { BUS_NAMES, creakIntensity, mulberry32, PITCH_JITTER_STEPS, type BusName } from './mix';
import { SfxPlayer } from './sfx';
import { Synth, type Pos } from './synth';
import { WindAmbience } from './wind';
import { Weather } from './weather';

/** Lo que el audio necesita cada frame, leído del estado de la sim y de la cámara (nunca escrito). */
export interface AudioFrame {
  readonly dtS: number;
  /** Reloj de la sim (s): los destellos y los truenos salen de él. */
  readonly simTimeS: number;
  readonly stormOn: boolean;
  /** Tormenta activa (para los destellos) o null. */
  readonly storm: { readonly startS: number; readonly durationS: number } | null;
  /** Hay kraken en el mar, o su aviso activo. */
  readonly krakenOn: boolean;
  readonly krakenWarn: boolean;
  readonly apparentWindSpeedMs: number;
  /** Ángulo de escora del barco (rad), de su orientación. */
  readonly rollRad: number;
  /** Pose del barco (mundo): posición y cuaternión. */
  readonly shipPos: Pos;
  readonly shipQuat: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
  /** Velocidad lineal del barco (m/s). */
  readonly shipVel: { readonly x: number; readonly y: number; readonly z: number };
  /** Agujeros abiertos del casco (estado): cada uno tiene su chorro en bucle. */
  readonly holes: readonly { readonly slotId: number; readonly size: 'small' | 'medium' | 'large' }[];
  /** Distancia a la orilla más cercana (m), o null si no hay islas. */
  readonly shoreDistM: number | null;
  readonly nearIsland: { readonly x: number; readonly z: number } | null;
  /** Oyente: posición y dirección de mirada (mundo). */
  readonly listener: { readonly pos: Pos; readonly fwd: Pos };
}

export type MeterName = BusName | 'master';

export interface AudioStats {
  readonly state: AudioContextState | 'none';
  readonly liveNodes: number;
  readonly voices: number;
  /** Chorros de agujero sonando (un bucle por agujero abierto). */
  readonly holeLoops: number;
  readonly music: MusicState | null;
  /** Último frame: tormenta y kraken activos. */
  readonly stormOn: boolean;
  readonly krakenOn: boolean;
  /** Pico lineal (0..1) y RMS lineal de la última ventana de cada bus y del máster. */
  readonly peak: Record<MeterName, number>;
  readonly rms: Record<MeterName, number>;
}

const METERS: readonly MeterName[] = ['master', 'music', 'sfx', 'ambience', 'ui'];
/** Distancia (m) a la orilla desde la que la música pasa a la capa de isla. */
const ISLAND_MUSIC_M = 80;

/** Rota un vector por un cuaternión (x, y, z, w): v' = v + 2w(q×v) + 2q×(q×v). */
export function rotateByQuat(v: Pos, q: { x: number; y: number; z: number; w: number }): Pos {
  const cx = q.y * v.z - q.z * v.y;
  const cy = q.z * v.x - q.x * v.z;
  const cz = q.x * v.y - q.y * v.x;
  const dx = q.y * cz - q.z * cy;
  const dy = q.z * cx - q.x * cz;
  const dz = q.x * cy - q.y * cx;
  return {
    x: v.x + 2 * (q.w * cx + dx),
    y: v.y + 2 * (q.w * cy + dy),
    z: v.z + 2 * (q.w * cz + dz),
  };
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private buses: Buses | null = null;
  private readonly ledger = new NodeLedger();
  private ocean: OceanAmbience | null = null;
  private wind: WindAmbience | null = null;
  private creaks: Creaks | null = null;
  private synth: Synth | null = null;
  private sfx: SfxPlayer | null = null;
  private weather: Weather | null = null;
  private sequencer: Sequencer | null = null;
  private ship: { pos: Pos; quat: { x: number; y: number; z: number; w: number } } | null = null;
  private prevRoll: number | null = null;
  private prevVel: { x: number; y: number; z: number } | null = null;
  private heelRateRadS = 0;
  private accelMs2 = 0;
  private lastFrame = { stormOn: false, krakenOn: false };
  private readonly rng: () => number;

  constructor(seed = 1) {
    this.rng = mulberry32(seed);
  }

  /** Primer gesto del usuario: crea el contexto (si no existe) y lo reanuda si el navegador lo dejó suspendido. */
  unlock(): void {
    if (!this.ctx) this.build();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Estado del contexto ('none' antes del primer gesto). */
  get state(): AudioContextState | 'none' {
    return this.ctx?.state ?? 'none';
  }

  private build(): void {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctor();
    this.ctx = ctx;
    const own = this.ledger.own;
    const free = (n: AudioNode): void => this.ledger.free(n);
    this.buses = createBuses(ctx, ctx.destination, own);
    for (const name of BUS_NAMES) {
      const v = this.busVolumes[name];
      if (v !== undefined) setBusVolume(this.buses, name, v, ctx);
    }
    const white = makeWhiteBuffer(ctx, 2, this.rng);
    const pink = makePinkBuffer(ctx, 4, this.rng);
    const amb = this.buses.inputs.ambience;
    this.ocean = new OceanAmbience(ctx, amb, pink, own);
    this.wind = new WindAmbience(ctx, amb, white, own);
    this.synth = new Synth(ctx, own, free, this.buses.inputs.sfx, white, this.rng, PITCH_JITTER_STEPS);
    this.creaks = new Creaks(ctx, amb, white, this.synth, this.ledger, this.rng);
    this.sfx = new SfxPlayer({ synth: this.synth, toWorld: (p) => this.toWorld(p) });
    this.weather = new Weather(ctx, amb, white, own, this.synth);
    this.sequencer = new Sequencer(ctx, this.buses.inputs.music, own, free, white);
    this.sequencer.start();
  }

  /** Pasa un punto del barco (local) a mundo con la última pose conocida. */
  private toWorld(local: Pos): Pos {
    if (!this.ship) return local;
    const r = rotateByQuat(local, this.ship.quat);
    return { x: r.x + this.ship.pos.x, y: r.y + this.ship.pos.y, z: r.z + this.ship.pos.z };
  }

  /** Eventos de la sim de este frame (los que la cola ya drenó): efectos. Antes del primer gesto no suena nada. */
  handleEvents(events: readonly SimEvent[]): void {
    if (!this.sfx) return;
    for (const e of events) this.sfx.handle(e);
  }

  /** Un frame: oyente, mar, viento, crujidos, lluvia, truenos, chorros de agujero y música. */
  update(f: AudioFrame): void {
    const ctx = this.ctx;
    if (!ctx || !this.ocean || !this.wind || !this.creaks || !this.sfx || !this.weather || !this.sequencer) return;
    this.setListener(ctx, f.listener);
    this.ship = { pos: f.shipPos, quat: f.shipQuat };
    this.lastFrame = { stormOn: f.stormOn, krakenOn: f.krakenOn };
    this.ocean.update({ stormOn: f.stormOn, shoreDistM: f.shoreDistM, nearIsland: f.nearIsland });
    this.wind.update(f.apparentWindSpeedMs);
    this.weather.update(f.storm, f.simTimeS);
    this.sfx.reconcileHoles(f.holes);
    this.sequencer.setIntensity(intensityOf(f));
    // Escora y aceleración: diferencias entre frames (solo si el tiempo avanza; en pausa no cambian).
    if (f.dtS > 0) {
      if (this.prevRoll !== null) this.heelRateRadS = (f.rollRad - this.prevRoll) / f.dtS;
      if (this.prevVel) {
        const dv = Math.hypot(f.shipVel.x - this.prevVel.x, f.shipVel.y - this.prevVel.y, f.shipVel.z - this.prevVel.z);
        this.accelMs2 = dv / f.dtS;
      }
      this.creaks.update(creakIntensity(this.heelRateRadS, this.accelMs2), f.dtS);
    }
    this.prevRoll = f.rollRad;
    this.prevVel = { x: f.shipVel.x, y: f.shipVel.y, z: f.shipVel.z };
  }

  private setListener(ctx: AudioContext, l: AudioFrame['listener']): void {
    const li = ctx.listener;
    li.positionX.value = l.pos.x;
    li.positionY.value = l.pos.y;
    li.positionZ.value = l.pos.z;
    li.forwardX.value = l.fwd.x;
    li.forwardY.value = l.fwd.y;
    li.forwardZ.value = l.fwd.z;
    li.upX.value = 0;
    li.upY.value = 1;
    li.upZ.value = 0;
  }

  /** Pausa: atenúa el máster (no lo silencia) con una rampa corta; al reanudar vuelve a MASTER_GAIN. */
  setPaused(paused: boolean): void {
    if (this.ctx && this.buses) {
      this.buses.master.gain.setTargetAtTime(paused ? TUNING.ui.pausedBusGain : MASTER_GAIN, this.ctx.currentTime, 0.1);
    }
  }

  /** Volumen de un bus (0..1). Lo usarán los ajustes (M13). */
  setBusVolume(name: BusName, volume: number): void {
    this.busVolumes[name] = volume;
    if (this.ctx && this.buses) setBusVolume(this.buses, name, volume, this.ctx);
  }

  /** Volúmenes pedidos antes de crear los buses: se aplican al construirlos (los ajustes pueden llegar antes del gesto). */
  private readonly busVolumes: Partial<Record<BusName, number>> = {};

  /** Medidas para pruebas y para el hook `__game.audio()`: estado, nodos vivos, voces, música, picos y RMS por bus. */
  stats(): AudioStats | null {
    const ctx = this.ctx;
    if (!ctx || !this.buses) return null;
    const peak = {} as Record<MeterName, number>;
    const rms = {} as Record<MeterName, number>;
    for (const name of METERS) {
      const an = this.buses.analysers[name];
      const buf = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(buf);
      let p = 0;
      let sum = 0;
      for (const v of buf) {
        const a = Math.abs(v);
        if (a > p) p = a;
        sum += v * v;
      }
      peak[name] = p;
      rms[name] = Math.sqrt(sum / buf.length);
    }
    return {
      state: ctx.state,
      liveNodes: this.ledger.count(),
      voices: this.synth?.pool.count() ?? 0,
      holeLoops: this.sfx?.holeLoops() ?? 0,
      music: this.sequencer?.state() ?? null,
      stormOn: this.lastFrame.stormOn,
      krakenOn: this.lastFrame.krakenOn,
      peak,
      rms,
    };
  }

  /**
   * Graba `seconds` segundos del máster (salida del limitador) con MediaRecorder. Devuelve el WebM en base64. Lo usa
   * la captura de M12 para dejar archivos que escucha una persona.
   */
  async record(seconds: number): Promise<string> {
    const ctx = this.ctx;
    if (!ctx || !this.buses) throw new Error('audio: el contexto no está creado (falta el primer gesto)');
    const dest = this.ledger.own(ctx.createMediaStreamDestination());
    this.buses.limiter.connect(dest);
    const rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm' });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    const done = new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(chunks, { type: 'audio/webm' }));
    });
    rec.start(1000);
    await new Promise((r) => setTimeout(r, seconds * 1000));
    rec.stop();
    const blob = await done;
    this.buses.limiter.disconnect(dest);
    this.ledger.free(dest);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  }

  /** Cierra el contexto y libera todos los nodos. */
  dispose(): void {
    this.ocean?.stop();
    this.wind?.stop();
    this.sequencer?.stop();
    this.sfx?.stopAll();
    this.ledger.clear();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.buses = null;
    this.ocean = null;
    this.wind = null;
    this.creaks = null;
    this.synth = null;
    this.sfx = null;
    this.weather = null;
    this.sequencer = null;
    this.ship = null;
  }
}

/** Intensidad de la música (PLAN.md M12.4): 3 kraken (o su aviso), 2 tormenta, 1 cerca de una isla, 0 calma. */
export function intensityOf(f: Pick<AudioFrame, 'krakenOn' | 'krakenWarn' | 'stormOn' | 'shoreDistM' | 'nearIsland'>): Intensity {
  if (f.krakenOn || f.krakenWarn) return 3;
  if (f.stormOn) return 2;
  if (f.nearIsland && f.shoreDistM !== null && f.shoreDistM < ISLAND_MUSIC_M) return 1;
  return 0;
}
