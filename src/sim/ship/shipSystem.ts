// Sistema del barco (PLAN.md §1.3 paso 4, M3.5): une viento, vela, timón y ancla.
// No usa Rapier: recibe la cinemática del barco y devuelve fuerzas y pares en mundo.
// Simulation los aplica al cuerpo después de la hidrodinámica (que resetea fuerzas).
// Determinista: el viento sale de Weather (stream 'weather') salvo que se fije con setWind (pruebas).

import { TUNING } from '../../shared/tuning';
import { clamp } from '../../shared/math';
import type { EventBus } from '../core/events';
import type { PlayerInputFrame } from '../players/inputFrame';
import { rotateByQuat, type Quat, type Vec3 } from '../physics/buoyancy';
import { Weather, type WindState } from '../world/weather';
import { computeSailForce, type SailOutput } from './sail';
import { computeRudderTorque, createRudderState, stepRudder, type RudderState } from './rudder';
import { baseShipStats, type ShipStats } from '../items/upgrades';
import {
  anchorToggle,
  computeAnchorForce,
  createAnchorState,
  type AnchorEvent,
  type AnchorState,
} from './anchor';

/** Cinemática del barco que necesitan los sistemas (m, m/s). */
export interface ShipKinematics {
  readonly pos: Vec3;
  readonly quat: Quat;
  readonly linvel: Vec3;
}

/** Fuerzas y pares de un tick, en mundo. */
export interface ShipControlForces {
  /** Fuerza de la vela y su punto de aplicación (centro vélico). */
  readonly sail: SailOutput;
  /** Par de guiñada del timón (N·m, eje vertical del barco). */
  readonly torque: Vec3;
  /** Fuerza horizontal del ancla sobre el centro del barco (N). */
  readonly anchor: { readonly x: number; readonly z: number };
}

/** Controles y navegación publicados en el estado de la sim. Ángulos en rad, convenio (x, z) del viento. */
export interface ShipControlsState {
  /** Viento vigente: dirRad hacia donde sopla, speed en m/s (incluye ráfagas). */
  wind: WindState;
  /** Izado de la vela, 0..1 en pasos de TUNING.sail.hoistStep. */
  hoist: number;
  /** Ángulo del timón (rad, ±RUDDER_MAX). */
  rudderAngleRad: number;
  /** Estado del ancla (fase, punto de anclaje, etc.). */
  anchor: AnchorState;
  /** Velocidad horizontal del barco (m/s). */
  speedMs: number;
  /** Rumbo: ángulo de la proa en el plano (x, z), atan2(z, x). 0 = +X, PI/2 = +Z. */
  headingRad: number;
  /** Ángulo del viento aparente respecto a proa (rad, + estribor). 0 con la vela arriada (M3.6). */
  apparentWindAngleRad: number;
  /** Velocidad del viento aparente (m/s) (M3.6). */
  apparentWindSpeedMs: number;
  /** Módulo de la fuerza horizontal de la vela (N), avance y escora (M3.6). */
  sailForceN: number;
}

/** Proa en coordenadas locales del barco (eje z). */
const FORWARD_LOCAL: Vec3 = { x: 0, y: 0, z: 1 };

/** Vector horizontal unitario (x, z) de v, con `fallback` si es casi nulo. Devuelve y = 0. */
function horizontalUnit(v: Vec3, fallback: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.z);
  if (!(len > 1e-9)) return fallback;
  return { x: v.x / len, y: 0, z: v.z / len };
}

/** Sistema del barco: viento, izado de vela, timón y ancla. Un objeto por partida. */
export class ShipSystem {
  private readonly weather: Weather;
  private windOverride: WindState | null = null;
  private stormWindMs: number | null = null;
  private wind: WindState;
  private hoistSteps = 0;
  private readonly maxHoistSteps = Math.round(1 / TUNING.sail.hoistStep);
  private rudder: RudderState = createRudderState();
  private readonly anchor: AnchorState = createAnchorState();
  private readonly bus: EventBus<AnchorEvent>;
  /** Última salida de la vela (diagnóstico para el estado y la vista, M3.6). */
  private lastSail = { awaRad: 0, awsMs: 0, forceN: 0 };

  constructor(seed: number, bus: EventBus<AnchorEvent>, courseToPortRad: number, stormAvoid: { fromS: number; toS: number } | null = null) {
    this.bus = bus;
    this.weather = Weather.create(seed, { courseToPortRad, stormAvoid });
    this.wind = this.weather.wind();
  }

  /** Viento de tormenta (M10.1): mientras dura, la fuerza no baja de `speed` (m/s). null = sin tormenta. */
  setStormWind(speed: number | null): void {
    this.stormWindMs = speed;
  }

  /**
   * Fija el viento (solo pruebas): dirRad hacia donde sopla (rad, sobre (x, z)) y speed en m/s.
   * Anula el viento de Weather para el resto de la partida.
   */
  setWind(dirRad: number, speed: number): void {
    if (!Number.isFinite(dirRad) || !Number.isFinite(speed) || !(speed >= 0)) {
      throw new Error('setWind: valores no válidos');
    }
    this.windOverride = { dirRad, speed };
    this.wind = { ...this.windOverride };
  }

  /** Avanza el viento `dt` segundos. Se llama una vez por tick, antes de los sistemas del barco. */
  advanceWind(dt: number): void {
    this.weather.step(dt);
    if (!this.windOverride) {
      const w = this.weather.wind();
      this.wind = this.stormWindMs !== null && w.speed < this.stormWindMs ? { dirRad: w.dirRad, speed: this.stormWindMs } : w;
    }
  }

  /** Izado actual de la vela (0..1). */
  get hoist(): number {
    return this.hoistSteps * TUNING.sail.hoistStep;
  }

  /**
   * Controles del tick. `frames` son las entradas de los jugadores; de momento cualquiera maneja el barco:
   * la vela y el timón suman sus deltas (acotados a ±1) y el ancla alterna si alguno la pulsa.
   */
  step(dt: number, frames: Iterable<PlayerInputFrame>, ship: ShipKinematics, mods: ShipStats = baseShipStats()): ShipControlForces {
    let sailSum = 0;
    let steerSum = 0;
    let toggle = false;
    for (const f of frames) {
      sailSum += f.sailDelta;
      steerSum += f.steerDelta;
      toggle = toggle || f.anchorToggle;
    }
    this.hoistSteps = clamp(this.hoistSteps + Math.round(clamp(sailSum, -1, 1)), 0, this.maxHoistSteps);
    this.rudder = stepRudder(this.rudder, clamp(steerSum, -1, 1), dt, mods.steerRateFactor);
    if (toggle) anchorToggle(this.anchor);

    const q = ship.quat;
    const v = ship.linvel;
    const fwd = horizontalUnit(rotateByQuat(q, FORWARD_LOCAL), FORWARD_LOCAL);
    // Velocidad a lo largo de la proa: el par de guiñada depende de su cuadrado (ver rudder.ts).
    const longSpeed = v.x * fwd.x + v.z * fwd.z;
    // Timón de bronce (M11.2): un par mayor da un radio de giro menor (radio ∝ 1/par).
    const yawTorque = computeRudderTorque({
      rudderAngle: this.rudder.angleRad,
      longSpeed,
      gainFactor: 1 / mods.turnRadiusFactor,
    });

    const w = this.wind;
    const sail = computeSailForce({
      windVel: { x: w.speed * Math.cos(w.dirRad), y: 0, z: w.speed * Math.sin(w.dirRad) },
      shipVel: v,
      shipPos: ship.pos,
      headingQuat: q,
      hoist: this.hoist,
      areaFactor: mods.sailAreaFactor,
    });
    this.lastSail = {
      awaRad: sail.diag.awaRad,
      awsMs: sail.diag.awsMs,
      forceN: Math.hypot(sail.force.x, sail.force.z),
    };
    const anchor = computeAnchorForce(
      this.anchor,
      { x: ship.pos.x, z: ship.pos.z },
      { x: v.x, z: v.z },
      dt,
      this.bus,
      mods.raiseAnchorS,
    );
    return { sail, torque: rotateByQuat(q, { x: 0, y: yawTorque, z: 0 }), anchor };
  }

  /** Copia de controles y navegación para el estado de la sim. `ship` null si aún no hay barco. */
  snapshot(ship: ShipKinematics | null): ShipControlsState {
    const v = ship?.linvel ?? { x: 0, y: 0, z: 0 };
    const fwd = ship ? horizontalUnit(rotateByQuat(ship.quat, FORWARD_LOCAL), FORWARD_LOCAL) : FORWARD_LOCAL;
    return {
      wind: { ...this.wind },
      hoist: this.hoist,
      rudderAngleRad: this.rudder.angleRad,
      anchor: { ...this.anchor },
      speedMs: Math.hypot(v.x, v.z),
      headingRad: Math.atan2(fwd.z, fwd.x),
      apparentWindAngleRad: this.lastSail.awaRad,
      apparentWindSpeedMs: this.lastSail.awsMs,
      sailForceN: this.lastSail.forceN,
    };
  }
}
