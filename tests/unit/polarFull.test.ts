import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import { polarSpeedTarget } from '../../src/sim/ship/sail';
import { DT } from '../../src/sim/core/clock';
import { TUNING } from '../../src/shared/tuning';
import { clamp, wrapAngle } from '../../src/shared/math';

// Polar con la sim completa (M3.5): viento, vela, timón, ancla y casco de Rapier, en agua plana.
// Los criterios son los de PLAN.md §M3.2/§M3.3. Si fallan, NO se relajan: se reportan los valores medidos.

const DEG = Math.PI / 180;
const SEED = 1;
const WIND_MS = TUNING.sail.polarReferenceWindMs;
const RUN_S = 90;
const RUN_TICKS = Math.round(RUN_S / DT);
/** Pulsos de izado para llegar al 100 % (un paso por tick). */
const HOIST_PULSES = Math.round(1 / TUNING.sail.hoistStep);
const WHEEL_STEP_RAD = TUNING.rudder.wheelRateDegPerS * DEG * DT;
const RUDDER_MAX_RAD = TUNING.rudder.maxAngleDeg * DEG;
/** Controlador de rumbo de PRUEBA (no es de juego): P sobre el error de rumbo y D sobre la tasa de giro. */
const HEADING_KP = 2;
const HEADING_KD = 3;
/** Criterio de la zona muerta (viento 0,6 m/s a 20°): velocidad máxima tolerada (m/s). Criterio de prueba. */
const DEAD_ZONE_MAX_SPEED_MS = 0.3;

interface PolarRun {
  readonly finite: boolean;
  readonly finalSpeedMs: number;
  readonly meanLast10sMs: number;
  readonly maxSpeedMs: number;
  readonly headingErrDeg: number;
  readonly distanceM: number;
}

/**
 * Lleva la proa a `targetRad` (plano x, z) con un P-D de prueba sobre el ángulo de la rueda.
 * Lee el ángulo real del timón de la sim para no duplicar su estado.
 */
function headingCommand(
  targetRad: number,
  headingRad: number,
  prevHeadingRad: number | null,
  rudderRad: number,
): number {
  const rate = prevHeadingRad === null ? 0 : wrapAngle(headingRad - prevHeadingRad) / DT;
  const err = wrapAngle(targetRad - headingRad);
  const cmdRad = clamp(-HEADING_KP * err + HEADING_KD * rate, -RUDDER_MAX_RAD, RUDDER_MAX_RAD);
  return clamp((cmdRad - rudderRad) / WHEEL_STEP_RAD, -1, 1);
}

/** Viento fijo de `windMs` que sopla hacia +X (dirRad = 0); la proa va a `twaDeg` del viento. */
async function runPolar(twaDeg: number, windMs: number): Promise<PolarRun> {
  const sim = await Simulation.create(SEED);
  // Sin puesto, las órdenes directas solo llegan al barco en modo de depuración (PLAN.md M4.4).
  sim.setDebugDirectControl(true);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWeather(0, 0);
  sim.setWind(0, windMs);
  // El viento viene de −X (dirRad + PI). Proa a twa grados de esa dirección: H = PI − twa.
  const targetRad = Math.PI - twaDeg * DEG;
  const start = sim.getState().ship!.pos;
  const speeds: number[] = [];
  let prevHeading: number | null = null;
  let finite = true;
  for (let i = 0; i < RUN_TICKS; i++) {
    const s = sim.getState();
    const frame: PlayerInputFrame = emptyInputFrame();
    if (i < HOIST_PULSES) frame.sailDelta = 1;
    frame.steerDelta = headingCommand(targetRad, s.controls.headingRad, prevHeading, s.controls.rudderAngleRad);
    prevHeading = s.controls.headingRad;
    sim.step(new Map([[0, frame]]));
    const speed = sim.getState().controls.speedMs;
    if (!Number.isFinite(speed)) finite = false;
    speeds.push(speed);
  }
  const s = sim.getState();
  const last10 = speeds.slice(-Math.round(10 / DT));
  const mean10 = last10.reduce((a, b) => a + b, 0) / last10.length;
  const p = s.ship!.pos;
  const headingErr = wrapAngle(targetRad - s.controls.headingRad);
  const run: PolarRun = {
    finite,
    finalSpeedMs: s.controls.speedMs,
    meanLast10sMs: mean10,
    maxSpeedMs: Math.max(...speeds),
    headingErrDeg: headingErr / DEG,
    distanceM: Math.hypot(p.x - start.x, p.z - start.z),
  };
  console.info(
    `[polar] TWA ${twaDeg}° viento ${windMs} m/s: final ${run.finalSpeedMs.toFixed(3)} m/s, ` +
      `media últimos 10 s ${run.meanLast10sMs.toFixed(3)} m/s, máx ${run.maxSpeedMs.toFixed(3)} m/s, ` +
      `error de rumbo ${run.headingErrDeg.toFixed(1)}°, distancia ${run.distanceM.toFixed(1)} m`,
  );
  return run;
}

describe('polar con la sim completa (M3.5)', () => {
  for (const twa of [45, 90, 135, 180]) {
    it(`TWA ${twa}°: velocidad final dentro de ±15 % de polarSpeedTarget (viento 8 m/s, vela 100 %)`, async () => {
      const r = await runPolar(twa, WIND_MS);
      const target = polarSpeedTarget(twa * DEG, WIND_MS);
      expect(r.finite, 'sin NaN').toBe(true);
      const dev = Math.abs(r.finalSpeedMs - target) / target;
      expect(
        dev,
        `obtenido ${r.finalSpeedMs.toFixed(3)} m/s vs objetivo ${target.toFixed(3)} m/s (desviación ${(dev * 100).toFixed(1)} %)`,
      ).toBeLessThanOrEqual(0.15);
    });
  }

  it('viento 0,6 m/s a 20° (zona muerta): sin NaN y sin avance apreciable', async () => {
    const r = await runPolar(20, 0.6);
    expect(r.finite, 'sin NaN').toBe(true);
    expect(r.maxSpeedMs, `velocidad máxima ${r.maxSpeedMs.toFixed(3)} m/s`).toBeLessThanOrEqual(DEAD_ZONE_MAX_SPEED_MS);
  });

  it('diámetro de giro a ~4,5 m/s con rueda a tope (≈ 70,8 m, ±25 %)', async () => {
    const sim = await Simulation.create(SEED);
    sim.setDebugDirectControl(true);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    sim.setWeather(0, 0);
    sim.setWind(0, WIND_MS);
    // Fase 1: a través del viento (90°) con vela al 100 % hasta velocidad estable.
    const targetRad = Math.PI - 90 * DEG;
    let prevHeading: number | null = null;
    for (let i = 0; i < Math.round(60 / DT); i++) {
      const s = sim.getState();
      const frame: PlayerInputFrame = emptyInputFrame();
      if (i < HOIST_PULSES) frame.sailDelta = 1;
      frame.steerDelta = headingCommand(targetRad, s.controls.headingRad, prevHeading, s.controls.rudderAngleRad);
      prevHeading = s.controls.headingRad;
      sim.step(new Map([[0, frame]]));
    }
    // Fase 2: rueda a tope (+1) y medida del giro hasta 180° de cambio de rumbo (máx. 300 s).
    const h0 = sim.getState().controls.headingRad;
    const v0 = sim.getState().controls.speedMs;
    const p0 = sim.getState().ship!.pos;
    const u0 = { x: Math.cos(h0), z: Math.sin(h0) };
    let turned = 0;
    let prev = h0;
    let lateral = Number.NaN;
    for (let i = 0; i < Math.round(300 / DT) && Math.abs(turned) < Math.PI; i++) {
      const frame: PlayerInputFrame = { ...emptyInputFrame(), steerDelta: 1 };
      sim.step(new Map([[0, frame]]));
      const h = sim.getState().controls.headingRad;
      turned += wrapAngle(h - prev);
      prev = h;
    }
    if (Math.abs(turned) >= Math.PI) {
      const p = sim.getState().ship!.pos;
      const dx = p.x - p0.x;
      const dz = p.z - p0.z;
      // Diámetro táctico: distancia desde la recta de partida al terminar los 180°.
      lateral = Math.abs(dx * -u0.z + dz * u0.x);
    }
    console.info(
      `[giro] velocidad al iniciar ${v0.toFixed(3)} m/s, cambio de rumbo ${(Math.abs(turned) / DEG).toFixed(1)}°, ` +
        `diámetro táctico ${lateral.toFixed(1)} m`,
    );
    expect(Math.abs(v0 - 4.5) / 4.5, `velocidad al girar ${v0.toFixed(3)} m/s (objetivo 4,5)`).toBeLessThanOrEqual(0.15);
    expect(Math.abs(turned) >= Math.PI, 'completa 180° en 300 s').toBe(true);
    expect(Math.abs(lateral - 70.8) / 70.8, `diámetro ${lateral.toFixed(1)} m (objetivo 70,8)`).toBeLessThanOrEqual(0.25);
  });
});
