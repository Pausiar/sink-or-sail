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
import { PlayerSystem, localGravity, type PlacePose, type SeaContext } from './player/playerSystem';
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
  /**
   * Modo de depuración: si está activo, la vela, el timón y el ancla también reciben órdenes directas de cualquier
   * jugador (teclas R/F/X y flechas, tests). Desactivado por defecto: solo manda quien ocupa el puesto (PLAN.md M4.4).
   */
  private debugDirectControl = false;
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
    this.playerSystem = new PlayerSystem(this.deck, this.physics);
  }

  /** Fija la meteorología de las olas (multiplicador de amplitud y dirección del viento, rad). */
  setWeather(waveScale: number, windDir: number): void {
    if (!(waveScale >= 0) || !Number.isFinite(windDir)) throw new Error('setWeather: valores no válidos');
    this.state.waveScale = waveScale;
    this.state.windDir = windDir;
  }

  /** Activa o desactiva el modo de depuración de órdenes directas al barco (ver `debugDirectControl`). */
  setDebugDirectControl(on: boolean): void {
    this.debugDirectControl = on;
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

  /** Coloca a un jugador en una pose (solo pruebas y capturas, M4.6). Ver `PlayerSystem.place`. */
  placePlayer(id: PlayerId, pose: PlacePose): void {
    const p = this.state.players.find((q) => q.id === id);
    if (!p) throw new Error(`placePlayer: no hay jugador ${id}`);
    this.playerSystem.place(p, pose);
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
    const env = { timeS: this.state.timeS, waveScale: this.state.waveScale, windDir: this.state.windDir };
    if (this.ship) {
      this.ship.applyHydrodynamics((x, z) => waterHeightWorld(env, x, z));
      // Sin modo de depuración, las entradas directas no llegan al barco: solo mandan los puestos.
      const direct = this.debugDirectControl ? [...inputs.values()] : [];
      const frames = [...direct, ...orders.map((o) => ({ ...emptyInputFrame(), ...o }))];
      const forces = this.shipSystem.step(DT, frames, this.ship.pose());
      this.ship.applyControlForces(forces);
    }
    this.physics.step();
    if (this.ship) this.state.ship = this.ship.pose();
    this.state.controls = this.shipSystem.snapshot(this.state.ship);
    // Jugadores a pie: la gravedad local sale de la orientación del barco ya integrada en este tick.
    // El mar (M4.5) se consulta con el mismo estado de agua que usa el barco.
    const gravity = localGravity(this.state.ship?.quat ?? null);
    const sea: SeaContext = {
      ship: this.state.ship,
      waterY: (x, z) => waterHeightWorld(env, x, z),
      pointVelocity: (w) => {
        if (!this.ship) throw new Error('step: no hay barco para la velocidad en un punto');
        const v = this.ship.body.velocityAtPoint(w);
        return { x: v.x, y: v.y, z: v.z };
      },
    };
    for (const p of this.state.players) {
      this.playerSystem.step(p, inputs.get(p.id) ?? emptyInputFrame(), gravity, sea);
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
