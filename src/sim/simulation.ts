import { TUNING } from '../shared/tuning';
import { wrapAngle } from '../shared/math';
import { WAVE_SCALE } from '../shared/waves';
import type { PlayerId } from '../shared/types';
import { DT } from './core/clock';
import { EntityIds } from './core/entityIds';
import { EventBus, type CombatEvent, type HullEvent, type RuleEvent } from './core/events';
import { type GameState, type PlayerState, createInitialState, hashState } from './core/state';
import type { ShipContactEvent } from './core/events';
import { applyShipContacts } from './ship/hull';
import { floodMassKg, stepFlooding } from './ship/flooding';
import { floorLevelAt } from './items/pickups';
import { aimedHole, stepRepair } from './ship/repair';
import { evaluateRules } from './director/rules';
import { Weather } from './world/weather';
import { DeckWorld } from './physics/deckWorld';
import { PhysicsWorld, initRapier } from './physics/physicsWorld';
import { ShipBody, type ShipSpawnOptions } from './physics/shipBody';
import { waterHeightWorld } from './physics/waterQuery';
import { emptyInputFrame, type PlayerInputFrame } from './players/inputFrame';
import type { PlayerSlot } from './players/playerSlot';
import type { AnchorEvent } from './ship/anchor';
import { ShipSystem, type ShipControlsState } from './ship/shipSystem';
import { PlayerSystem, localGravity, type PlacePose, type SeaContext } from './player/playerSystem';
import { DECK_INTERACTABLES, stepStations } from './player/interaction';
import { stepInstrument, applyNoise, listenPlayers } from './items/instruments';
import { stepCosmetics } from './items/cosmetics';
import { litRadiusM, markedIslands, shipStatsFor, stepBilgePump, stepInstall, stepMagicBox, takePlankBox, baseShipStats, type ShipStats } from './items/upgrades';
import {
  createIslandLoot,
  restingWorldItem,
  stepPlayerItems,
  stepWorldItems,
  stepWorldObjects,
  transferObjectsToDeck,
  type Surface,
} from './items/pickups';
import { popChestContents, stepChestOpening } from './items/chests';
import { stepConsumables } from './items/consumables';
import { Rng, RngStreams } from './core/rng';
import { buildIslandField, sampleIslandHeight, type IslandField } from './world/islands';
import type { ItemDefId } from './items/itemDefs';
import { SHIP_SHAPE } from './ship/shipShape';
import { courseToPortRad, generateWorld, type WorldSpec } from './world/worldGen';
import { WorldColliders, shipMotion } from './world/worldPhysics';
import { MeleeSystem, type MeleeTarget } from './combat/melee';
import { weaponStats, type WeaponStats } from './combat/weapons';
import { applyDamage, registerWeaponHit } from './combat/damage';
import { spawnDebris, stepDebris } from './combat/debris';
import { createDummy, dummyCenter, kickDummy, stepDummy } from './items/dummy';
import { spawnBones } from './combat/debris';
import { buildNavGrid, nearestWalkable, NavBudget, type NavGrid } from './enemies/islandNav';
import { awakeEnemies, createEnemies } from './enemies/spawner';
import { hitEnemy, makeEnemy, type Enemy, type EnemyCtx } from './enemies/enemyCommon';
import { Director } from './director/director';
import { applyDirectorEvents, damageThreat, sharkTargets, stepThreats, tentacleTargets, type ThreatDeps } from './director/seaThreats';
import { stepSnake } from './enemies/snake';
import { stepLure, stepSkeleton } from './enemies/skeleton';
import { hurtPlayer, stepHealth } from './player/health';
import { handItem } from './player/inventory';
import { ITEM_DEFS } from './items/itemDefs';

/** Evento que sale de la simulación por `drainEvents` (PLAN.md §1.4). */
export type SimEvent = AnchorEvent | ShipContactEvent | HullEvent | RuleEvent | CombatEvent;

/** Cuaternión (x, y, z, w) de una rotación alrededor de +Y (rumbo). */
function yawQuat(yawRad: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yawRad / 2), z: 0, w: Math.cos(yawRad / 2) };
}

/** Producto de cuaterniones a ⊗ b (aplica b primero, en marco local). */
function quatMul(
  a: { x: number; y: number; z: number; w: number },
  b: { x: number; y: number; z: number; w: number },
): { x: number; y: number; z: number; w: number } {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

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
  /** Contactos del casco con el mundo fijo (PLAN.md M5.3). Sin daño todavía. */
  private readonly contactBus = new EventBus<ShipContactEvent>();
  /** Daño del casco por choque: colisión, agujeros y estructura (PLAN.md M6.1). */
  private readonly hullBus = new EventBus<HullEvent>();
  /** Victoria y derrota (PLAN.md M6.5). */
  private readonly ruleBus = new EventBus<RuleEvent>();
  /**
   * Calendario de tormentas para la inundación (M6.2). Es el mismo que el de `ShipSystem` (misma semilla y
   * stream); se guarda aquí porque `ShipSystem` no expone sus tormentas.
   */
  private readonly stormCalendar: Weather;
  private readonly shipSystem: ShipSystem;
  /** Mundo de la semilla (islas, rocas, puerto) y sus colisores Rapier (PLAN.md M5.3). */
  private readonly worldSpec: WorldSpec;
  private readonly worldColliders: WorldColliders;
  /** Relieve de cada isla (M7.2) y stream 'loot' de la semilla (M7.2 y M7.3: tiradas de botín y de cofres). */
  private readonly islandFields: IslandField[];
  private readonly lootRng: Rng;
  /** Stream del ruido de instrumentos (M11.1): decisiones de baile y sueño. */
  private readonly noiseRng: Rng;
  /** Golpes cuerpo a cuerpo (M8.1), su stream 'combat' (M8.2: aturdir) y el bus de sus eventos (MeleeHit). */
  private readonly melee = new MeleeSystem();
  private readonly combatRng: Rng;
  /** Enemigos (M9): stream 'enemies' (recomposición del esqueleto), presupuesto de A* por tick y rejillas por isla. */
  private readonly enemyRng: Rng;
  /** Director (PLAN.md M10.1): kraken, ritmo de tiburones y tormentas; y los callbacks de las amenazas (M10.2–M10.3). */
  private readonly director: Director;
  private readonly threatDeps: ThreatDeps;
  private readonly navBudget = new NavBudget();
  private readonly navGrids: NavGrid[];
  private readonly combatBus = new EventBus<CombatEvent>();
  private ship: ShipBody | null = null;
  private readonly slots = new Map<PlayerId, PlayerSlot>();
  /**
   * Modo de depuración: si está activo, la vela, el timón y el ancla también reciben órdenes directas de cualquier
   * jugador (teclas R/F/X y flechas, tests). Desactivado por defecto: solo manda quien ocupa el puesto (PLAN.md M4.4).
   */
  private debugDirectControl = false;
  /** true tras `dispose()`: la sim ya no tiene mundos Rapier y no puede usarse. */
  private disposed = false;
  readonly entityIds = new EntityIds();

  private constructor(seed: number) {
    const worldSpec = generateWorld(seed);
    const course = courseToPortRad(worldSpec);
    this.director = Director.create(seed);
    const stormAvoid = this.director.stormAvoidWindow();
    this.shipSystem = new ShipSystem(seed, this.bus, course, stormAvoid);
    this.stormCalendar = Weather.create(seed, { courseToPortRad: course, stormAvoid });
    this.state = {
      ...createInitialState(seed),
      spinAngle: 0,
      waveScale: WAVE_SCALE.clear,
      windDir: 0,
      controls: this.shipSystem.snapshot(null),
    };
    this.physics = new PhysicsWorld();
    this.worldSpec = worldSpec;
    // Botín de isla (M7.2): objetos y cofres al empezar, con el stream 'loot' y el relieve exacto de cada isla.
    this.islandFields = worldSpec.islands.map((isl) => buildIslandField(isl));
    this.lootRng = new RngStreams(seed).stream('loot');
    this.noiseRng = new RngStreams(seed).stream('noise');
    const loot = createIslandLoot(worldSpec, this.islandFields, this.lootRng, () => this.entityIds.create());
    this.state.worldObjects.push(...loot.objects);
    this.state.chests.push(...loot.chests);
    // Saco de práctica en cubierta (M8.3): se crea después del botín para no cambiar los ids de la semilla.
    this.state.dummy = createDummy(this.entityIds.create());
    this.combatRng = new RngStreams(seed).stream('combat');
    this.enemyRng = new RngStreams(seed).stream('enemies');
    this.threatDeps = {
      sharkRng: new RngStreams(seed).stream('shark'),
      krakenRng: new RngStreams(seed).stream('kraken'),
      newId: () => this.entityIds.create(),
      islands: worldSpec.islands.map((i) => ({ x: i.x, z: i.z, r: i.r })),
      waterY: (x, z) => waterHeightWorld(this.seaEnv(), x, z),
      emitCombat: (e) => this.combatBus.emit(e),
      emitHull: (e) => this.hullBus.emit(e),
      bite: (p, dmg) => this.hurt(p, 'shark', dmg),
      mods: () => this.shipStats(),
    };
    // Enemigos (M9.4): uno por spawn de cada isla, dormidos hasta que un jugador se acerca. Rejillas de navegación por isla.
    this.navGrids = this.islandFields.map((f) => buildNavGrid(f));
    this.state.enemies = createEnemies(worldSpec, this.islandFields, (i) => this.navGrids[i]!, () => this.entityIds.create());
    this.worldColliders = new WorldColliders(this.physics, this.worldSpec);
    this.deck = DeckWorld.create();
    this.playerSystem = new PlayerSystem(this.deck, this.physics);
  }

  /** Mundo de la semilla: salida, puerto, islas, rocas y arrecife (PLAN.md M5.1). Referencia viva. */
  getWorldSpec(): WorldSpec {
    return this.worldSpec;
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
    this.assertAlive('addPlayer');
    if (this.slots.has(slot.id)) {
      throw new Error(`addPlayer: el jugador ${slot.id} ya existe`);
    }
    this.slots.set(slot.id, slot);
    this.state.players.push(this.playerSystem.spawnOnDeck(slot.id));
  }

  /**
   * Pone un objeto en reposo en (x, z) del barco, en cubierta o en el suelo de la bodega (M6.3). Lo usan las pruebas
   * y, más adelante, la generación de botín (M7). Devuelve su id.
   */
  placeItem(defId: ItemDefId, x: number, z: number, level: 'deck' | 'hold'): number {
    this.assertAlive('placeItem');
    const floorY = level === 'hold' ? SHIP_SHAPE.hold.floorY : SHIP_SHAPE.deckY;
    const id = this.entityIds.create();
    this.state.items.push(restingWorldItem(id, { defId, liters: 0 }, x, z, floorY));
    return id;
  }

  /** Coloca a un jugador en una pose (solo pruebas y capturas, M4.6). Ver `PlayerSystem.place`. */
  placePlayer(id: PlayerId, pose: PlacePose): void {
    this.assertAlive('placePlayer');
    const p = this.state.players.find((q) => q.id === id);
    if (!p) throw new Error(`placePlayer: no hay jugador ${id}`);
    this.playerSystem.place(p, pose);
  }

  /**
   * Crea el barco en el mundo físico (una vez) y publica su pose en el estado. Sale de la salida del WorldSpec
   * con la proa hacia el puerto (PLAN.md M5.3); `options` solo fija calado (`keelYM`) y escora (`rollRad`).
   */
  spawnShip(options: ShipSpawnOptions = {}): void {
    this.assertAlive('spawnShip');
    if (this.ship) {
      throw new Error('spawnShip: el barco ya existe');
    }
    this.ship = ShipBody.create(this.physics, options);
    const { start, port } = this.worldSpec;
    const heading = Math.atan2(port.x - start.x, port.z - start.z);
    const roll = options.rollRad ?? 0;
    const rollQ = { x: 0, y: 0, z: Math.sin(roll / 2), w: Math.cos(roll / 2) };
    this.ship.body.setTranslation({ x: start.x, y: options.keelYM ?? TUNING.ship.spawnKeelY, z: start.z }, true);
    this.ship.body.setRotation(quatMul(yawQuat(heading), rollQ), true);
    this.worldColliders.registerShip(this.ship.body);
    this.state.ship = this.ship.pose();
    this.state.controls = this.shipSystem.snapshot(this.state.ship);
  }

  /**
   * Solo pruebas: coloca el barco en (x, z) con rumbo `yawRad` (0 = +Z) y velocidad `speedMs` hacia proa.
   * Mantiene la altura y deja la escora a cero.
   */
  placeShipForTest(x: number, z: number, yawRad: number, speedMs: number): void {
    this.assertAlive('placeShipForTest');
    if (!this.ship) throw new Error('placeShipForTest: el barco no existe');
    const body = this.ship.body;
    const y = this.ship.pose().pos.y;
    body.setRotation(yawQuat(yawRad), true);
    body.setTranslation({ x, y, z }, true);
    body.setLinvel({ x: speedMs * Math.sin(yawRad), y: 0, z: speedMs * Math.cos(yawRad) }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.state.ship = this.ship.pose();
  }

  /**
   * Avanza un tick. Orden (PLAN.md §1.3): viento, hidrostática (boyancia y arrastre), controles del barco
   * (vela, timón, ancla), paso físico y publicación del estado.
   */
  step(rawInputs: Map<PlayerId, PlayerInputFrame>): void {
    this.assertAlive('step');
    // Con la partida terminada la sim sigue (barco, agua, cinemática) pero ignora las órdenes de los jugadores (M6.5).
    const live = this.state.phase === 'playing' ? rawInputs : new Map<PlayerId, PlayerInputFrame>();
    // Un jugador en K.O. no recibe órdenes (M9.4).
    const inputs = new Map(live);
    for (const p of this.state.players) if (p.koS > 0) inputs.set(p.id, emptyInputFrame());
    this.state.tick += 1;
    this.state.timeS = this.state.tick * DT;
    spinnerSystem(this.state, DT);
    // Tormenta del calendario (M10.1): viento de tormenta y olas ×waveScale mientras dura.
    const storm = this.stormCalendar.stormAt(this.state.timeS);
    this.shipSystem.setStormWind(storm ? storm.windSpeed : null);
    this.shipSystem.advanceWind(DT);
    // Agua de la bodega antes de los objetos y el achique: si cambia, la masa del barco se actualiza (M6.4).
    const floodBefore = this.state.hull.floodL;
    // Objetos (M6.3): los sueltos caen con la gravedad local del barco; cada jugador usa sus teclas de objeto.
    stepWorldItems(this.state.items, localGravity(this.state.ship?.quat ?? null));
    const hull = this.state.hull;
    for (const p of this.state.players) {
      stepPlayerItems(p, inputs.get(p.id) ?? emptyInputFrame(), this.state.items, () => this.entityIds.create(), {
        aimsHole: aimedHole(p, hull) !== null,
        // Un cubo lleno que se suelta o lanza en la bodega devuelve su agua (M6.4).
        spill: (liters, level) => {
          if (level === 'hold') hull.floodL += liters;
        },
        // A pie en una isla o en el mar: coger, soltar y lanzar objetos del mundo (M7.4).
        worldObjects: this.state.worldObjects,
        chests: this.state.chests,
        takePlanks: (n) => takePlankBox(this.state, n),
      });
    }
    // Cofres y consumibles a pie (M7.3): E abre un cofre y el clic derecho usa banana, ron o kit. El contenido de un
    // cofre abierto sale con impulsos del stream 'loot'. Después, los objetos sueltos del mundo caen o se posan.
    for (const p of this.state.players) {
      const f = inputs.get(p.id) ?? emptyInputFrame();
      const opened = stepChestOpening(p, f, this.state.chests);
      if (opened) this.state.worldObjects.push(...popChestContents(opened, this.lootRng, () => this.entityIds.create()));
      stepConsumables(p, f, hull);
      // Instrumentos (M11.1): tocar emite NoiseEmitted y los suscriptores actúan en el mismo paso.
      const note = stepInstrument(p, f, DT);
      if (note) {
        this.combatBus.emit(note);
        applyNoise(note.instrument, { x: note.x, z: note.z, radiusM: note.radiusM }, { enemies: this.state.enemies, sharks: this.state.sharks }, this.noiseRng);
        listenPlayers({ ...note, seq: 0 }, this.state.players.map((q) => q.id));
      }
      // Mejoras (M11.2): E sostenido sobre el punto de montaje instala la mejora de la mano.
      const mount = DECK_INTERACTABLES.find((it) => it.id === 'upgradeMount');
      const atMount = mount !== undefined && p.frame === 'deck' && Math.hypot(p.localPos.x - mount.pos.x, p.localPos.z - mount.pos.z) <= mount.radiusM;
      const installedId = stepInstall(p, f, this.state.installedUpgrades, atMount);
      if (installedId) this.combatBus.emit({ type: 'UpgradeInstalled', playerId: p.id, upgrade: installedId });
      // Bomba de achique (M11.2): con la mejora y E junto a la bomba en la bodega, saca agua de la bodega.
      const pump = DECK_INTERACTABLES.find((it) => it.id === 'bilgePump');
      const atPump =
        pump !== undefined &&
        p.frame === 'deck' &&
        floorLevelAt(p.localPos.y) === SHIP_SHAPE.hold.floorY &&
        Math.hypot(p.localPos.x - pump.pos.x, p.localPos.z - pump.pos.z) <= pump.radiusM;
      hull.floodL -= stepBilgePump(p, f, hull.floodL, this.state.installedUpgrades, this.shipStats().bailLps, atPump, DT);
      // Espejo (M11.3): equipar o quitar cosméticos según la ranura que pida el selector del cliente.
      const mirror = DECK_INTERACTABLES.find((it) => it.id === 'mirror');
      const atMirror =
        mirror !== undefined &&
        p.frame === 'deck' &&
        floorLevelAt(p.localPos.y) === SHIP_SHAPE.hold.floorY &&
        Math.hypot(p.localPos.x - mirror.pos.x, p.localPos.z - mirror.pos.z) <= mirror.radiusM;
      const change = stepCosmetics(p, f, atMirror);
      if (change) this.combatBus.emit(change);
    }
    // Caja mágica (M11.2): repone tablas con el tiempo de la sim (sin mejora no hace nada).
    stepMagicBox(this.state, this.shipStats(), DT);
    const windX = Math.cos(this.state.windDir) * TUNING.loot.driftMs;
    const windZ = Math.sin(this.state.windDir) * TUNING.loot.driftMs;
    stepWorldObjects(this.state.worldObjects, TUNING.gravityY, (x, z) => this.surfaceAt(x, z), { x: windX, y: 0, z: windZ });
    // Puestos (M4.4): el timón y el cabrestante dan órdenes al barco según quién los ocupa.
    const orders = stepStations(this.state.players, inputs);
    // Parche y cubo (M6.4): mantener E, con el progreso del jugador y su inventario.
    for (const p of this.state.players) {
      for (const e of stepRepair(p, inputs.get(p.id) ?? emptyInputFrame(), hull)) this.hullBus.emit(e);
    }
    if (this.ship && hull.floodL !== floodBefore) this.ship.setExtraMassKg(floodMassKg(hull.floodL));
    const env = this.seaEnv();
    if (this.ship) {
      this.ship.applyHydrodynamics((x, z) => waterHeightWorld(env, x, z));
      // Sin modo de depuración, las entradas directas no llegan al barco: solo mandan los puestos.
      const direct = this.debugDirectControl ? [...inputs.values()] : [];
      const frames = [...direct, ...orders.map((o) => ({ ...emptyInputFrame(), ...o }))];
      const forces = this.shipSystem.step(DT, frames, this.ship.pose(), this.shipStats());
      this.ship.applyControlForces(forces);
    }
    // Movimiento previo al paso: la velocidad de impacto de los contactos sale de aquí (PLAN.md M5.3).
    const preStep = this.ship ? shipMotion(this.ship.body) : null;
    this.physics.step();
    if (this.ship && preStep) {
      const contacts = this.worldColliders.collectShipContacts(preStep);
      for (const c of contacts) {
        this.contactBus.emit({ type: 'ShipContact', ...c });
      }
      this.state.ship = this.ship.pose();
      // Daño por choque (M6.1): agujeros y estructura, con la pose ya integrada en este tick.
      for (const e of applyShipContacts(this.state.hull, contacts, this.state.ship, this.state.timeS, this.shipStats())) {
        this.hullBus.emit(e);
      }
    }
    // Inundación (M6.2): la entrada de agua usa la altura real del mar en cada ranura. La masa del agua
    // se aplica desde el siguiente paso físico.
    if (this.ship && this.state.ship) {
      const storm = this.stormCalendar.stormAt(this.state.timeS) !== null;
      const flood = stepFlooding(
        this.state.hull,
        this.state.ship,
        (x, z) => waterHeightWorld(env, x, z),
        storm,
        this.state.timeS,
        DT,
      );
      if (flood.changed) this.ship.setExtraMassKg(flood.massKg);
    }
    // Objetos del mar que caen en el volumen de cubierta pasan al mundo del barco (M7.4), con la pose ya integrada.
    if (this.state.ship) transferObjectsToDeck(this.state.worldObjects, this.state.items, this.state.ship, SHIP_SHAPE.deckY);
    // Reglas (M6.5): victoria o derrota con la pose, el casco y el agua ya integrados en este tick.
    for (const e of evaluateRules(this.state, this.worldSpec.port)) this.ruleBus.emit(e);
    this.state.controls = this.shipSystem.snapshot(this.state.ship);
    // Jugadores a pie: la gravedad local sale de la orientación del barco ya integrada en este tick.
    // El mar (M4.5) se consulta con el mismo estado de agua que usa el barco.
    const gravity = localGravity(this.state.ship?.quat ?? null);
    const sea: SeaContext = {
      ship: this.state.ship,
      waterY: (x, z) => waterHeightWorld(env, x, z),
      // Lecho de las islas cercanas (M9.6): el nado no hunde los pies bajo un lomo de arena.
      floorY: (x, z) => {
        let h = -Infinity;
        for (const f of this.islandFields) if (Math.hypot(x - f.x, z - f.z) < f.r + 8) h = Math.max(h, sampleIslandHeight(f, x, z));
        return h;
      },
      pointVelocity: (w) => {
        if (!this.ship) throw new Error('step: no hay barco para la velocidad en un punto');
        const v = this.ship.body.velocityAtPoint(w);
        return { x: v.x, y: v.y, z: v.z };
      },
    };
    for (const p of this.state.players) {
      this.playerSystem.step(p, inputs.get(p.id) ?? emptyInputFrame(), gravity, sea);
    }
    this.stepCombat(inputs);
  }

  /**
   * Solo pruebas y capturas (M9.5): crea un enemigo `kind` a `distM` delante del jugador `playerId`, que debe estar a
   * pie en el mundo y dentro de una isla. Devuelve su id.
   */
  spawnEnemyNearPlayer(kind: 'serpent' | 'skeleton', playerId: PlayerId, distM: number): number {
    this.assertAlive('spawnEnemyNearPlayer');
    const p = this.state.players.find((q) => q.id === playerId);
    if (!p || p.frame !== 'world') throw new Error('spawnEnemyNearPlayer: el jugador debe estar a pie en el mundo');
    const idx = this.islandFields.findIndex((f) => Math.hypot(p.worldPos.x - f.x, p.worldPos.z - f.z) <= f.r);
    if (idx < 0) throw new Error('spawnEnemyNearPlayer: el jugador no está en una isla');
    const field = this.islandFields[idx]!;
    const tx = p.worldPos.x + Math.sin(p.yaw) * distM;
    const tz = p.worldPos.z + Math.cos(p.yaw) * distM;
    const home = nearestWalkable(this.navGrids[idx]!, tx, tz);
    if (!home) throw new Error('spawnEnemyNearPlayer: sin punto transitable');
    const hp = kind === 'serpent' ? TUNING.enemies.serpent.hp : TUNING.enemies.skeleton.hp;
    const e = makeEnemy(this.entityIds.create(), kind, idx, home, hp, (x, z) => sampleIslandHeight(field, x, z));
    this.state.enemies.push(e);
    return e.id;
  }

  /** Combate (M8.1–M8.3): golpes del jugador con su arma o puños, daño, empuje, desgaste y restos; luego el saco y los restos avanzan. */
  private stepCombat(inputs: Map<PlayerId, PlayerInputFrame>): void {
    for (const p of this.state.players) {
      if (p.koS > 0) continue;
      const input = inputs.get(p.id) ?? emptyInputFrame();
      const held = handItem(p.inventory);
      const isWeapon = held !== null && ITEM_DEFS[held.defId].type === 'weapon';
      const weapon = weaponStats(isWeapon && held ? held.defId : 'fists');
      for (const h of this.melee.step(p, input, weapon, this.meleeTargets(p))) {
        this.applyHit(p, isWeapon, weapon, h);
      }
    }
    if (this.state.dummy) stepDummy(this.state.dummy, DT);
    stepDebris(this.state.debris, (frame) => (frame === 'deck' ? SHIP_SHAPE.deckY : 0), DT);
    applyDirectorEvents(this.state, this.director.advanceTo(this.state.timeS), this.threatDeps);
    stepThreats(this.state, DT, this.threatDeps);
    this.stepEnemies();
  }

  /** Enemigos despiertos (M9): sus pasos, mordiscos y golpes al jugador; y la salud de cada jugador (M9.4). */
  private stepEnemies(): void {
    const targets = this.state.players.filter((p) => p.frame === 'world' && p.koS <= 0);
    this.navBudget.reset();
    const awake = awakeEnemies(this.state.enemies, targets.map((p) => ({ x: p.worldPos.x, z: p.worldPos.z })));
    for (const e of awake) {
      const field = this.islandFields[e.islandIndex]!;
      const near = this.nearestTo(e, targets);
      const ctx: EnemyCtx = {
        dt: DT,
        grid: this.navGrids[e.islandIndex]!,
        budget: this.navBudget,
        player: near ? { x: near.worldPos.x, z: near.worldPos.z } : null,
        heightAt: (x, z) => sampleIslandHeight(field, x, z),
        // Atasco: el teletransporte invisible solo si ningún jugador está cerca (aproximación de "nadie mira").
        canTeleport: targets.every((p) => Math.hypot(p.worldPos.x - e.pos.x, p.worldPos.z - e.pos.z) > TUNING.enemies.teleportUnseenM),
      };
      if (e.kind === 'serpent') {
        if (stepSnake(e, ctx).bite && near) this.hurt(near, 'serpent', TUNING.enemies.serpent.biteDmg);
      } else if (!stepLure(e, ctx)) {
        const r = stepSkeleton(e, ctx);
        if (r.strike && near) this.hurt(near, 'skeleton', TUNING.enemies.skeleton.hitDmg);
      }
    }
    for (const p of this.state.players) {
      if (stepHealth(p, DT).respawn) this.respawn(p);
    }
  }

  /** Jugador en el mundo más cercano a un enemigo, o null. */
  private nearestTo(e: Enemy, players: readonly PlayerState[]): PlayerState | null {
    let best: PlayerState | null = null;
    let bestD = Infinity;
    for (const p of players) {
      const d = Math.hypot(p.worldPos.x - e.pos.x, p.worldPos.z - e.pos.z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /** Daño de un enemigo al jugador: evento PlayerHit y, si cae, PlayerKo y el objeto de la mano queda en el sitio. */
  private hurt(p: PlayerState, enemyKind: 'serpent' | 'skeleton' | 'shark', dmg: number): void {
    const r = hurtPlayer(p, dmg);
    if (r.dealt > 0) this.combatBus.emit({ type: 'PlayerHit', enemyKind, damage: r.dealt, health: p.health });
    if (!r.ko) return;
    const sel = p.inventory.selected;
    const held = p.inventory.slots[sel];
    if (held) {
      p.inventory.slots[sel] = null;
      if (p.frame === 'deck') {
        this.state.items.push(restingWorldItem(this.entityIds.create(), held, p.localPos.x, p.localPos.z, SHIP_SHAPE.deckY));
      } else {
        this.state.worldObjects.push({ id: this.entityIds.create(), item: held, pos: { ...p.worldPos }, vel: { x: 0, y: 0, z: 0 }, mode: 'air' });
      }
    }
    this.combatBus.emit({ type: 'PlayerKo' });
  }

  /** Reaparición en cubierta con `respawnHp` (M9.4). */
  private respawn(p: PlayerState): void {
    const s = TUNING.player.spawnLocal;
    this.playerSystem.place(p, { frame: 'deck', feet: { x: s.x, y: SHIP_SHAPE.deckY, z: s.z }, yaw: 0, pitch: 0 });
    p.health = TUNING.player.respawnHp;
    p.sinceHurtS = 0;
    p.koS = 0;
    this.combatBus.emit({ type: 'PlayerRespawn' });
  }

  /** Objetivos golpeables del marco del jugador: el saco en cubierta, o los objetos sueltos en el mar. */
  private meleeTargets(p: PlayerState): MeleeTarget[] {
    if (p.frame === 'deck') {
      const d = this.state.dummy;
      return [...(d ? [{ id: d.id, center: dummyCenter(d), radiusM: TUNING.combat.dummyRadiusM }] : []), ...tentacleTargets(this.state)];
    }
    const enemies = this.state.enemies
      .filter((e) => e.phase !== 'dead')
      .map((e) => ({ id: e.id, center: { x: e.pos.x, y: e.pos.y + TUNING.enemies.bodyCenterM, z: e.pos.z }, radiusM: TUNING.enemies.bodyRadiusM }));
    return [
      ...this.state.worldObjects.map((o) => ({
        id: o.id,
        center: { ...o.pos },
        radiusM: TUNING.combat.looseObjectRadiusM,
      })),
      ...enemies,
      ...sharkTargets(this.state, (x, z) => waterHeightWorld(this.seaEnv(), x, z)),
    ];
  }

  /** Entorno del mar en este instante: la altura de las olas sube ×waveScale de la tormenta mientras dura (M10.1). */
  private seaEnv(): { timeS: number; waveScale: number; windDir: number } {
    const storm = this.stormCalendar.stormAt(this.state.timeS);
    return { timeS: this.state.timeS, waveScale: this.state.waveScale * (storm ? storm.waveScale : 1), windDir: this.state.windDir };
  }

  /** Aplica un golpe: daño y empuje al objetivo, restos, desgaste del arma en la mano y el evento MeleeHit. */
  private applyHit(
    p: PlayerState,
    armed: boolean,
    weapon: WeaponStats,
    h: { targetId: number; point: { x: number; y: number; z: number }; dirH: { x: number; z: number } },
  ): void {
    let damage = 0;
    let dead = false;
    let stunned = false;
    let targetKind: 'dummy' | 'object' | 'enemy' = 'object';
    const d = this.state.dummy;
    if (d && h.targetId === d.id) {
      targetKind = 'dummy';
      const r = applyDamage(d, weapon, h.dirH, this.combatRng);
      damage = r.damage;
      dead = r.dead;
      stunned = r.stunned;
      kickDummy(d, r.impulse);
    } else if (this.state.enemies.some((q) => q.id === h.targetId)) {
      // Enemigo (M9.2): daño con el sistema de M8, aturdimiento, muerte y huesos (M9.3).
      targetKind = 'enemy';
      const en = this.state.enemies.find((q) => q.id === h.targetId) as Enemy;
      const r = hitEnemy(en, weapon, h.dirH, this.enemyRng);
      damage = r.damage;
      dead = r.dead;
      stunned = r.stunned;
      this.combatBus.emit({
        type: 'EnemyHit',
        enemyId: en.id,
        enemyKind: en.kind,
        playerId: p.id,
        damage,
        dead,
        stunned,
        point: { ...h.point },
      });
      if (dead) {
        this.combatBus.emit({ type: 'EnemyKilled', enemyId: en.id, enemyKind: en.kind, playerId: p.id });
        if (en.kind === 'skeleton') {
          spawnBones(this.state.debris, this.enemyRng, en.pos, 'world', () => this.entityIds.create(), TUNING.enemies.skeleton.bones);
        }
      }
    } else if (damageThreat(this.state, h.targetId, weapon.damage, h.point, this.threatDeps, p.id)) {
      // Tiburón o tentáculo (M10.2–M10.3): el daño y la muerte los emite damageThreat.
      targetKind = 'enemy';
    } else {
      // Los objetos sueltos no tienen vida (deviación M8.3): reciben el empuje y salen volando.
      const o = this.state.worldObjects.find((q) => q.id === h.targetId);
      if (o) {
        o.vel.x += h.dirH.x * weapon.pushMs;
        o.vel.z += h.dirH.z * weapon.pushMs;
        o.mode = 'air';
      }
    }
    spawnDebris(this.state.debris, this.combatRng, h.point, p.frame, () => this.entityIds.create());
    // Desgaste: el arma en la mano cuenta el golpe; si se rompe, la ranura pasa a lo que queda (guitarra → mástil).
    let broke = false;
    const held = armed ? handItem(p.inventory) : null;
    if (held) {
      const wear = registerWeaponHit(held, weapon);
      p.inventory.slots[p.inventory.selected] = wear.item;
      broke = wear.broke;
    }
    this.combatBus.emit({
      type: 'MeleeHit',
      targetKind,
      targetId: h.targetId,
      playerId: p.id,
      weaponId: weapon.id,
      damage,
      dead,
      stunned,
      broke,
      point: { ...h.point },
    });
  }

  /**
   * Eventos emitidos desde la última llamada (p. ej. AnchorDropped, ShipJolt, ShipContact). Primero los del
   * barco/ancla y después los de contacto; cada grupo en orden de emisión.
   */
  drainEvents(): SimEvent[] {
    this.assertAlive('drainEvents');
    return [
      ...this.bus.drain(),
      ...this.contactBus.drain(),
      ...this.hullBus.drain(),
      ...this.ruleBus.drain(),
      ...this.combatBus.drain(),
    ];
  }

  /** Superficie del mundo en (x, z): el relieve de la isla que cubre el punto, o el mar en otro caso (M7.2 y M7.3). */
  private surfaceAt(x: number, z: number): Surface {
    for (const f of this.islandFields) {
      if (Math.hypot(x - f.x, z - f.z) <= f.r) return { y: sampleIslandHeight(f, x, z), land: true };
    }
    const env = this.seaEnv();
    return { y: waterHeightWorld(env, x, z), land: false };
  }

  /** Tormenta activa en timeS según el calendario (M10.1), o null. Solo lectura: el cliente la usa para lluvia y rayos. */
  /** Estadísticas del barco con las mejoras instaladas (M11.2): base ⊕ upgrades, sin tocar TUNING. */
  shipStats(): ShipStats {
    return this.state.installedUpgrades.length === 0 ? baseShipStats() : shipStatsFor(this.state.installedUpgrades);
  }

  /** Islas que el catalejo marca en la brújula (índices en `worldSpec.islands`), con las mejoras instaladas (M11.2). */
  markedIslandIndices(): number[] {
    if (!this.state.ship) return [];
    return markedIslands(this.islandFields, this.state.ship.pos, this.shipStats());
  }

  /** Radio (m) que ilumina el farol de proa ahora mismo (0 sin farol o sin tormenta). M11.2. */
  lanternRadiusM(): number {
    return litRadiusM(this.shipStats(), this.stormCalendar.stormAt(this.state.timeS) !== null);
  }

  stormAt(timeS: number): { startS: number; durationS: number; windSpeed: number; waveScale: number } | null {
    this.assertAlive('stormAt');
    return this.stormCalendar.stormAt(timeS);
  }

  /** Director de la partida (M10.1): la tirada del kraken y el calendario de tiburones. */
  getDirector(): Director {
    this.assertAlive('getDirector');
    return this.director;
  }

  /**
   * Avanza el reloj de la partida hasta timeS sin física (pruebas, M10.1 `__game.setTime`): el director dispara sus
   * eventos (ataques, aparición del kraken) y las amenazas se actualizan con dt = 0.
   */
  setTime(timeS: number): void {
    this.assertAlive('setTime');
    if (!(timeS >= this.state.timeS)) throw new Error('setTime: el tiempo no puede retroceder');
    // El tiempo de la sim es tick × DT: se fija el tick más cercano para que el siguiente paso no retroceda.
    this.state.tick = Math.round(timeS / DT);
    this.state.timeS = this.state.tick * DT;
    applyDirectorEvents(this.state, this.director.advanceTo(this.state.timeS), this.threatDeps);
    stepThreats(this.state, 0, this.threatDeps);
  }

  /** Estado actual (referencia viva, no una copia). */
  getState(): SimulationState {
    this.assertAlive('getState');
    return this.state;
  }

  /**
   * Libera la memoria WASM de Rapier (mundo de la cubierta y mundo del mar). Idempotente. Tras esto, cualquier
   * método que toque el mundo lanza un error; crear otra simulación con `Simulation.create` es lo correcto.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // Los enemigos no tienen mundo Rapier: al liberar la sim se sueltan sus listas y rejillas (M9.4).
    this.state.enemies = [];
    this.state.debris = [];
    this.deck.dispose();
    this.physics.dispose();
  }

  /** true si `dispose()` ya se llamó. */
  isDisposed(): boolean {
    return this.disposed;
  }

  private assertAlive(method: string): void {
    if (this.disposed) throw new Error(`Simulation.${method}: la simulación ya fue liberada con dispose()`);
  }

  /** Hash determinista del estado completo (incluye la semilla). */
  hash(): number {
    this.assertAlive('hash');
    return hashState(this.state);
  }
}
