// Motor de audio del cliente (PLAN.md M12.1 y M12.2). Solo lee estado y eventos de la sim; nunca la modifica ni usa su
// reloj. El AudioContext se crea en el primer gesto del usuario (unlock), no antes: así el navegador lo deja arrancar.
import { createBuses, setBusVolume, type Buses } from './buses';
import { Creaks } from './creaks';
import { NodeLedger } from './ledger';
import { makePinkBuffer, makeWhiteBuffer } from './noise';
import { OceanAmbience } from './ocean';
import { creakIntensity, mulberry32, VoicePool, type BusName } from './mix';
import { WindAmbience } from './wind';

/** Lo que el audio necesita cada frame, leído del estado de la sim y de la cámara (nunca escrito). */
export interface AudioFrame {
  readonly dtS: number;
  readonly stormOn: boolean;
  /** Hay kraken en el mar (para la escena de pruebas y la música de M12.4). */
  readonly krakenOn: boolean;
  readonly apparentWindSpeedMs: number;
  /** Ángulo de escora del barco (rad), de su orientación. */
  readonly rollRad: number;
  /** Velocidad lineal del barco (m/s). */
  readonly shipVel: { readonly x: number; readonly y: number; readonly z: number };
  /** Distancia a la orilla más cercana (m), o null si no hay islas. */
  readonly shoreDistM: number | null;
  readonly nearIsland: { readonly x: number; readonly z: number } | null;
  /** Oyente: posición y dirección de mirada (mundo). */
  readonly listener: { readonly pos: { readonly x: number; readonly y: number; readonly z: number }; readonly fwd: { readonly x: number; readonly y: number; readonly z: number } };
}

export type MeterName = BusName | 'master';

export interface AudioStats {
  readonly state: AudioContextState | 'none';
  readonly liveNodes: number;
  readonly voices: number;
  /** Último frame: tormenta y kraken activos. */
  readonly stormOn: boolean;
  readonly krakenOn: boolean;
  /** Pico lineal (0..1) y RMS lineal de la última ventana de cada bus y del máster. */
  readonly peak: Record<MeterName, number>;
  readonly rms: Record<MeterName, number>;
}

const METERS: readonly MeterName[] = ['master', 'music', 'sfx', 'ambience', 'ui'];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private buses: Buses | null = null;
  private readonly ledger = new NodeLedger();
  private readonly pool = new VoicePool();
  private ocean: OceanAmbience | null = null;
  private wind: WindAmbience | null = null;
  private creaks: Creaks | null = null;
  private prevRoll: number | null = null;
  private prevVel: { x: number; y: number; z: number } | null = null;
  private lastFrame = { stormOn: false, krakenOn: false };
  private heelRateRadS = 0;
  private accelMs2 = 0;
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
    this.buses = createBuses(ctx, ctx.destination, own);
    const white = makeWhiteBuffer(ctx, 2, this.rng);
    const pink = makePinkBuffer(ctx, 4, this.rng);
    this.ocean = new OceanAmbience(ctx, this.buses.inputs.ambience, pink, own);
    this.wind = new WindAmbience(ctx, this.buses.inputs.ambience, white, own);
    this.creaks = new Creaks(ctx, this.buses.inputs.ambience, white, this.pool, this.ledger, this.rng);
  }

  /** Un frame: oyente, mar, viento y crujidos. Antes del primer gesto no hace nada. */
  update(f: AudioFrame): void {
    const ctx = this.ctx;
    if (!ctx || !this.ocean || !this.wind || !this.creaks) return;
    this.setListener(ctx, f.listener);
    this.lastFrame = { stormOn: f.stormOn, krakenOn: f.krakenOn };
    this.ocean.update({ stormOn: f.stormOn, shoreDistM: f.shoreDistM, nearIsland: f.nearIsland });
    this.wind.update(f.apparentWindSpeedMs);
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

  /** Volumen de un bus (0..1). Lo usarán los ajustes (M13). */
  setBusVolume(name: BusName, volume: number): void {
    if (this.ctx && this.buses) setBusVolume(this.buses, name, volume, this.ctx);
  }

  /** Medidas para pruebas y para el hook `__game.audio()`: estado, nodos vivos, voces, picos y RMS por bus. */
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
    return { state: ctx.state, liveNodes: this.ledger.count(), voices: this.pool.count(), stormOn: this.lastFrame.stormOn, krakenOn: this.lastFrame.krakenOn, peak, rms };
  }

  /**
   * Graba `seconds` segundos del máster (salida del limitador) con MediaRecorder. Devuelve el WebM en base64. Lo usa
   * la captura de M12 para dejar un archivo que escucha una persona.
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
    this.ledger.clear();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.buses = null;
    this.ocean = null;
    this.wind = null;
    this.creaks = null;
  }
}
