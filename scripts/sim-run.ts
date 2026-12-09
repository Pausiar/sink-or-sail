/**
 * Runner headless de la simulación: crea una Simulation sin jugadores, avanza
 * M*60*60 ticks con inputs vacíos e imprime una línea JSON con el hash final.
 * Uso: npx tsx scripts/sim-run.ts --seed N --minutes M
 */
import { Simulation } from '../src/sim/simulation';
import { TICK_HZ } from '../src/sim/core/clock';
import type { PlayerInputFrame } from '../src/sim/players/inputFrame';
import type { PlayerId } from '../src/shared/types';

/** Parte de `process` de Node que usa el script (no hay @types/node en el proyecto). */

interface RunArgs {
  seed: number;
  minutes: number;
}

/** Lee `--seed` y `--minutes` a mano; lanza error claro si falta valor o no es número. */
function parseArgs(argv: string[]): RunArgs {
  const args: RunArgs = { seed: 1, minutes: 1 };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag !== '--seed' && flag !== '--minutes') {
      throw new Error(`argumento desconocido "${flag}". Uso: --seed N --minutes M`);
    }
    const raw = argv[i + 1];
    if (raw === undefined || raw.startsWith('--')) {
      throw new Error(`falta el valor de ${flag}`);
    }
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) {
      throw new Error(`el valor de ${flag} no es un número: "${raw}"`);
    }
    if (flag === '--seed') args.seed = value;
    else args.minutes = value;
    i++;
  }
  return args;
}

async function main(): Promise<void> {
  const { seed, minutes } = parseArgs(process.argv.slice(2));
  const ticks = Math.round(minutes * 60 * TICK_HZ);

  const sim = await Simulation.create(seed);
  const inputs = new Map<PlayerId, PlayerInputFrame>();
  const t0 = performance.now();
  for (let i = 0; i < ticks; i++) sim.step(inputs);
  const elapsedMs = performance.now() - t0;

  const result = {
    seed,
    ticks,
    hash: sim.hash(),
    msPerTick: ticks > 0 ? Number((elapsedMs / ticks).toFixed(4)) : 0,
  };
  console.log(JSON.stringify(result));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
