import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { type PlayerInputFrame, ScriptedInput } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import { DECK_INTERACTABLES, pickInteractable } from '../../src/sim/player/interaction';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';
import { wrapAngle } from '../../src/shared/math';
import type { PlayerId } from '../../src/shared/types';

const DEG = Math.PI / 180;
const P = TUNING.player;
const HELM = DECK_INTERACTABLES.find((it) => it.id === 'helm')!;
const CAPSTAN = DECK_INTERACTABLES.find((it) => it.id === 'capstan')!;
const HATCH = DECK_INTERACTABLES.find((it) => it.id === 'hatch')!;

/** Guion de entradas: tick (1-based, como la sim) → entrada parcial. */
type Script = Record<number, Partial<PlayerInputFrame>>;

/** Guion por tramos [desde, hasta] inclusive. */
function plan(...segments: Array<[number, number, Partial<PlayerInputFrame>]>): Script {
  const out: Script = {};
  for (const [from, to, frame] of segments) {
    for (let t = from; t <= to; t++) out[t] = { ...out[t], ...frame };
  }
  return out;
}

/** Une guiones que usan ticks distintos. */
function merge(...scripts: Script[]): Script {
  return Object.assign({}, ...scripts);
}

/** Jugador de prueba con su fuente de entrada guionizada. */
interface Actor {
  readonly id: PlayerId;
  readonly source: ScriptedInput;
}

function actor(id: PlayerId, script: Script): Actor {
  return { id, source: new ScriptedInput(script) };
}

/** Sim con barco en calma y sin viento, con los jugadores añadidos. */
async function setup(actors: Actor[]): Promise<Simulation> {
  const sim = await Simulation.create(3);
  sim.setWeather(0, 0);
  sim.spawnShip({ keelYM: -TUNING.ship.draftM });
  sim.setWind(0, 0);
  for (const a of actors) {
    const slot: PlayerSlot = { id: a.id, entityId: 100 + a.id, inputSource: a.source, cosmetics: [], isLocal: a.id === 0 };
    sim.addPlayer(slot);
  }
  return sim;
}

/** Avanza la sim de `from` a `to` (inclusive) con las entradas de cada actor. */
function run(sim: Simulation, actors: Actor[], from: number, to: number): void {
  for (let t = from; t <= to; t++) {
    sim.step(new Map(actors.map((a) => [a.id, a.source.sample(t)])));
  }
}

/** Estado del jugador `id`. */
function playerOf(sim: Simulation, id: PlayerId) {
  const p = sim.getState().players.find((q) => q.id === id);
  if (!p) throw new Error(`no existe el jugador ${id}`);
  return p;
}

/** Rumbo (yaw) desde la aparición hacia el timón: la mirada apunta al centro del objeto. */
const AIM_AT_HELM = Math.atan2(HELM.pos.x - P.spawnLocal.x, HELM.pos.z - P.spawnLocal.z);

/** Guion común: el jugador 0 se vuelve hacia el timón, camina 24 ticks (1,68 m) y pulsa E (tick 26). */
const WALK_TO_HELM: Script = plan([1, 1, { lookYawDelta: AIM_AT_HELM }], [2, 25, { moveZ: 1 }], [26, 26, { interact: true }]);

describe('M4.4 interacción y puestos', () => {
  it('caminar al timón, E y D 2 s: la rueda supera 30° a estribor y el jugador queda fijo', async () => {
    const a = actor(0, merge(WALK_TO_HELM, plan([27, 146, { moveX: -1 }])));
    const sim = await setup([a]);
    run(sim, [a], 1, 26);
    expect(playerOf(sim, 0).station?.id).toBe('helm');
    const standAt = { ...playerOf(sim, 0).localPos };
    run(sim, [a], 27, 146);
    // D (moveX -1) = rueda a estribor = ángulo negativo (ver el convenio en interaction.ts).
    expect(sim.getState().controls.rudderAngleRad).toBeLessThan(-30 * DEG);
    expect(playerOf(sim, 0).localPos).toEqual(standAt);
  });

  it('E de nuevo suelta el timón y el jugador vuelve a caminar', async () => {
    const a = actor(0, merge(WALK_TO_HELM, plan([27, 146, { moveX: 1 }], [147, 147, { interact: true }], [148, 167, { moveZ: -1 }])));
    const sim = await setup([a]);
    run(sim, [a], 1, 147);
    expect(playerOf(sim, 0).station).toBeNull();
    const before = { ...playerOf(sim, 0).localPos };
    run(sim, [a], 148, 167);
    // moveZ -1 con el yaw de popa lleva a proa (+z): el jugador avanza por cubierta.
    expect(playerOf(sim, 0).localPos.z - before.z).toBeGreaterThan(0.5);
  });

  it('con el jugador lejos del timón, E no hace nada y D no mueve la rueda', async () => {
    const a = actor(0, plan([1, 1, { interact: true }], [2, 61, { moveX: 1 }]));
    const sim = await setup([a]);
    run(sim, [a], 1, 61);
    expect(playerOf(sim, 0).station).toBeNull();
    expect(sim.getState().controls.rudderAngleRad).toBe(0);
  });

  it('un puesto solo lo ocupa un jugador a la vez', async () => {
    // Jugador 1: desde su aparición se gira hacia el timón, avanza 14 ticks (~0,98 m) y pulsa E.
    const aim = Math.atan2(HELM.pos.x - P.spawnLocal.x, HELM.pos.z - P.spawnLocal.z);
    const a = actor(0, WALK_TO_HELM);
    const b = actor(1, plan([27, 27, { lookYawDelta: aim }], [28, 41, { moveZ: 1 }], [42, 42, { interact: true }]));
    const sim = await setup([a, b]);
    run(sim, [a, b], 1, 42);
    expect(playerOf(sim, 0).station?.id).toBe('helm');
    expect(playerOf(sim, 1).station).toBeNull();
  });

  it('en el cabrestante E ocupa el puesto y alterna el ancla', async () => {
    // Camina por x = 1 (lejos del palo mayor) hasta la altura del cabrestante, gira hacia él y pulsa E.
    const aim = Math.atan2(CAPSTAN.pos.x - 1, CAPSTAN.pos.z - 4.6);
    const a = actor(
      0,
      plan([1, 123, { moveZ: 1 }], [124, 124, { lookYawDelta: aim }], [125, 125, { interact: true }], [126, 126, { interact: false }], [127, 127, { interact: true }]),
    );
    const sim = await setup([a]);
    run(sim, [a], 1, 124);
    expect(sim.getState().controls.anchor.phase).toBe('up');
    run(sim, [a], 125, 125);
    expect(playerOf(sim, 0).station?.id).toBe('capstan');
    expect(sim.getState().controls.anchor.phase).toBe('dropping');
    run(sim, [a], 126, 127);
    expect(playerOf(sim, 0).station).toBeNull();
  });

  it('W en el timón iza un paso por pulsación, no por cada tick', async () => {
    const a = actor(0, merge(WALK_TO_HELM, plan([27, 36, { moveZ: 1 }])));
    const sim = await setup([a]);
    run(sim, [a], 1, 36);
    expect(sim.getState().controls.hoist).toBeCloseTo(TUNING.sail.hoistStep, 9);
  });

  it('el mismo guion da el mismo hash', async () => {
    const hashOf = async (): Promise<number> => {
      const a = actor(0, merge(WALK_TO_HELM, plan([27, 100, { moveX: 1 }])));
      const sim = await setup([a]);
      run(sim, [a], 1, 100);
      return sim.hash();
    };
    expect(await hashOf()).toBe(await hashOf());
  });

  it('pickInteractable: el timón se ve desde su puesto; lejos o sin mirar no hay nada', () => {
    const feet = { x: HELM.stand!.x, y: SHIP_SHAPE.deckY, z: HELM.stand!.z };
    expect(pickInteractable(feet, Math.PI, 0)?.id).toBe('helm');
    // Mirando hacia proa desde el puesto del timón no hay nada a alcance.
    expect(pickInteractable(feet, 0, 0)).toBeNull();
    // Desde el centro de la cubierta, mirando a proa, el cabrestante está a más de 2 m.
    expect(pickInteractable({ x: 0, y: SHIP_SHAPE.deckY, z: 0 }, 0, 0)).toBeNull();
    // La escotilla se ve desde 1,2 m por delante, mirando hacia ella.
    expect(pickInteractable({ x: 0, y: SHIP_SHAPE.deckY, z: HATCH.pos.z - 1.2 }, 0, 0)?.id).toBe('hatch');
  });
});

/** Tramo de navegación para medir el giro: 20 s de régimen tras izar la vela, luego 3 s con la rueda. */
const TURN_WARMUP_END = 1233;
const TURN_MEASURE_END = 1413;
const WIND_FROM_SIDE_RAD = (3 * Math.PI) / 4;

/** Guion: camina al timón, E, cuatro pulsos de W (vela al 100 %), régimen y D o A durante 3 s. */
function turnScript(moveX: number): Script {
  const sailPulses = plan([27, 27, { moveZ: 1 }], [29, 29, { moveZ: 1 }], [31, 31, { moveZ: 1 }], [33, 33, { moveZ: 1 }]);
  return merge(WALK_TO_HELM, sailPulses, plan([TURN_WARMUP_END + 1, TURN_MEASURE_END, { moveX }]));
}

/** Corre el guion con viento de 8 m/s desde el costado y devuelve el cambio de rumbo y de proa en los 3 s. */
async function turnWith(moveX: number) {
  const a = actor(0, turnScript(moveX));
  const sim = await setup([a]);
  sim.setWeather(0, 0);
  sim.setWind(WIND_FROM_SIDE_RAD, 8);
  run(sim, [a], 1, TURN_WARMUP_END);
  const c0 = sim.getState().controls;
  const fwd0 = { x: Math.cos(c0.headingRad), z: Math.sin(c0.headingRad) };
  run(sim, [a], TURN_WARMUP_END + 1, TURN_MEASURE_END);
  const c1 = sim.getState().controls;
  const fwd1 = { x: Math.cos(c1.headingRad), z: Math.sin(c1.headingRad) };
  return {
    fwd0,
    dHdgRad: wrapAngle(c1.headingRad - c0.headingRad),
    dFwd: { x: fwd1.x - fwd0.x, z: fwd1.z - fwd0.z },
    rudderRad: c1.rudderAngleRad,
    speedMs: c1.speedMs,
  };
}

describe('M4.4 sentido del timón (corrección A1)', () => {
  it('D gira el barco a estribor y A a babor: con el mismo guion, D − A > 0 en rumbo y la proa va a la derecha visual', async () => {
    const d = await turnWith(-1);
    const a = await turnWith(1);
    // Derecha visual de la proa: a 90° de la proa, hacia la derecha (con proa +z, la derecha es −x).
    const right0 = { x: -d.fwd0.z, z: d.fwd0.x };
    // Lo que añade el timón es la diferencia entre D y A con el mismo viento y el mismo estado.
    const dHdgDiffDeg = ((d.dHdgRad - a.dHdgRad) / DEG);
    const dFwdRight = (d.dFwd.x - a.dFwd.x) * right0.x + (d.dFwd.z - a.dFwd.z) * right0.z;
    console.info(
      `[timón] velocidad ${d.speedMs.toFixed(2)} m/s; D: Δrumbo ${(d.dHdgRad / DEG).toFixed(3)}°, rueda ${(d.rudderRad / DEG).toFixed(1)}°; ` +
        `A: Δrumbo ${(a.dHdgRad / DEG).toFixed(3)}°, rueda ${(a.rudderRad / DEG).toFixed(1)}°; D−A ${dHdgDiffDeg.toFixed(3)}°`,
    );
    expect(d.speedMs, 'el barco avanza').toBeGreaterThan(2);
    expect(d.rudderRad).toBeLessThan(-30 * DEG);
    expect(a.rudderRad).toBeGreaterThan(30 * DEG);
    expect(dHdgDiffDeg, `D − A = ${dHdgDiffDeg.toFixed(3)}° (D debe girar más a estribor)`).toBeGreaterThan(0);
    expect(dFwdRight, 'la proa se mueve hacia la derecha visual con D frente a A').toBeGreaterThan(0);
  });

  it('sin puesto y sin modo de depuración, las órdenes directas no mueven vela ni rueda ni ancla', async () => {
    const a = actor(0, plan([1, 120, { steerDelta: 1, sailDelta: 1, anchorToggle: true }]));
    const sim = await setup([a]);
    run(sim, [a], 1, 120);
    const c = sim.getState().controls;
    expect(c.hoist).toBe(0);
    expect(c.rudderAngleRad).toBe(0);
    expect(c.anchor.phase).toBe('up');
  });

  it('con el modo de depuración activo, esas mismas órdenes directas sí mueven la vela y la rueda', async () => {
    const a = actor(0, plan([1, 120, { steerDelta: 1, sailDelta: 1 }]));
    const sim = await setup([a]);
    sim.setDebugDirectControl(true);
    run(sim, [a], 1, 120);
    const c = sim.getState().controls;
    expect(c.hoist).toBeCloseTo(1, 9);
    expect(c.rudderAngleRad).toBeGreaterThan(0);
  });
});
