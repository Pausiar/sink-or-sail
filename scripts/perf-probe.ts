/**
 * Sonda de rendimiento (PLAN.md M14.1). Abre el juego en Chromium (WebGL por software si no hay GPU),
 * recorre una ruta fija y escribe captures/M14/perf.json con los valores medidos y si cada presupuesto se cumple.
 *
 * Ruta: 60 s navegando (viento fijo, sin entrada) + 30 s en la isla mayor con 6 enemigos + 30 s con el kraken
 * (setTime a 725 s, aparición a 720 s) + navegación hasta el minuto 10 para la estabilidad de memoria.
 * `--short` solo hace los 120 s de la ruta (sin el tramo largo; sin medición de memoria a minuto 10).
 *
 * Uso: npm run perf               (construye con VITE_TEST=1 y sirve en el puerto 4180)
 *      npm run perf -- --short    (ruta corta, para comprobar la sonda)
 *      PERF_URL=http://localhost:4173 npm run perf   (usa un servidor ya levantado, sin construir)
 * Sale con código 1 si algún presupuesto falla (el JSON se escribe igualmente).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { chromium, type Page } from 'playwright';
import { CHROMIUM_ARGS, chromiumExecutable } from '../tests/e2e/helpers/launch';
import { generateWorld } from '../src/sim/world/worldGen';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SHORT = process.argv.includes('--short');
/** Semilla con kraken (el dado del director da kraken; src/sim/director/director.ts). Comprobado con Director.create. */
const SEED = Number(process.env.PERF_SEED ?? 1);
/** Aparición del kraken 720 s + aviso 20 s (TUNING.director.krakenTimeS / krakenWarnS): llega al barco en 740 s de sim. */
const KRAKEN_ARRIVE_S = 740;
const PORT = 4180;
const OUT = path.join(ROOT, 'captures/M14/perf.json');

/** Límites de PLAN.md M14.1. */
const BUDGET = {
  simP95Ms: 3,
  simP99Ms: 5,
  renderP95Ms: 6,
  drawCallsP95: 250,
  trianglesMax: 800_000,
  heapDriftPct: 10,
};

interface Segment {
  name: string;
  fromS: number;
  toS: number;
}
const ROUTE: Segment[] = [
  { name: 'navegando', fromS: 0, toS: 60 },
  { name: 'isla-6-enemigos', fromS: 60, toS: 90 },
  { name: 'kraken', fromS: 90, toS: 120 },
];
const LONG_END_S = 600;

interface HeapSample {
  t: number;
  segment: string;
  heapMb: number | null;
  geometries: number;
  textures: number;
}

function pct(values: number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] as number;
}
function round(v: number, d = 3): number {
  return Number.isFinite(v) ? Number(v.toFixed(d)) : v;
}
function stats(values: number[]) {
  return {
    n: values.length,
    p50: round(pct(values, 0.5)),
    p95: round(pct(values, 0.95)),
    p99: round(pct(values, 0.99)),
    max: round(values.length ? Math.max(...values) : Number.NaN),
  };
}

/** Arranca `vite preview` del build de prueba, o usa PERF_URL si ya hay un servidor. */
async function serve(): Promise<{ url: string; stop: () => void }> {
  if (process.env.PERF_URL) return { url: process.env.PERF_URL, stop: () => {} };
  execFileSync('npx', ['vite', 'build'], {
    cwd: ROOT,
    env: { ...process.env, VITE_TEST: '1' },
    stdio: 'inherit',
  });
  const child: ChildProcess = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
  });
  const url = `http://localhost:${PORT}`;
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return { url, stop: () => process.kill(-child.pid!, 'SIGTERM') };
    } catch {
      /* aún no escucha */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  process.kill(-child.pid!, 'SIGTERM');
  throw new Error('vite preview no arrancó en 60 s');
}

async function main(): Promise<void> {
  const { url, stop } = await serve();
  const startedAt = new Date().toISOString();
  const browser = await chromium.launch({
    executablePath: chromiumExecutable(),
    args: [...CHROMIUM_ARGS, '--js-flags=--expose-gc'],
  });
  try {
    const page: Page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto(`${url}/?seed=${SEED}`);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: 60_000 });

    const env = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') as WebGL2RenderingContext | null;
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return {
        renderer: ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'desconocido',
        vendor: ext && gl ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)) : 'desconocido',
        userAgent: navigator.userAgent,
        hasPerfMemory: 'memory' in performance,
      };
    });

    // Isla mayor de la semilla (la sim cuenta al jugador en isla si está dentro de su radio).
    const islands = generateWorld(SEED).islands;
    const big = islands.reduce((a, b) => (b.r > a.r ? b : a));

    await page.evaluate(() => {
      window.__game?.setWind(0, 6);
    });

    const heap: HeapSample[] = [];
    const series: Record<string, { simTickMs: number[]; renderCallMs: number[]; drawCalls: number[]; triangles: number[] }> = {};
    const krakenFrames = { eyeFrames: 0, tentacleFrames: 0, samples: 0, simTimeAfterAdvanceS: 0 };
    const enemyStatsAtIsland: unknown[] = [];
    let segment = 'navegando';
    series[segment] = { simTickMs: [], renderCallMs: [], drawCalls: [], triangles: [] };

    const t0 = Date.now();
    const elapsed = () => (Date.now() - t0) / 1000;
    const drain = async (): Promise<void> => {
      const d = await page.evaluate(() => window.__game!.perfDrain());
      const s = (series[segment] ??= { simTickMs: [], renderCallMs: [], drawCalls: [], triangles: [] });
      s.simTickMs.push(...d.simTickMs);
      s.renderCallMs.push(...d.renderCallMs);
      s.drawCalls.push(...d.drawCalls);
      s.triangles.push(...d.triangles);
    };
    const sampleHeap = async (): Promise<void> => {
      const m = await page.evaluate(() => {
        (window as unknown as { gc?: () => void }).gc?.();
        const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        const rm = window.__game!.renderMemory();
        return { heap: mem ? mem.usedJSHeapSize : null, ...rm };
      });
      heap.push({
        t: round(elapsed(), 1),
        segment,
        heapMb: m.heap === null ? null : round(m.heap / (1024 * 1024), 2),
        geometries: m.geometries,
        textures: m.textures,
      });
    };
    /** Espera hasta el instante tS del reloj del run; muestrea memoria cada 5 s. */
    const waitUntil = async (tS: number): Promise<void> => {
      while (elapsed() < tS) {
        const remaining = tS - elapsed();
        await new Promise((r) => setTimeout(r, Math.min(5_000, remaining * 1000)));
        await sampleHeap();
      }
    };
    const enter = async (name: string): Promise<void> => {
      await drain();
      segment = name;
      series[segment] = series[segment] ?? { simTickMs: [], renderCallMs: [], drawCalls: [], triangles: [] };
    };

    // Tramo 1: navegando (60 s).
    await sampleHeap();
    await waitUntil(60);

    // Tramo 2: isla mayor con 6 enemigos (30 s).
    await enter('isla-6-enemigos');
    await page.evaluate(
      ({ x, z }) => {
        window.__game!.placePlayer({ frame: 'world', feet: { x, y: 0, z }, yaw: 0, pitch: 0 });
        const kinds = ['serpent', 'skeleton', 'serpent', 'skeleton', 'serpent', 'skeleton'] as const;
        const dists = [8, 10, 12, 14, 16, 18];
        kinds.forEach((k, i) => window.__game!.spawnEnemy(k, dists[i]!));
      },
      { x: big.x, z: big.z },
    );
    while (elapsed() < 90) {
      await new Promise((r) => setTimeout(r, 1000));
      const es = await page.evaluate(() => window.__game!.enemyStats());
      enemyStatsAtIsland.push(es);
      await sampleHeap();
    }

    // Tramo 3: kraken (30 s). setTime avanza el director a 725 s (aparición a 720 s).
    await enter('kraken');
    // setTime no mueve el reloj de la sim: se avanza con step hasta pasada la llegada (sin dibujar), y luego se mide en tiempo real.
    const simNow = await page.evaluate(() => (window.__game!.state() as { timeS: number }).timeS);
    let remain = Math.ceil((KRAKEN_ARRIVE_S + 5 - simNow) * 60);
    while (remain > 0) {
      const n = Math.min(3600, remain);
      await page.evaluate((k) => window.__game!.step(k), n);
      remain -= n;
    }
    const simAfter = await page.evaluate(() => (window.__game!.state() as { timeS: number }).timeS);
    while (elapsed() < 120) {
      await new Promise((r) => setTimeout(r, 250));
      const ts = await page.evaluate(() => window.__game!.threatStats());
      krakenFrames.samples++;
      if (ts.eyeVisible) krakenFrames.eyeFrames++;
      if (ts.tentaclesDrawn > 0) krakenFrames.tentacleFrames++;
    }
    krakenFrames.simTimeAfterAdvanceS = round(simAfter, 1);

    // Tramo 4: navegación hasta el minuto 10 (estabilidad de memoria). Se omite con --short.
    if (!SHORT) {
      await enter('navegacion-larga');
      await page.evaluate(() => window.__game!.placePlayer({ frame: 'deck', feet: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 }));
      await waitUntil(LONG_END_S);
    }
    await drain();
    await sampleHeap();

    // Entorno y resumen.
    const cpuModel = (() => {
      try {
        return readFileSync('/proc/cpuinfo', 'utf8').match(/model name\s*:\s*(.+)/)?.[1]?.trim() ?? 'desconocida';
      } catch {
        return os.cpus()[0]?.model ?? 'desconocida';
      }
    })();
    const all = Object.values(series);
    const simAll = all.flatMap((s) => s.simTickMs);
    const renderAll = all.flatMap((s) => s.renderCallMs);
    const drawAll = all.flatMap((s) => s.drawCalls);
    const triAll = all.flatMap((s) => s.triangles);
    const simS = stats(simAll);
    const renderS = stats(renderAll);
    const drawS = stats(drawAll);
    const triS = stats(triAll);

    // Memoria: media de las muestras en [120, 150] s frente a [595, 605] s (minuto 2 y minuto 10).
    const heapAt = (a: number, b: number) => {
      const v = heap.filter((h) => h.t >= a && h.t <= b && h.heapMb !== null).map((h) => h.heapMb as number);
      return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null;
    };
    const heapMin2 = heapAt(120, 150);
    const heapMin10 = SHORT ? null : heapAt(595, 605);
    const heapDriftPct = heapMin2 !== null && heapMin10 !== null ? round(((heapMin10 - heapMin2) / heapMin2) * 100, 2) : null;

    const budgets = [
      { name: 'sim p95 ms/tick', value: simS.p95, limit: `< ${BUDGET.simP95Ms}`, pass: simS.p95 < BUDGET.simP95Ms },
      { name: 'sim p99 ms/tick', value: simS.p99, limit: `< ${BUDGET.simP99Ms}`, pass: simS.p99 < BUDGET.simP99Ms },
      { name: 'render CPU p95 ms/frame', value: renderS.p95, limit: `< ${BUDGET.renderP95Ms}`, pass: renderS.p95 < BUDGET.renderP95Ms },
      { name: 'draw calls p95', value: drawS.p95, limit: `< ${BUDGET.drawCallsP95}`, pass: drawS.p95 < BUDGET.drawCallsP95 },
      { name: 'triangulos max', value: triS.max, limit: `< ${BUDGET.trianglesMax}`, pass: triS.max < BUDGET.trianglesMax },
      {
        name: 'kraken visible (muestras con tentaculos dibujados)',
        value: krakenFrames.tentacleFrames,
        limit: '> 0',
        pass: krakenFrames.tentacleFrames > 0,
      },
      {
        name: 'memoria JS deriva minuto 2 a 10 (%)',
        value: heapDriftPct,
        limit: `|x| <= ${BUDGET.heapDriftPct}`,
        pass: SHORT || heapDriftPct === null ? null : Math.abs(heapDriftPct) <= BUDGET.heapDriftPct,
      },
    ];
    const failed = budgets.filter((b) => b.pass === false).map((b) => b.name);

    const report = {
      milestone: 'M14.1',
      startedAt,
      short: SHORT,
      seed: SEED,
      route: SHORT ? ROUTE : [...ROUTE, { name: 'navegacion-larga', fromS: 120, toS: LONG_END_S }],
      island: { x: big.x, z: big.z, r: big.r },
      krakenObservedSamples: krakenFrames,
      environment: {
        cpu: cpuModel,
        cpuCount: os.cpus().length,
        webglRenderer: env.renderer,
        webglVendor: env.vendor,
        chromium: browser.version(),
        userAgent: env.userAgent,
        headless: true,
        swiftshaderNote:
          /swiftshader/i.test(env.renderer) || /swiftshader/i.test(env.vendor)
            ? 'Render por software (SwiftShader): los tiempos de render son CPU, no GPU.'
            : 'Sin GPU dedicada detectada: revisar webglRenderer.',
      },
      budgets,
      budgetsFailed: failed,
      passed: failed.length === 0 && budgets.every((b) => b.pass !== false),
      measured: {
        simTickMs: simS,
        renderCallMs: renderS,
        drawCalls: drawS,
        triangles: triS,
        heapMb: { minute2: heapMin2 === null ? null : round(heapMin2, 2), minute10: heapMin10 === null ? null : round(heapMin10, 2), driftPct: heapDriftPct },
        renderMemoryLast: heap.length ? { geometries: heap[heap.length - 1]!.geometries, textures: heap[heap.length - 1]!.textures } : null,
      },
      perSegment: Object.fromEntries(
        Object.entries(series).map(([name, s]) => [
          name,
          { sim: stats(s.simTickMs), render: stats(s.renderCallMs), drawCalls: stats(s.drawCalls), triangles: stats(s.triangles) },
        ]),
      ),
      enemyStatsIslandLast: enemyStatsAtIsland.length ? enemyStatsAtIsland[enemyStatsAtIsland.length - 1] : null,
      heapSamples: heap,
      pageErrors: errors.slice(0, 50),
    };

    mkdirSync(path.dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ out: OUT, passed: report.passed, budgets }, null, 2));
    if (!report.passed) process.exitCode = 1;
  } finally {
    await browser.close();
    stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
