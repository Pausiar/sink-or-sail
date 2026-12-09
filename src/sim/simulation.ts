import { TUNING } from '../shared/tuning';
import { wrapAngle } from '../shared/math';
import type { PlayerId } from '../shared/types';
import { DT } from './core/clock';
import { EntityIds } from './core/entityIds';
import { type GameState, createInitialState, hashState } from './core/state';
import { PhysicsWorld, initRapier } from './physics/physicsWorld';
import { ShipBody } from './physics/shipBody';
import type { PlayerInputFrame } from './players/inputFrame';
import type { PlayerSlot } from './players/playerSlot';

/** Estado de la simulación: el estado de juego más los campos de sistemas de prueba. */
export interface SimulationState extends GameState {
  /** Ángulo del sistema de prueba "spinner" (rad, en [-PI,PI)). */
  spinAngle: number;
}

/** Sistema de prueba: gira el ángulo del spinner a velocidad constante. */
function spinnerSystem(state: SimulationState, dt: number): void {
  state.spinAngle = wrapAngle(state.spinAngle + TUNING.spinnerSpeedRadPerS * dt);
}

/** Simulación determinista del juego. Sin fuentes de azar ni de reloj, ni DOM. */
export class Simulation {
  private readonly state: SimulationState;
  private readonly physics: PhysicsWorld;
  private ship: ShipBody | null = null;
  private readonly slots = new Map<PlayerId, PlayerSlot>();
  readonly entityIds = new EntityIds();

  private constructor(seed: number) {
    this.state = { ...createInitialState(seed), spinAngle: 0 };
    this.physics = new PhysicsWorld();
  }

  /** Crea una simulación para `seed`. Inicializa Rapier la primera vez que se llama. */
  static async create(seed: number): Promise<Simulation> {
    await initRapier();
    return new Simulation(seed);
  }

  /** Registra un jugador. Los sistemas de jugador llegarán en hitos posteriores. */
  addPlayer(slot: PlayerSlot): void {
    if (this.slots.has(slot.id)) {
      throw new Error(`addPlayer: el jugador ${slot.id} ya existe`);
    }
    this.slots.set(slot.id, slot);
    this.state.players.push({ id: slot.id });
  }

  /** Crea el barco en el mundo físico (una vez) y publica su pose en el estado. */
  spawnShip(): void {
    if (this.ship) {
      throw new Error('spawnShip: el barco ya existe');
    }
    this.ship = ShipBody.create(this.physics);
    this.state.ship = this.ship.pose();
  }

  /** Avanza un tick. `inputs` se recibe ya; los sistemas que la usan llegan en hitos posteriores. */
  step(inputs: Map<PlayerId, PlayerInputFrame>): void {
    void inputs;
    this.state.tick += 1;
    this.state.timeS = this.state.tick * DT;
    spinnerSystem(this.state, DT);
    this.physics.step();
    if (this.ship) this.state.ship = this.ship.pose();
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
