import { expect, test } from 'playwright/test';
import { TICK_HZ } from '../../src/sim/core/clock';
import { pause, state, step, waitReady } from './helpers/game';

/** Looks cubiertos: calma normal y tormenta (distinta waveScale). */
const LOOKS = ['clear', 'storm'] as const;
/** Instantes de sim objetivo (s). Si ya pasó el instante (t=0 tras el arranque), se mide en el timeS real. */
const TIMES_S = [0, 3.7, 11.2] as const;
/** Umbrales de coherencia (m). */
const MAX_ERR_M = 0.05;
const MEAN_ERR_M = 0.01;
/** Rango mínimo de alturas CPU: si todas salen ~0, la comparación no prueba nada. */
const MIN_CPU_RANGE_M = 0.1;
/** Mensaje de skip cuando el contexto WebGL no permite leer float. */
const SKIP_REASON = 'WebGL sin EXT_color_buffer_float: no se puede leer la altura del océano en GPU';

/** Generador fijo (mulberry32): los 64 puntos son siempre los mismos. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POINT_SEED = 20260412;
const POINT_RANGE_M = 30;
const rng = mulberry32(POINT_SEED);
const POINTS = Array.from({ length: 64 }, () => ({
  x: (rng() * 2 - 1) * POINT_RANGE_M,
  z: (rng() * 2 - 1) * POINT_RANGE_M,
}));

interface Row {
  look: string;
  target: number;
  timeS: number;
  maxErr: number;
  meanErr: number;
  cpuRange: number;
}

for (const look of LOOKS) {
  test(`coherencia GPU/CPU del agua en ${look}`, async ({ page }) => {
    await page.goto('/');
    await waitReady(page);
    await pause(page);
    await page.evaluate((name) => window.__game?.look(name), look);

    const rows: Row[] = [];
    for (const target of TIMES_S) {
      // Avanza solo hacia delante: si el instante ya pasó, se mide en el timeS real del estado.
      const before = await state(page);
      const n = Math.round((target - before.timeS) * TICK_HZ);
      if (n > 0) await step(page, n);
      const at = await state(page);

      let gpu: number[];
      try {
        gpu = await page.evaluate((pts) => window.__game?.sampleWaterGPU(pts) ?? [], POINTS);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('EXT_color_buffer_float')) test.skip(true, SKIP_REASON);
        throw err;
      }
      const cpu = await page.evaluate(
        (pts) => pts.map((p) => window.__game?.waterHeightCPU(p.x, p.z) ?? NaN),
        POINTS,
      );

      expect(gpu.length, 'sampleWaterGPU debe devolver un valor por punto').toBe(POINTS.length);
      let maxErr = 0;
      let sumErr = 0;
      let cpuMin = Infinity;
      let cpuMax = -Infinity;
      gpu.forEach((g, i) => {
        const c = cpu[i] ?? NaN;
        const e = Math.abs(g - c);
        sumErr += e;
        // Un NaN en GPU o CPU se cuenta como error infinito (falla el umbral).
        maxErr = Number.isNaN(e) ? Infinity : Math.max(maxErr, e);
        cpuMin = Math.min(cpuMin, c);
        cpuMax = Math.max(cpuMax, c);
      });
      rows.push({
        look,
        target,
        timeS: at.timeS,
        maxErr,
        meanErr: sumErr / gpu.length,
        cpuRange: cpuMax - cpuMin,
      });
    }

    const table = [
      '| look | t objetivo (s) | t sim real (s) | error máx (m) | error medio (m) | rango CPU (m) |',
      '|---|---|---|---|---|---|',
      ...rows.map(
        (r) =>
          `| ${r.look} | ${r.target} | ${r.timeS.toFixed(3)} | ${r.maxErr.toFixed(4)} | ${r.meanErr.toFixed(4)} | ${r.cpuRange.toFixed(3)} |`,
      ),
    ].join('\n');
    console.log(table);

    for (const r of rows) {
      const where = `${r.look} t=${r.timeS.toFixed(3)} s`;
      expect(r.maxErr, `error máx GPU/CPU en ${where}\n${table}`).toBeLessThanOrEqual(MAX_ERR_M);
      expect(r.meanErr, `error medio GPU/CPU en ${where}\n${table}`).toBeLessThan(MEAN_ERR_M);
      expect(r.cpuRange, `rango de alturas CPU en ${where} (¿todas ~0?)\n${table}`).toBeGreaterThan(
        MIN_CPU_RANGE_M,
      );
    }
  });
}
