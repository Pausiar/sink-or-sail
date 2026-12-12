/**
 * Runner headless de la simulación.
 *
 * Modo hash (por defecto): crea una Simulation sin jugadores, avanza M*60*60 ticks con inputs vacíos e imprime una
 * línea JSON con el hash final. Uso: npx tsx scripts/sim-run.ts --seed N --minutes M
 *
 * Modo bot (PLAN.md M6.8): una partida completa por semilla con el bot de navegación (src/sim/bots/sailorBot.ts),
 * que entra como un jugador (un PlayerInputFrame por tick). Imprime una línea JSON por semilla y un resumen.
 * Uso: npm run sim -- --seeds 1-30 --bot sailor   (también admite --seeds 1,4,7)
 * `--bot explorer` (PLAN.md M7.6): como sailor, pero fondea junto a las 2 islas más cercanas a la ruta, recoge lo
 * visible a ≤ 40 m del desembarco y vuelve.
 */
import { Simulation } from '../src/sim/simulation';
import { TICK_HZ } from '../src/sim/core/clock';
import { emptyInputFrame, type PlayerInputFrame } from '../src/sim/players/inputFrame';
import type { PlayerId } from '../src/shared/types';
import { SailorBot, type BotMode } from '../src/sim/bots/sailorBot';
import { TUNING } from '../src/shared/tuning';

/** Parte de `process` de Node que usa el script (no hay @types/node en el proyecto). */

interface RunArgs {
  seed: number;
  minutes: number;
  seeds: number[] | null;
  bot: BotMode | null;
}

/** Lee los argumentos a mano; lanza error claro si falta valor, es desconocido o no es número. */
function parseArgs(argv: string[]): RunArgs {
  const args: RunArgs = { seed: 1, minutes: 1, seeds: null, bot: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag !== '--seed' && flag !== '--minutes' && flag !== '--seeds' && flag !== '--bot') {
      throw new Error(`argumento desconocido "${flag}". Uso: --seed N --minutes M | --seeds A-B --bot sailor|explorer`);
    }
    const raw = argv[i + 1];
    if (raw === undefined || raw.startsWith('--')) {
      throw new Error(`falta el valor de ${flag}`);
    }
    if (flag === '--bot') {
      if (raw !== 'sailor' && raw !== 'explorer') throw new Error(`bot desconocido "${raw}" (solo "sailor" o "explorer")`);
      args.bot = raw;
    } else if (flag === '--seeds') {
      args.seeds = parseSeeds(raw);
    } else {
      const value = Number(raw);
      if (raw.trim() === '' || !Number.isFinite(value)) {
        throw new Error(`el valor de ${flag} no es un número: "${raw}"`);
      }
      if (flag === '--seed') args.seed = value;
      else args.minutes = value;
    }
    i++;
  }
  return args;
}

/** "1-30" → [1..30]; "1,4,7" → [1,4,7]. */
function parseSeeds(raw: string): number[] {
  const range = /^(\d+)-(\d+)$/.exec(raw);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (b < a) throw new Error(`rango de semillas vacío: "${raw}"`);
    const out: number[] = [];
    for (let s = a; s <= b; s++) out.push(s);
    return out;
  }
  const list = raw.split(',').map((x) => Number(x));
  if (list.some((x) => !Number.isInteger(x))) throw new Error(`semillas no válidas: "${raw}"`);
  return list;
}

/** Métricas de una partida con el bot (PLAN.md M6.8). */
interface SailorResult {
  seed: number;
  won: boolean;
  /** Tiempo de sim al terminar (min). */
  timeMin: number;
  /** Agujeros abiertos durante la partida (eventos HoleOpened). */
  holes: number;
  /** Agua máxima en la bodega (L). */
  maxFlood: number;
  /** Estructura al final (0..100). */
  structure: number;
  /** Fase final: 'won', 'lost' o 'playing' (tope de tiempo alcanzado). */
  phase: string;
  /** Tiempo de pared de la partida (s). */
  wallS: number;
  /** Ranuras de agujero que el bot dio por inalcanzables (diagnóstico). */
  unreachable: number;
  /** true si el bot dio por inaccesibles las escotas de la bodega (diagnóstico). */
  scuppersBlocked: boolean;
  /** Tablas que quedan en la mano del bot al terminar (inventario). */
  planksLeft: number;
  /** Causa de la derrota: 'sinking' (hundimiento) o 'structure' (casco partido); null si no hubo derrota. */
  defeat: 'sinking' | 'structure' | null;
  /** Explorador: visitas completas e islas-objetos recogidos o cofres abiertos (0 en modo sailor). */
  visits: number;
  taken: number;
  /** K.O.s del jugador del bot y golpes recibidos (M9.6). */
  kos: number;
  hits: number;
  /** Fase final del bot (diagnóstico por semilla, M9.6). */
  botPhase: string;
  /** M10.5: el kraken llegó a la partida (true) y en qué instante de sim (min), o null. */
  krakenSeen: boolean;
  krakenMin: number | null;
  /** Causa atribuida de la derrota: fuente del daño dominante en los últimos 3 min; 'tiempo' si no hubo derrota. */
  cause: 'kraken' | 'shark' | 'mar' | 'tiempo' | 'victoria';
  /** Daño por fuente en toda la partida (eventos): tentáculos, tiburones, otros agujeros. */
  dmgKraken: number;
  dmgShark: number;
  dmgSea: number;
}

/** Partida completa con el bot de navegación para una semilla. Sin jugadores humanos. */
async function runSailor(seed: number, mode: BotMode): Promise<SailorResult> {
  const t0 = performance.now();
  const sim = await Simulation.create(seed);
  sim.spawnShip();
  // El jugador 0 es el bot: su entrada llega en cada tick por el mapa de inputs, como la de un jugador.
  sim.addPlayer({
    id: 0,
    entityId: sim.entityIds.create(),
    inputSource: { sample: () => emptyInputFrame() },
    cosmetics: [],
    isLocal: true,
  });
  // Cubo en la bodega: no hay botín hasta M7; sin él no se puede achicar (ver NOTES.md, M6.8).
  sim.placeItem('bucket', TUNING.sailorBot.bucketStartX, TUNING.sailorBot.bucketStartZ, 'hold');

  const bot = new SailorBot(0 as PlayerId, sim.getWorldSpec(), mode);
  const inputs = new Map<PlayerId, PlayerInputFrame>();
  const maxTicks = Math.round(TUNING.sailorBot.maxRunMin * 60 * TICK_HZ);
  let holes = 0;
  let maxFlood = 0;
  let kos = 0;
  let hits = 0;
  let krakenMin: number | null = null;
  // Daño por fuente con su instante (s de sim), para atribuir la derrota.
  const dmg: { t: number; src: 'kraken' | 'shark' | 'sea' }[] = [];
  for (let i = 0; i < maxTicks; i++) {
    inputs.set(0, bot.frame(sim.getState()));
    sim.step(inputs);
    const tNow = sim.getState().timeS;
    for (const e of sim.drainEvents()) {
      if (e.type === 'HoleOpened') holes += 1;
      if (e.type === 'PlayerKo') kos += 1;
      if (e.type === 'PlayerHit') hits += 1;
      if (e.type === 'TentacleWarn' && krakenMin === null) krakenMin = tNow / 60;
      if (e.type === 'TentacleStrike') dmg.push({ t: tNow, src: 'kraken' });
      if (e.type === 'SharkRam') dmg.push({ t: tNow, src: 'shark' });
      if (e.type === 'HoleOpened') dmg.push({ t: tNow, src: 'sea' });
    }
    const st = sim.getState();
    if (st.kraken && krakenMin === null) krakenMin = tNow / 60;
    if (st.hull.floodL > maxFlood) maxFlood = st.hull.floodL;
    if (st.phase !== 'playing') break;
  }
  const st = sim.getState();
  const endS = st.timeS;
  const recent = dmg.filter((d) => d.t >= endS - 180);
  const tally = { kraken: 0, shark: 0, sea: 0 } as Record<'kraken' | 'shark' | 'sea', number>;
  for (const d of recent) tally[d.src] += 1;
  const order = (Object.keys(tally) as ('kraken' | 'shark' | 'sea')[]).sort((a, b) => tally[b] - tally[a]);
  const dominant: 'kraken' | 'shark' | 'sea' = order[0] ?? 'sea';
  const cause: SailorResult['cause'] =
    st.phase === 'won' ? 'victoria' : st.phase !== 'lost' ? 'tiempo' : dominant === 'sea' || tally[dominant] === 0 ? 'mar' : dominant;
  const count = (src: 'kraken' | 'shark' | 'sea') => dmg.filter((d) => d.src === src).length;
  const me = st.players.find((q) => q.id === 0);
  const stats = bot.explorerStats();
  return {
    seed,
    won: st.phase === 'won',
    timeMin: Number((st.timeS / 60).toFixed(2)),
    holes,
    maxFlood: Number(maxFlood.toFixed(0)),
    structure: st.hull.structure,
    phase: st.phase,
    wallS: Number(((performance.now() - t0) / 1000).toFixed(2)),
    unreachable: bot.unreachableCount(),
    scuppersBlocked: bot.scuppersBlocked(),
    planksLeft: me?.inventory.planks ?? 0,
    defeat: st.phase === 'lost' ? (st.hull.floodL >= TUNING.flood.sinkL ? 'sinking' : 'structure') : null,
    visits: stats.visits,
    taken: stats.taken,
    kos,
    hits,
    botPhase: bot.phaseName(),
    krakenSeen: krakenMin !== null,
    krakenMin: krakenMin === null ? null : Number(krakenMin.toFixed(2)),
    cause,
    dmgKraken: count('kraken'),
    dmgShark: count('shark'),
    dmgSea: count('sea'),
  };
}

/** Resumen de las partidas: victorias, tiempos (medio y máximo) y coste de ejecución. */
function summarize(results: SailorResult[], wallTotalS: number, mode: BotMode): string {
  const n = results.length;
  const wins = results.filter((r) => r.won).length;
  const times = results.map((r) => r.timeMin);
  const meanTime = times.reduce((a, b) => a + b, 0) / n;
  const maxTime = Math.max(...times);
  const simMin = times.reduce((a, b) => a + b, 0);
  const planks = results.map((r) => r.planksLeft).sort((a, b) => a - b);
  const sinkings = results.filter((r) => r.defeat === 'sinking').length;
  const kosMean = results.reduce((a, r) => a + r.kos, 0) / n;
  const structure = results.filter((r) => r.defeat === 'structure').length;
  const lines = [
    `RESUMEN bot=${mode} partidas=${n} victorias=${wins} (${((100 * wins) / n).toFixed(1)} %) hundimientos=${sinkings} casco=${structure}`,
    `  tiempo sim: medio ${meanTime.toFixed(2)} min, máximo ${maxTime.toFixed(2)} min, mínimo ${Math.min(...times).toFixed(2)} min`,
    `  partidas > 26 min: ${results.filter((r) => r.timeMin > 26).length}`,
    `  K.O.s por partida: media ${kosMean.toFixed(2)}; golpes recibidos: media ${(results.reduce((a, r) => a + r.hits, 0) / n).toFixed(2)}`,
    `  tablas sobrantes al terminar: mín ${planks[0]}, mediana ${planks[Math.floor(n / 2)]}, máx ${planks[n - 1]}, media ${(planks.reduce((a, b) => a + b, 0) / n).toFixed(2)}`,
    `  visitas completas: media ${(results.reduce((a, r) => a + r.visits, 0) / n).toFixed(2)}; objetos y cofres: media ${(results.reduce((a, r) => a + r.taken, 0) / n).toFixed(2)}`,
    `  ejecución: ${wallTotalS.toFixed(1)} s de pared, ${(wallTotalS / n).toFixed(2)} s por partida, ${(n / wallTotalS).toFixed(3)} partidas/s, ${(simMin / wallTotalS).toFixed(1)} min de sim por s de pared`,
  ];
  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.bot !== null) {
    const seeds = args.seeds ?? [args.seed];
    const results: SailorResult[] = [];
    const t0 = performance.now();
    for (const seed of seeds) {
      const r = await runSailor(seed, args.bot);
      results.push(r);
      console.log(JSON.stringify(r));
    }
    console.log(summarize(results, (performance.now() - t0) / 1000, args.bot));
    return;
  }
  const ticks = Math.round(args.minutes * 60 * TICK_HZ);
  const sim = await Simulation.create(args.seed);
  const inputs = new Map<PlayerId, PlayerInputFrame>();
  const t0 = performance.now();
  for (let i = 0; i < ticks; i++) sim.step(inputs);
  const elapsedMs = performance.now() - t0;
  const result = {
    seed: args.seed,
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
