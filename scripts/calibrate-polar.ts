// Calibración de los nudos de Cdrive (TWA) contra la polar de PLAN §2.3, con la sim completa headless (M3.5).
// La polar es la especificación: se ajusta la tabla de vela, no el arrastre (que queda fijo en TUNING.ship).
// Iteración: Cdrive_i *= (v_obj / v_obtenida)^2 hasta que la velocidad estacionaria iguale polarSpeedTarget.
// Uso: npx tsx scripts/calibrate-polar.ts
// No escribe en el repo: imprime los nudos resultantes para copiarlos en TUNING.sail.cdriveKnotsDeg.

import { TUNING } from '../src/shared/tuning';
import { Simulation } from '../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../src/sim/players/inputFrame';
import { polarSpeedTarget } from '../src/sim/ship/sail';
import { clamp, wrapAngle } from '../src/shared/math';

const DEG = Math.PI / 180;
const DT = 1 / 60;
const RUN_TICKS = 90 * 60;
const WIND_MS = TUNING.sail.polarReferenceWindMs;
const CALIBRATED_TWA = [45, 90, 135, 180];
const HEADING_KP = 2;
const HEADING_KD = 3;
const MAX_ITERS = 12;
const CONVERGED_REL = 0.005;

type Knots = [number, number][];

/** Nudos de partida: la tabla de TUNING con nudos añadidos a 90° y 135° (interpolación actual). */
const START_KNOTS: Knots = [
  [0, 0],
  [40, 0],
  [45, 0.26],
  [70, 0.9],
  [90, 0.9 + (0.1 * 20) / 30],
  [100, 1],
  [130, 1],
  [135, 1 - (0.25 * 5) / 50],
  [180, 0.75],
];

/** Velocidad final (m/s) con viento `windMs` a `twaDeg`, vela 100 %, agua plana y rumbo llevado por un P-D de prueba. */
async function finalSpeed(twaDeg: number, windMs: number): Promise<number> {
  const sim = await Simulation.create(1);
  sim.setDebugDirectControl(true);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWeather(0, 0);
  sim.setWind(0, windMs);
  const targetRad = Math.PI - twaDeg * DEG;
  const wheelStep = TUNING.rudder.wheelRateDegPerS * DEG * DT;
  const rudderMax = TUNING.rudder.maxAngleDeg * DEG;
  let prev: number | null = null;
  for (let i = 0; i < RUN_TICKS; i++) {
    const s = sim.getState();
    const frame: PlayerInputFrame = emptyInputFrame();
    if (i < Math.round(1 / TUNING.sail.hoistStep)) frame.sailDelta = 1;
    const rate = prev === null ? 0 : wrapAngle(s.controls.headingRad - prev) / DT;
    prev = s.controls.headingRad;
    const err = wrapAngle(targetRad - s.controls.headingRad);
    const cmd = clamp(-HEADING_KP * err + HEADING_KD * rate, -rudderMax, rudderMax);
    frame.steerDelta = clamp((cmd - s.controls.rudderAngleRad) / wheelStep, -1, 1);
    sim.step(new Map([[0, frame]]));
  }
  return sim.getState().controls.speedMs;
}

/** Interpolación lineal de nudos, igual que sail.ts (para reportar la curva final). */
function interp(knots: Knots, deg: number): number {
  if (deg <= knots[0]![0]) return knots[0]![1];
  for (let i = 1; i < knots.length; i++) {
    const [x1, y1] = knots[i]!;
    const [x0, y0] = knots[i - 1]!;
    if (deg <= x1) return y0 + ((y1 - y0) * (deg - x0)) / (x1 - x0);
  }
  return knots[knots.length - 1]![1];
}

function setKnots(knots: Knots): void {
  (TUNING.sail as unknown as { cdriveKnotsDeg: Knots }).cdriveKnotsDeg = knots;
}

async function main(): Promise<void> {
  const knots: Knots = START_KNOTS.map(([d, v]) => [d, v] as [number, number]);
  const idx = (deg: number): number => knots.findIndex(([d]) => d === deg);
  for (let iter = 0; iter < MAX_ITERS; iter++) {
    setKnots(knots);
    const rows: string[] = [];
    let worst = 0;
    for (const twa of CALIBRATED_TWA) {
      const obj = polarSpeedTarget(twa * DEG, WIND_MS);
      const got = await finalSpeed(twa, WIND_MS);
      const rel = Math.abs(got - obj) / obj;
      worst = Math.max(worst, rel);
      rows.push(`${twa}°: ${got.toFixed(3)}/${obj.toFixed(2)} (${((got / obj - 1) * 100).toFixed(1)} %)`);
      const i = idx(twa);
      knots[i] = [twa, knots[i]![1] * (obj / got) ** 2];
    }
    console.log(`iter ${iter}: ${rows.join('  ')}`);
    if (worst < CONVERGED_REL) break;
  }
  setKnots(knots);
  console.log('nudos calibrados (TWA°, Cdrive):');
  console.log(JSON.stringify(knots));
  const maxKnot = Math.max(...knots.map(([, v]) => v));
  console.log(`máximo nudo ${maxKnot.toFixed(3)} (criterio: ≤ 1,6)`);
  for (const d of [45, 60, 70, 80, 90, 100, 115, 130, 135, 160, 180]) {
    process.stdout.write(`${d}:${interp(knots, d).toFixed(3)} `);
  }
  console.log('');
  for (const w of [4, 12]) {
    const v = await finalSpeed(90, w);
    console.log(`lineal 90°, viento ${w} m/s: velocidad ${v.toFixed(3)} m/s (polarSpeedTarget ${polarSpeedTarget(90 * DEG, w).toFixed(2)})`);
  }
}

await main();
