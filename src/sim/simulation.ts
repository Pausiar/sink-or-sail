import { TUNING } from '../shared/tuning';
import { wrapAngle } from '../shared/math';
import { WAVE_SCALE } from '../shared/waves';
import type { PlayerId } from '../shared/types';
import { DT } from './core/clock';
import { EntityIds } from './core/entityIds';
import { EventBus } from './core/events';
import { type GameState, createInitialState, hashState } from './core/state';
import { DeckWorld } from './physics/deckWorld';
import { PhysicsWorld, initRapier } from './physics/physicsWorld';
import { ShipBody, type ShipSpawnOptions } from './physics/shipBody';
import { waterHeightWorld } from './physics/waterQuery';
import { emptyInputFrame, type PlayerInputFrame } from './players/inputFrame';
import type { PlayerSlot } from './players/playerSlot';
import type { AnchorEvent } from './ship/anchor';
import { ShipSystem, type ShipControlsState } from './ship/shipSystem';
import { PlayerSystem, localGravity } from './player/playerSystem';
import { stepStations } from './player/interaction';

/** Estado de la simulación: el estado de juego más los campos de sistemas de prueba y la meteorología. */
export interface SimulationState extends GameState {
  /** Ángulo del sistema de prueba "spinner" (rad, en [-PI,PI)). */
  spinAngle: number;
  /** Multiplicador de amplitud de olas (WAVE_SCALE.clear por defecto). */
  waveScale: number;
  /** Dirección del viento base de las olas (rad, sobre (x, z)). */
  windDir: number;
  /** Viento, vela, timón, ancla y navegación del barco (M3.5). */
  controls: ShipControlsState;
}

/** Sistema de prueba: gira el ángulo del spinner a velocidad constante. */
function spinnerSystem(state: SimulationState, dt: number): void {
  state.spinAngle = wrapAngle(state.spinAngle + TUNING.spinnerSpeedRadPerS * dt);
}

/** Simulación determinista del juego. Sin fuentes de azar ni de reloj, ni DOM. */
export class Simulation {
  private readonly state: SimulationState;
  private readonly physics: PhysicsWorld;
  /** Mundo de cubierta (coordenadas locales del barco, M4.1) y sistema de jugadores a pie (M4.2). */
  private readonly deck: DeckWorld;
  private readonly playerSystem: PlayerSystem;
  private readonly bus = new EventBus<AnchorEvent>();
  private readonly shipSystem: ShipSystem;
  private ship: ShipBody | null = null;
  private readonly slots = new Map<PlayerId, PlayerSlot>();
  readonly entityIds = new EntityIds();

  private constructor(seed: number) {
    this.shipSystem = new ShipSystem(seed, this.bus);
    this.state = {
      ...createInitialState(seed),
      spinAngle: 0,
      waveScale: WAVE_SCALE.clear,
      windDir: 0,
      controls: this.shipSystem.snapshot(null),
    };
    this.physics = new PhysicsWorld();
    this.deck = DeckWorld.create();
    this.playerSystem = new PlayerSystem(this.deck);
  }

  /** Fija la meteorología de las olas (multiplicador de amplitud y dirección del viento, rad). */
  setWeather(waveScale: number, windDir: number): void {
    if (!(waveScale >= 0) || !Number.isFinite(windDir)) throw new Error('setWeather: valores no válidos');
    this.state.waveScale = waveScale;
    this.state.windDir = windDir;
  }

  /** Fija el viento del barco (solo pruebas): dirRad hacia donde sopla (rad, sobre (x, z)), speed en m/s. */
  setWind(dirRad: number, speed: number): void {
    this.shipSystem.setWind(dirRad, speed);
    this.state.controls = this.shipSystem.snapshot(this.state.ship);
  }

  /** Añade carga en kg al barco (agua en bodega). Requiere que el barco exista. */
  addMassKg(kg: number): void {
    if (!this.ship) throw new Error('addMassKg: el barco no existe');
    this.ship.setExtraMassKg(kg);
  }

  /** Crea una simulación para `seed`. Inicializa Rapier la primera vez que se llama. */
  static async create(seed: number): Promise<Simulation> {
    await initRapier();
    return new Simulation(seed);
  }

  /** Registra un jugador y lo coloca en cubierta (M4.2). */
  addPlayer(slot: PlayerSlot): void {
    if (this.slots.has(slot.id)) {
      throw new Error(`addPlayer: el jugador ${slot.id} ya existe`);
    }
    this.slots.set(slot.id, slot);
    this.state.players.push(this.playerSystem.spawnOnDeck(slot.id));
  }

  /** Crea el barco en el mundo físico (una vez) y publica su pose en el estado. */
  spawnShip(options: ShipSpawnOptions = {}): void {
    if (this.ship) {
      throw new Error('spawnShip: el barco ya existe');
    }
    this.ship = ShipBody.create(this.physics, options);
    this.state.ship = this.ship.pose();
    this.state.controls = this.shipSystem.snapshot(this.state.ship);
  }

  /**
   * Avanza un tick. Orden (PLAN.md §1.3): viento, hidrostática (boyancia y arrastre), controles del barco
   * (vela, timón, ancla), paso físico y publicación del estado.
   */
  step(inputs: Map<PlayerId, PlayerInputFrame>): void {
    this.state.tick += 1;
    this.state.timeS = this.state.tick * DT;
    spinnerSystem(this.state, DT);
    this.shipSystem.advanceWind(DT);
    // Puestos (M4.4): el timón y el cabrestante dan órdenes al barco según quién los ocupa.
    const orders = stepStations(this.state.players, inputs);
    if (this.ship) {
      const env = { timeS: this.state.timeS, waveScale: this.state.waveScale, windDir: this.state.windDir };
      this.ship.applyHydrodynamics((x, z) => waterHeightWorld(env, x, z));
      const frames = [...inputs.values(), ...orders.map((o) => ({ ...emptyInputFrame(), ...o }))];
      const forces = this.shipSystem.step(DT, frames, this.ship.pose());
      this.ship.applyControlForces(forces);
    }
    this.physics.step();
    if (this.ship) this.state.ship = this.ship.pose();
    this.state.controls = this.shipSystem.snapshot(this.state.ship);
    // Jugadores a pie: la gravedad local sale de la orientación del barco ya integrada en este tick.
    const gravity = localGravity(this.state.ship?.quat ?? null);
    for (const p of this.state.players) {
      this.playerSystem.step(p, inputs.get(p.id) ?? emptyInputFrame(), gravity);
    }
  }

  /** Eventos emitidos desde la última llamada (p. ej. AnchorDropped, ShipJolt). */
  drainEvents(): AnchorEvent[] {
    return this.bus.drain();
  }

  /** Estado actual (referencia viva, no una copia). */
  getState(): SimulationState {
    return this.state;
  }

  /** Hash determinista del estado completo (incluye la semilla). */
  hash(): number {
    return hashState(this.state);
  }
}
