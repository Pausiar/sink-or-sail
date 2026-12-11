// Viento de la partida (PLAN §2.2, M3.1). Módulo puro y determinista: solo usa RngStreams('weather').
// Incluye la dirección base por semilla (restringida frente al rumbo al puerto), el paseo suave de la
// dirección, la fuerza con ráfagas y el calendario de tormentas. Las tormentas aún no alteran el viento
// ni el oleaje (sus efectos llegan en M10.1).
//
// Convención: dirRad es la dirección HACIA DONDE sopla el viento, en radianes sobre (x, z), es decir
// (cos, sin). Es la misma convención que windDir de src/shared/waves.ts. La dirección de la que viene
// el viento es dirRad + PI.

import { RngStreams, type Rng } from '../core/rng';
import { clamp, wrapAngle } from '../../shared/math';
import { TUNING } from '../../shared/tuning';

const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;
const STREAM_NAME = 'weather';
const W = TUNING.weather.wind;
const S = TUNING.weather.storms;
const MAX_TURN_RATE_RAD_S = W.maxTurnRateDegPerS * DEG;

/** Opciones de creación. courseToPortRad es el rumbo directo al puerto (mismo convenio que dirRad). */
export interface WeatherOptions {
  courseToPortRad: number;
  /** Intervalo sin tormentas (M10.1: ±60 s del kraken). Sin él, el calendario es el de M3.1. */
  stormAvoid?: { readonly fromS: number; readonly toS: number } | null;
}

/** Viento instantáneo: dirRad hacia donde sopla (radianes sobre (x, z)); speed en m/s con ráfagas. */
export interface WindState {
  dirRad: number;
  speed: number;
}

/** Tormenta del calendario. waveScale multiplica las olas; aún no se aplica. */
export interface Storm {
  startS: number;
  durationS: number;
  windSpeed: number;
  waveScale: number;
}

export class Weather {
  private readonly rng: Rng;
  private readonly baseDirRad: number;
  private readonly baseSpeed: number;
  private readonly storms: readonly Storm[];
  private elapsedS = 0;
  // Paseo de la dirección: desplazamiento respecto a la base, interpolado linealmente entre dos objetivos.
  private offsetFromRad = 0;
  private offsetToRad = 0;
  private rampStartS = 0;
  private rampDurS = 1;
  private nextWalkS = W.walkIntervalS;
  // Ráfagas: sinusoide de periodo aleatorio que se redibuja en cada ciclo.
  private gustStartS = 0;
  private gustPeriodS: number;

  private constructor(seed: number, courseToPortRad: number, stormAvoid: WeatherOptions['stormAvoid']) {
    this.rng = new RngStreams(seed).stream(STREAM_NAME);
    this.baseDirRad = drawBaseDirection(this.rng, courseToPortRad);
    this.baseSpeed = this.rng.range(W.baseSpeedMinMs, W.baseSpeedMaxMs);
    this.storms = buildStormCalendar(this.rng, stormAvoid ?? null);
    this.gustPeriodS = this.rng.range(W.gustPeriodMinS, W.gustPeriodMaxS);
  }

  /** Crea el viento de una partida a partir de su semilla. */
  static create(seed: number, opts: WeatherOptions): Weather {
    if (!Number.isFinite(opts.courseToPortRad)) throw new Error('Weather.create: courseToPortRad no válido');
    return new Weather(seed, opts.courseToPortRad, opts.stormAvoid ?? null);
  }

  /** Calendario de tormentas generado al crear, ordenado por inicio. */
  get calendar(): readonly Storm[] {
    return this.storms;
  }

  /** Tiempo simulado en segundos. */
  get timeS(): number {
    return this.elapsedS;
  }

  /** Avanza el viento dt segundos (dt >= 0). */
  step(dt: number): void {
    if (!Number.isFinite(dt) || dt < 0) throw new Error('Weather.step: dt no válido');
    this.elapsedS += dt;
    while (this.elapsedS >= this.nextWalkS) this.startWalkLeg();
    this.advanceGust();
  }

  /** Viento en el instante actual. */
  wind(): WindState {
    const gust = W.gustFraction * Math.sin((TAU * (this.elapsedS - this.gustStartS)) / this.gustPeriodS);
    return {
      dirRad: wrapAngle(this.baseDirRad + this.currentOffsetRad()),
      speed: this.baseSpeed * (1 + gust),
    };
  }

  /** Tormenta activa en timeS, o null si no hay ninguna. */
  stormAt(timeS: number): Storm | null {
    return this.storms.find((s) => timeS >= s.startS && timeS < s.startS + s.durationS) ?? null;
  }

  private currentOffsetRad(): number {
    const p = clamp((this.elapsedS - this.rampStartS) / this.rampDurS, 0, 1);
    return this.offsetFromRad + (this.offsetToRad - this.offsetFromRad) * p;
  }

  private startWalkLeg(): void {
    this.offsetFromRad = this.offsetToRad;
    this.offsetToRad = this.rng.range(-W.walkAmplitudeDeg, W.walkAmplitudeDeg) * DEG;
    const deltaRad = Math.abs(this.offsetToRad - this.offsetFromRad);
    // Duración del cambio: al menos walkRampS, y más si hace falta para no superar la tasa máxima.
    this.rampDurS = Math.max(W.walkRampS, deltaRad / MAX_TURN_RATE_RAD_S);
    this.rampStartS = this.nextWalkS;
    this.nextWalkS += W.walkIntervalS;
  }

  private advanceGust(): void {
    while (this.elapsedS - this.gustStartS >= this.gustPeriodS) {
      this.gustStartS += this.gustPeriodS;
      this.gustPeriodS = this.rng.range(W.gustPeriodMinS, W.gustPeriodMaxS);
    }
  }
}

/** Dirección base U(0, 2PI), apartada del rumbo al puerto si el viento vendría de frente. */
function drawBaseDirection(rng: Rng, courseToPortRad: number): number {
  let base = wrapAngle(rng.range(0, TAU));
  // Dirección de la que viene el viento = base + PI. Si está a menos de portNoGoDeg del rumbo al puerto, se gira.
  const d = wrapAngle(base + Math.PI - courseToPortRad);
  if (Math.abs(d) < W.portNoGoDeg * DEG) {
    base = wrapAngle(base + (d >= 0 ? 1 : -1) * W.portNoGoTurnDeg * DEG);
  }
  return base;
}

function drawStorm(rng: Rng): Storm {
  return {
    startS: rng.range(S.startMinS, S.startMaxS),
    durationS: rng.range(S.durationMinS, S.durationMaxS),
    windSpeed: rng.range(S.windSpeedMinMs, S.windSpeedMaxMs),
    waveScale: S.waveScale,
  };
}

function overlaps(a: Storm, b: Storm): boolean {
  return a.startS < b.startS + b.durationS && b.startS < a.startS + a.durationS;
}

/** Una tormenta garantizada y, con probabilidad secondStormChance, una segunda que no se solape. */
function buildStormCalendar(rng: Rng, avoid: WeatherOptions['stormAvoid']): Storm[] {
  const storms: Storm[] = [drawStorm(rng)];
  if (rng.chance(S.secondStormChance)) {
    for (let i = 0; i < S.placementAttempts; i++) {
      const candidate = drawStorm(rng);
      if (!storms.some((s) => overlaps(s, candidate))) {
        storms.push(candidate);
        break;
      }
    }
  }
  return avoid ? moveOutOf(storms, avoid) : storms.sort((a, b) => a.startS - b.startS);
}

/**
 * Desplaza las tormentas que tocan el intervalo prohibido a justo después de él (sin cambiar su duración ni el
 * orden de las draws del stream). Si al desplazarse se solapan entre ellas, la segunda empieza al acabar la primera.
 */
function moveOutOf(storms: readonly Storm[], avoid: { readonly fromS: number; readonly toS: number }): Storm[] {
  const sorted = [...storms].sort((a, b) => a.startS - b.startS);
  const out: Storm[] = [];
  for (const s of sorted) {
    let startS = s.startS;
    if (startS < avoid.toS && startS + s.durationS > avoid.fromS) startS = avoid.toS + 1;
    const prev = out[out.length - 1];
    if (prev && startS < prev.startS + prev.durationS) startS = prev.startS + prev.durationS;
    out.push({ ...s, startS });
  }
  return out;
}
