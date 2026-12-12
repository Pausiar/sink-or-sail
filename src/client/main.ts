import * as THREE from 'three';
import { Simulation, type SimEvent } from '../sim/simulation';
import { DT } from '../sim/core/clock';
import { floodMassKg } from '../sim/ship/flooding';
import { type LookName, LOOK_PRESETS, presetSunDirection } from '../shared/lookPresets';
import { TUNING } from '../shared/tuning';
import type { PlayerId } from '../shared/types';
import { WAVE_SCALE, waterHeightAt } from '../shared/waves';
import {
  CameraRig,
  firstPersonPose,
  isDebugFlyAllowed,
  lerpPlayerView,
  type PlayerView,
  type ViewPose,
  worldPersonPose,
  TraumaShake,
} from './render/camera';
import { applyLookPreset, createRenderer } from './render/renderer';
import { createSceneLights } from './render/lighting';
import { createSky } from './render/sky';
import { Ocean, type OceanParams } from './render/ocean';
import { OCEAN_SHORE_MAX } from './render/oceanShader';
import { ShipView } from './render/views/shipView';
import { MirrorView } from './render/views/mirrorView';
import { ItemViews, aimTarget, type ShowcaseInfo } from './render/views/itemViews';
import { inventoryBarView, DamageHud } from './ui/hud';
import { EnemyViews, ThreatViews } from './render/views/enemyViews';
import { RainView } from './render/fx/rain';
import { LightningView } from './render/fx/lightning';
import { addToSlots } from '../sim/player/inventory';
import { itemDef, type ItemDefId } from '../sim/items/itemDefs';
import { HoleView } from './render/views/holeView';
import { FloodView } from './render/views/floodView';
import { WaterJets } from './render/fx/waterJets';
import { Splash } from './render/fx/splash';
import { HitFx, SwingTracker, type FxRecord } from './render/fx/hitFx';
import { canSwing } from '../sim/combat/melee';
import { swingTiming, weaponStats, type WeaponStats } from '../sim/combat/weapons';
import { handItem } from '../sim/player/inventory';
import { ITEM_DEFS } from '../sim/items/itemDefs';
import type { PlayerState } from '../sim/core/state';
import { DummyView } from './render/views/dummyView';
import { IslandsView } from './render/views/islandView';
import { RocksView } from './render/views/rockView';
import { PortView } from './render/views/portView';
import { type HandsMode, PlayerHandsView } from './render/views/playerHandsView';
import {
  holeArrowVisible,
  HudEvents,
  interactPrompt,
  nearestOpenHole,
  PlayerHud,
  statusView,
} from './ui/hud';
import { CompassHud, computeCompass } from './ui/compass';
import { CosmeticSelector } from './ui/hud';
import type { PlayerInputFrame } from '../sim/players/inputFrame';
import type { GameState } from '../sim/core/state';
import { floorLevelAt } from '../sim/items/pickups';
import { pickInteractable } from '../sim/player/interaction';
import { SHIP_SHAPE } from '../sim/ship/shipShape';
import { PointerLockInput } from './input/pointerLock';
import { HowToScreen, MainMenu, parseSeed } from './ui/menu';
import { AlertsHud, alertsOf } from './ui/alerts';
import { ResultsScreen, RunStats, type RunSummary } from './ui/results';
import { PauseOverlay, nextPhase, type AppPhase, type FlowEvent } from './ui/pause';
import { SettingsPanel, loadSettings, qualityPlan, rollFactorOf, saveSettings, type Settings } from './ui/settings';
import { AudioEngine, type AudioFrame } from './audio/audioEngine';
import { LocalInput } from './input/localInput';
import { DebugHud } from './ui/debugHud';
import {
  type PerfSample,
  type PerfSeries,
  installTestHooks,
  type RenderPose,
  sampleWaterHeightsGPU,
  type WaterProbeContext,
} from './testHooks';

/** Tope de ticks por frame de rAF; el acumulador sobrante se descarta (evita espiral de la muerte). */
const MAX_STEPS_PER_FRAME = 5;
/** Intensidad (cd) del farol de proa mientras luce (M11.3). */
const LANTERN_INTENSITY_CD = 30;
/** Delta máximo de frame que entra en el acumulador (s). */
const MAX_FRAME_DELTA_S = 0.25;
/** Lejano de la cámara (m): el mar debe verse hasta el horizonte. */
const CAMERA_FAR_M = 12000;
/** Texto de ayuda que se oculta tras el primer clic (solo en DEV o VITE_TEST). */
const HUD_TEXT =
  'Click: capturar ratón · WASD andar · Espacio saltar · Shift correr · F1 cámara libre (depuración)';

const canvas = document.getElementById('game');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('No se encontró el canvas #game');
}

const renderer = createRenderer(canvas);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(TUNING.camera.fovDeg, 1, 0.1, CAMERA_FAR_M);
const sky = createSky(scene);
const lights = createSceneLights(scene);
// Modo de prueba (DEV o VITE_TEST): arranca directo en partida salvo ?menu=1, así los e2e existentes no pasan por el título.
const testMode = import.meta.env.DEV || import.meta.env.VITE_TEST === '1';
const startsInMenu = !testMode || new URLSearchParams(window.location.search).get('menu') === '1';
let appPhase: AppPhase = startsInMenu ? 'menu' : 'playing';
let currentLook: LookName = startsInMenu ? 'dusk' : 'clear';
const lookObjects = { renderer, sky, lights };
applyLookPreset(currentLook, scene, lookObjects);

const ocean = new Ocean();
scene.add(ocean.mesh);
// Manos del jugador: escena propia, dibujada tras limpiar la profundidad (ver playerHandsView.ts).
const hands = new PlayerHandsView();
const hud = new PlayerHud(document.body);
// Pantalla de fin provisional (victoria o derrota, PLAN.md M6.7).
/** Cifras de la partida para la pantalla de resultados (M13.4). Una instancia por simulación. */
let runStats = new RunStats();
const results = new ResultsScreen(document.body, {
  again: () => playAgain(randomSeed()),
  sameSeed: () => playAgain(currentSeed),
  menu: () => {
    results.hide();
    void toMenu();
  },
});
const alerts = new AlertsHud(document.body);
const howTo = new HowToScreen(document.body, () => howTo.close());
// Brújula superior (M5.5): rumbo de la cámara, puerto, islas cercanas y viento. Lógica en ui/compass.ts.
const compass = new CompassHud(document.body);
const cosmeticSelector = new CosmeticSelector(document.body);
let selectorWasInteract = false;
const compassFwd = new THREE.Vector3();

/** Jugador local: el que controla el teclado y el ratón de esta pestaña (M3.5 y M4.3). */
const LOCAL_PLAYER_ID: PlayerId = 0;

// Cámara: primera persona por defecto (la pose sale de la sim). El vuelo de depuración (F1) solo existe en DEV o VITE_TEST.
const flyAllowed = isDebugFlyAllowed(import.meta.env);
const rig = new CameraRig(camera, flyAllowed);
// Entrada: el ratón se suma entre ticks en LocalInput; la cámara libre (F1) recibe el mismo ratón por rig.look.
const local = new LocalInput(() => pointer.pressedKeys);
const pointer = new PointerLockInput(canvas, {
  onKeyPress: (code) => {
    if (results.visible && code !== 'KeyR') return;
    // Esc pausa (si el navegador lo entrega; con el bloqueo activo lo consume y se pausa al soltar el bloqueo). P alterna.
    if (code === 'Escape') return flow('escape');
    if (code === 'KeyP') return flow('toggle');
    if (appPhase !== 'playing') return;
    if (code === 'KeyH') {
      document.body.classList.toggle('no-hud');
      return;
    }
    if (code === 'F1') rig.toggleDebugFly();
    // R reinicia tras el fin de partida (PLAN.md M6.7). Con la partida en curso R sigue izando la vela (M3.5).
    if (code === 'KeyR' && sim.getState().phase !== 'playing') {
      void restartGame();
      return;
    }
    local.onKeyPress(code);
  },
  onMouseMove: (dx, dy) => {
    if (rig.currentMode === 'debugFly') rig.look(dx, dy);
    else local.onMouseMove(dx, dy);
  },
  onMouseButton: (button, down) => local.onMouseButton(button, down),
  onReset: () => local.onReset(),
});
let debugHud: DebugHud | null = null;
if (flyAllowed) {
  installHud(canvas);
  debugHud = new DebugHud(document.body);
}

/** Texto de ayuda superpuesto; desaparece tras el primer clic sobre el canvas. */
function installHud(target: HTMLCanvasElement): void {
  const hud = document.createElement('div');
  hud.textContent = HUD_TEXT;
  hud.style.cssText =
    'position:fixed;left:12px;bottom:12px;max-width:300px;padding:6px 10px;font:13px system-ui,sans-serif;' +
    'color:#fff;background:rgba(0,0,0,0.35);border-radius:4px;pointer-events:none;user-select:none;';
  document.body.appendChild(hud);
  target.addEventListener('click', () => hud.remove(), { once: true });
}

function resize(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  // Unidad de la interfaz (menús y ajustes): min(vw, vh) / 100.
  document.documentElement.style.setProperty('--u', `${Math.min(width, height) / 100}px`);
  // Escala del HUD de partida: 1 a 720 px de alto (la referencia de diseño); se aplica con CSS zoom.
  document.documentElement.style.setProperty('--hz', String(Math.min(width, height) / 720));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

window.addEventListener('resize', resize);
resize();

// La semilla la elige el cliente (única excepción a "sin Math.random": solo para elegir semilla).
// En modo prueba se puede fijar con ?seed=N (las capturas de M5 necesitan un mundo reproducible).
const testSeed = Number(new URLSearchParams(window.location.search).get('seed'));
const seedFromUrl = (import.meta.env.DEV || import.meta.env.VITE_TEST === '1') && testSeed > 0 ? testSeed : null;
function randomSeed(): number {
  return 1 + Math.floor(Math.random() * (2 ** 31 - 2));
}
/** Semilla de la partida o del menú de fondo. Zarpar la cambia (ver startFromMenu). */
let currentSeed = seedFromUrl ?? randomSeed();
// Escora inicial en grados (solo DEV o VITE_TEST, para capturas de agua de bodega con el barco inclinado).
const rollParam = Number(new URLSearchParams(window.location.search).get('roll'));
const rollRad = seedFromUrl !== null && rollParam !== 0 && Number.isFinite(rollParam) ? (rollParam * Math.PI) / 180 : 0;
/**
 * Prepara una simulación recién creada: meteorología, barco y jugador local. La usan la primera partida y R (reinicio).
 */
function configureSim(s: Simulation): void {
  s.setWeather(WAVE_SCALE[currentLook], TUNING.waves.startWindDirRad);
  s.spawnShip({ keelYM: -TUNING.ship.draftM, rollRad });
  s.addPlayer({
    id: LOCAL_PLAYER_ID,
    entityId: s.entityIds.create(),
    inputSource: local,
    cosmetics: [],
    isLocal: true,
  });
}
/** Simulación en curso. R la sustituye por una nueva con la misma semilla (ver `restartGame`). */
let sim = await Simulation.create(currentSeed);
configureSim(sim);
/** Avisos y motivo de derrota de la partida en curso (PLAN.md M6.7). Una instancia por simulación. */
let hudEvents = new HudEvents();
let restarting = false;
const shipView = new ShipView();
scene.add(shipView.group);
// Objetos sueltos, cofres en el mundo y objetos de cubierta (M7.5): los de cubierta cuelgan del barco.
const itemViews = new ItemViews();
scene.add(itemViews.worldGroup, itemViews.showcaseGroup);
shipView.group.add(itemViews.deckGroup);
// Agujeros (M6.1), agua de bodega (M6.2) y chorros (M6.6). Agujeros y agua van en el grupo del barco (coordenadas
// locales); chorros y salpicaduras van en la escena (mundo).
const holeView = new HoleView();
const floodView = new FloodView();
shipView.group.add(holeView.group, floodView.mesh);
// Espejo de la bodega con el avatar del jugador (M11.3).
const mirror = new MirrorView();
shipView.group.add(mirror.glass);
// Farol de proa (M11.2): luz puntual en la proa, apagada salvo con tormenta y la mejora instalada.
const lantern = new THREE.PointLight(0xffd9a0, 0, 40, 1.5);
lantern.position.set(0, SHIP_SHAPE.deckY + 1.5, TUNING.ship.lengthM / 2 - 0.5);
shipView.group.add(lantern);
const jets = new WaterJets();
const splash = new Splash();
scene.add(jets.group, splash.group);
// Golpes (M8.4, solo vista): sacudida por trauma, pausa visual, partículas y texto cómico en un DOM propio.
const shake = new TraumaShake();
const comicEl = document.createElement('div');
comicEl.style.cssText =
  'position:fixed;left:50%;top:30%;transform:translate(-50%,-50%);font:900 48px sans-serif;color:#ffd23f;' +
  'text-shadow:3px 3px 0 #000;pointer-events:none;user-select:none;white-space:nowrap';
document.body.appendChild(comicEl);
const hitFx = new HitFx(shake, {
  showText: (text) => {
    comicEl.textContent = text;
  },
});
scene.add(hitFx.group);
// Enemigos de isla y restos (M9.5): esqueletos y serpientes en el mundo; restos de cubierta en el grupo del barco.
const enemyViews = new EnemyViews(scene, shipView.group);
const threatViews = new ThreatViews(scene, shipView.group);
const rainView = new RainView(scene);
const lightningView = new LightningView(scene);
const damageHud = new DamageHud(document.body);
let playerHits = 0;
const dummyView = new DummyView();
shipView.group.add(dummyView.mesh);
const swing = new SwingTracker();
let prevPrimary = false;
/** Arma en mano del jugador (o puños), con sus estadísticas de combate. */
function heldWeapon(p: PlayerState): WeaponStats {
  const held = handItem(p.inventory);
  const isWeapon = held !== null && ITEM_DEFS[held.defId].type === 'weapon';
  return weaponStats(isWeapon && held ? held.defId : 'fists');
}
/** Duración de un golpe con el arma de `p` (ticks). */
const timingOf = (p: PlayerState) => swingTiming(heldWeapon(p).swingS);
/** Tiempo (s) de render del último frame: el efecto de golpe avanza con él. 0 en las llamadas de prueba. */
let frameDeltaS = 0;
// Audio (PLAN.md M12.1): el contexto se crea en el primer gesto; el motor solo lee el estado de la sim.
const audio = new AudioEngine(1);
const unlockAudio = (): void => audio.unlock();
document.addEventListener('pointerdown', unlockAudio, { capture: true });
document.addEventListener('keydown', unlockAudio, { capture: true });
/** Veces que se pidió el bloqueo del puntero (con gesto de usuario). Lo lee el hook de prueba. */
let pointerLockRequests = 0;
function requestLock(): void {
  pointerLockRequests += 1;
  // requestPointerLock puede devolver promesa que se rechaza si el navegador lo niega.
  const req = canvas!.requestPointerLock() as unknown;
  if (req instanceof Promise) req.catch(() => {});
}
function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
// Ajustes (M13.3): un esquema, persistidos. Se aplican al arrancar y en cada cambio.
const storage = safeStorage();
let settings: Settings = loadSettings(storage);
const settingsPanel = new SettingsPanel(
  document.body,
  settings,
  storage,
  (next) => {
    settings = next;
    applySettings();
  },
  () => settingsPanel.close(),
);
// Pantallas de título (M13.1) y pausa (M13.3). Ambas se muestran según la fase.
const mainMenu = new MainMenu(
  document.body,
  {
    start: (text) => void startFromMenu(text),
    settings: () => settingsPanel.open(),
    howTo: () => howTo.open(),
  },
  seedFromUrl !== null ? String(seedFromUrl) : '',
);
const pauseOverlay = new PauseOverlay(document.body, {
  resume: () => {
    flow('resume');
    requestLock();
  },
  settings: () => settingsPanel.open(),
  howTo: () => howTo.open(),
  toMenu: () => void toMenu(),
});
// Bloqueo del puntero perdido (Esc del navegador, cambio de ventana) pausa la partida.
document.addEventListener('pointerlockchange', () => {
  if (!pointer.locked && !results.visible) flow('lockLost');
});
/** Eventos de la sim desde la última lectura del hook `events()` (acotado: no crece si nadie lo lee). */
const eventLog: SimEvent[] = [];
// Mundo visual (M5.4): islas, rocas y puerto con el mismo WorldSpec que usa la sim para sus colisores.
const world = sim.getWorldSpec();
const islands = new IslandsView(world);
const rocks = new RocksView(world);
const port = new PortView(world);
scene.add(islands.group, rocks.group, port.group);
{
  const pose = sim.getState().ship;
  if (pose) shipView.pushTick(pose, sim.getState().controls);
}

/** Vista del jugador local en el último tick y en el anterior: la cámara interpola ambos con el mismo alpha que el barco. */
function readPlayerView(from: PlayerView | null): PlayerView {
  const p = sim.getState().players.find((q) => q.id === LOCAL_PLAYER_ID);
  if (!p) throw new Error('readPlayerView: no hay jugador local');
  // En el mar (M4.5) los pies van en coordenadas del mundo; en cubierta, locales al barco.
  const feet = p.frame === 'world' ? { ...p.worldPos } : { x: p.localPos.x, y: p.localPos.y, z: p.localPos.z };
  // Recorrido horizontal acumulado: alimenta el balanceo de cabeza al caminar (solo dentro del mismo marco).
  const sameFrame = from !== null && (from.frame ?? 'deck') === p.frame;
  const stepM = sameFrame ? Math.hypot(feet.x - from.feet.x, feet.z - from.feet.z) : 0;
  return { feet, yaw: p.yaw, pitch: p.pitch, walkedM: (from?.walkedM ?? 0) + stepM, frame: p.frame };
}
let viewCurr: PlayerView = readPlayerView(null);
let viewPrev: PlayerView = viewCurr;
const firstPerson: ViewPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };

/**
 * Reinicia la partida con una simulación nueva y la misma semilla (PLAN.md M6.7, tecla R tras el fin). Las vistas
 * se reutilizan: el mundo es el mismo y las vistas de agujeros ocultan los que ya no existen, así que no se crean
 * de nuevo. Solo tiene efecto si la partida no está en curso (lo comprueba quien llama).
 */
/** Simulaciones liberadas con dispose() al reiniciar (lo lee el hook `disposedSims` en las pruebas). */
let disposedSims = 0;

async function restartGame(): Promise<void> {
  if (restarting) return;
  // Con `restarting` activo el bucle y stepOnce no avanzan la sim: se libera la anterior y luego se crea la nueva.
  restarting = true;
  try {
    sim.dispose();
    disposedSims += 1;
    const next = await Simulation.create(currentSeed);
    configureSim(next);
    sim = next;
    hudEvents = new HudEvents();
    runStats = new RunStats();
    results.hide();
    eventLog.length = 0;
    // Dos pasos de pose iguales: la vista no interpola desde el barco de la partida anterior.
    const pose = sim.getState().ship;
    if (pose) {
      shipView.pushTick(pose, sim.getState().controls);
      shipView.pushTick(pose, sim.getState().controls);
    }
    viewCurr = readPlayerView(null);
    viewPrev = viewCurr;
    acc = 0;
    // Repinta ya: con el bucle pausado, la pantalla de fin y el HUD no cambiarían hasta el siguiente frame.
    render(1);
  } finally {
    restarting = false;
  }
}

let acc = 0;
/** Reloj de render (s, del rAF): solo mueve el gualdrapeo de la vela. */
let renderClockS = 0;
let paused = false;
let ready = false;
let frames = 0;
const perf: PerfSample = { simMs: 0, renderMs: 0, frames: 0, drawCalls: 0, triangles: 0 };
/** Muestras crudas para la sonda de rendimiento (M14.1). Tope por seguridad: 200 000 entradas por serie. */
const perfSeries: PerfSeries = { simTickMs: [], renderCallMs: [], drawCalls: [], triangles: [] };
const PERF_SERIES_CAP = 200_000;
function pushPerf(arr: number[], v: number): void {
  if (arr.length < PERF_SERIES_CAP) arr.push(v);
}
/** Cámara de inspección (solo pruebas y capturas): pose fija en coordenadas de vista; noFog quita la niebla. */
let viewOverride: { pos: THREE.Vector3; target: THREE.Vector3; noFog: boolean } | null = null;

/** Avanza un tick de sim con la entrada del jugador local y guarda la pose del barco y del jugador para la interpolación. */
/**
 * Selector del espejo (M11.3): E delante del espejo lo abre y otra E lo cierra; alejarse del espejo también. Mientras
 * está abierto, 1–3 piden la ranura cosmética (la sim la aplica si el jugador sigue en el espejo).
 */
function updateCosmeticSelector(input: PlayerInputFrame, st: GameState): void {
  const me = st.players.find((q) => q.id === LOCAL_PLAYER_ID);
  const atMirror = !!me && me.frame === 'deck' && pickInteractable(me.localPos, me.yaw, me.pitch)?.type === 'mirror';
  const edge = input.interact && !selectorWasInteract;
  selectorWasInteract = input.interact;
  const wasOpen = cosmeticSelector.isOpen();
  let open = wasOpen;
  if (wasOpen && (!atMirror || edge)) open = false;
  else if (!wasOpen && edge && atMirror) open = true;
  if (open !== wasOpen) {
    cosmeticSelector.setOpen(open);
    local.setCosmeticMode(open);
  }
}

/** Espejo (M11.3): avatar del jugador en la bodega, con su equipo; el espejo está en la bodega, así que es nulo fuera. */
function updateMirror(st: GameState): void {
  const me = st.players.find((q) => q.id === LOCAL_PLAYER_ID);
  const inHold = !!me && me.frame === 'deck' && floorLevelAt(me.localPos.y) === SHIP_SHAPE.hold.floorY;
  mirror.update(
    {
      inHold,
      localX: me?.localPos.x ?? 0,
      localZ: me?.localPos.z ?? 0,
      yaw: me?.yaw ?? 0,
      equipped: me?.equipped ?? { head: null, face: null, hands: null },
    },
    shipView.group,
    renderer,
    camera,
  );
}

function stepOnce(): void {
  // Durante un reinicio la sim anterior ya está liberada: no se avanza.
  if (restarting) return;
  // Golpe (M8.4): el flanco del botón primario inicia el swing del cliente con la misma regla que la sim (canSwing).
  const before = sim.getState();
  const input = local.sample(before.tick + 1);
  const me0 = before.players.find((q) => q.id === LOCAL_PLAYER_ID);
  if (input.primary && !prevPrimary && me0 && before.phase === 'playing' && !swing.view() && canSwing(me0)) {
    swing.begin(timingOf(me0));
  }
  prevPrimary = input.primary;
  updateCosmeticSelector(input, before);
  sim.step(new Map([[LOCAL_PLAYER_ID, input]]));
  const pose = sim.getState().ship;
  if (pose) shipView.pushTick(pose, sim.getState().controls);
  // Eventos del tick: salpicaduras (M6.6) y registro para el hook events(). drainEvents vacía la cola de la sim.
  const events = sim.drainEvents();
  audio.handleEvents(events);
  // Efectos de golpe (M8.4) en el mismo paso que el evento: el golpe marca el swing y dispara FX.
  const after = sim.getState();
  const meA = after.players.find((q) => q.id === LOCAL_PLAYER_ID);
  if (events.some((e) => e.type === 'MeleeHit')) swing.markHit();
  // Golpe recibido (M9.5): la viñeta se dispara en el mismo paso que el evento PlayerHit (solo hay un jugador humano).
  // La viñeta decae por tick de sim (no por el reloj de render): en pausa no se mueve y el golpe queda en el mismo paso.
  damageHud.update(DT);
  for (const e of events) {
    if (e.type === 'PlayerHit') {
      damageHud.flashDamage();
      playerHits += 1;
    }
  }
  const view = swing.view();
  hitFx.onStep(events, {
    tick: after.tick,
    swingK: view?.k ?? 0,
    frame: meA?.frame === 'world' ? 'world' : 'deck',
    toWorld: (p) => {
      const v = new THREE.Vector3(p.x, p.y, p.z);
      return meA?.frame === 'world' ? v : shipView.group.localToWorld(v);
    },
  });
  const outcome = swing.advance();
  if (outcome === 'miss') hitFx.onMiss(after.tick);
  splash.consume(events, pose, sim.getState().timeS);
  // Aviso de vía de agua y motivo de derrota (M6.7).
  hudEvents.onEvents(events, sim.getState().timeS);
  runStats.onEvents(events);
  eventLog.push(...events);
  if (eventLog.length > 500) eventLog.splice(0, eventLog.length - 500);
  viewPrev = viewCurr;
  viewCurr = readPlayerView(viewCurr);
}

/** Avanza n ticks y mide el tiempo de sim. */
function stepTicks(n: number): void {
  const t0 = performance.now();
  for (let i = 0; i < n; i++) stepOnce();
  perf.simMs = performance.now() - t0;
}

/**
 * Parámetros del océano. Olas y viento salen de la sim (la misma física que el barco flota);
 * el look solo cambia color, cielo y niebla. El tiempo del agua es el de la sim, no el reloj de pared.
 */
/** Oleaje efectivo: el de la sim por la tormenta activa (la misma cuenta que la física del barco). */
function seaWaveScale(timeS: number): number {
  const storm = sim.stormAt(timeS);
  return sim.getState().waveScale * (storm ? storm.waveScale : 1);
}

/**
 * Oscurecimiento del agua (M10.4 aviso): sube durante los 20 s previos a la llegada del kraken y se mantiene
 * mientras está en el agua. Lo calcula la sim (krakenArriveS, kraken); aquí solo se traduce a un uniform.
 */
function dreadAt(timeS: number): number {
  const st = sim.getState();
  if (st.krakenArriveS !== null) {
    const start = st.krakenArriveS - TUNING.director.krakenWarnS;
    return Math.min(1, Math.max(0, (timeS - start) / TUNING.director.krakenWarnS));
  }
  return st.kraken ? 0.6 : 0;
}

function oceanParams(): OceanParams {
  const p = LOOK_PRESETS[currentLook];
  const st = sim.getState();
  return {
    waveScale: seaWaveScale(st.timeS),
    dread: dreadAt(st.timeS),
    windDir: st.windDir,
    sunDir: presetSunDirection(p),
    sunColor: p.sunColor,
    fogColor: p.fogColor,
    fogDensity: p.fogDensity,
    zenithColor: p.zenithColor,
    sunVisibility: p.sunVisibility,
    hullInverse: st.ship ? shipView.worldToLocal() : null,
  };
}

/**
 * Dibuja el cielo, el océano y la escena. `alpha` = fracción del tick entre la pose previa y la actual.
 * El barco y el jugador se interpolan con el MISMO alpha: la cámara = pose del barco ∘ pose local del jugador.
 */
function render(alpha: number): void {
  const t0 = performance.now();
  shipView.update(alpha, renderClockS);
  // Agujeros, agua de bodega, chorros y salpicaduras (M6.6): con la pose interpolada del barco de este frame.
  const hullSt = sim.getState();
  holeView.update(hullSt.hull.holes);
  floodView.update(hullSt.hull.floodL, shipView.group.quaternion, renderClockS);
  const seaP = oceanParams();
  jets.update({
    group: shipView.group,
    holes: hullSt.hull.holes,
    nowS: renderClockS,
    waterY: (x, z) => waterHeightAt(x, z, hullSt.timeS, seaP.waveScale, seaP.windDir),
  });
  splash.update(renderClockS);
  // Primera persona: la pose del barco ya está en shipView.group (mismo alpha que la vista del jugador).
  const view = lerpPlayerView(viewPrev, viewCurr, alpha);
  if (view.frame === 'world') worldPersonPose(view, firstPerson);
  else firstPersonPose(shipView.group, view, firstPerson, rollFactorOf(settings));
  // Sacudida y traspié (M8.4) con el tiempo de render del frame; en pausa no avanzan.
  dummyView.update(sim.getState().dummy);
  // Enemigos despiertos y restos (M9.5): solo los que la sim considera despiertos se dibujan.
  enemyViews.update({
    enemies: hullSt.enemies,
    players: hullSt.players.filter((p) => p.frame === 'world' && p.koS <= 0).map((p) => ({ x: p.worldPos.x, z: p.worldPos.z })),
    debris: hullSt.debris,
    renderTimeS: renderClockS,
  });
  // Amenazas del mar (M10.4): tiburones, tentáculos, ojo y burbujas; lluvia y rayos según la tormenta de la sim.
  const stormNow = sim.stormAt(hullSt.timeS);
  threatViews.update({
    sharks: hullSt.sharks,
    kraken: hullSt.kraken,
    krakenArriveS: hullSt.krakenArriveS,
    ship: hullSt.ship ? { pos: shipView.group.position, quat: shipView.group.quaternion } : null,
    waterY: (x, z) => waterHeightAt(x, z, hullSt.timeS, seaP.waveScale, seaP.windDir),
    renderTimeS: renderClockS,
    simTimeS: hullSt.timeS,
  });
  rainView.update(camera.position, stormNow ? 1 : 0, renderClockS);
  lightningView.update(stormNow, hullSt.timeS, shipView.group.position);
  const hpMe = hullSt.players.find((p) => p.id === LOCAL_PLAYER_ID);
  if (hpMe) damageHud.setHealth(hpMe.health, TUNING.player.healthMax);
  const fxAngles = hitFx.update(frameDeltaS, renderClockS);
  rig.applyFirstPerson(firstPerson.position, firstPerson.quaternion, fxAngles);
  if (viewOverride) {
    camera.position.copy(viewOverride.pos);
    camera.lookAt(viewOverride.target);
  }
  // La cúpula de cielo sigue a la cámara para que nunca quede atrás del radio de la cúpula.
  sky.mesh.position.copy(camera.position);
  const timeS = sim.getState().timeS;
  const oceanP = oceanParams();
  if (viewOverride?.noFog) oceanP.fogDensity = 0;
  oceanP.shoreCircles = islands.shoreCircles(camera.position, OCEAN_SHORE_MAX);
  ocean.update(camera, timeS, oceanP);
  port.update(camera.position, timeS);
  // LOD de islas (M5.5): solo vista; la distancia es a la cámara, que es el jugador en primera persona.
  islands.update(camera.position);
  if (scene.fog instanceof THREE.FogExp2) scene.fog.density = viewOverride?.noFog ? 0 : LOOK_PRESETS[currentLook].fogDensity;
  debugHud?.update(sim.getState().controls);
  // HUD y manos solo en primera persona: en vuelo libre (F1), con un preset fijado o con cámara de inspección.
  const st = sim.getState();
  const me = st.players.find((q) => q.id === LOCAL_PLAYER_ID);
  const firstPersonActive = rig.currentMode === 'game' && !rig.isPinned && me !== undefined && !viewOverride;
  hud.setActive(firstPersonActive);
  // Objetos y cofres (M7.5): el objetivo resaltado es el que E cogería o abriría, solo en primera persona.
  itemViews.sync(st, me && firstPersonActive ? aimTarget(st, me) : null);
  // Pantalla de fin (M6.7): visible con la partida terminada, salvo con cámara fijada o de inspección (capturas).
  // Fin de partida: cinemática y resultados (no en capturas ni con la cámara fijada).
  if (!rig.isPinned && !viewOverride) {
    if (st.phase !== 'playing' && !results.visible) {
      results.show(st.phase, performance.now());
      pointer.clear();
      if (pointer.locked) document.exitPointerLock();
    }
    results.tick(performance.now(), summaryOf(st));
  }
  const stormAlert = sim.stormAt(st.timeS) !== null;
  alerts.set(alertsOf({ storm: stormAlert, krakenWarn: st.krakenArriveS !== null, krakenOn: st.kraken !== null }));
  // Brújula (M5.5): visible salvo con un preset fijado (capturas). Rumbo = dirección horizontal de la cámara.
  compass.setVisible(!rig.isPinned);
  if (!rig.isPinned) {
    camera.getWorldDirection(compassFwd);
    compass.update(
      computeCompass({
        headingRad: Math.atan2(compassFwd.x, compassFwd.z),
        viewer: { x: camera.position.x, z: camera.position.z },
        port: world.port,
        islands: world.islands,
        windDirRad: st.controls.wind.dirRad,
        windSpeedMs: st.controls.wind.speed,
        markRangeM: sim.shipStats().markRangeM,
      }),
    );
  }
  updateMirror(st);
  const litR = sim.lanternRadiusM();
  lantern.intensity = litR > 0 ? LANTERN_INTENSITY_CD : 0;
  lantern.distance = litR > 0 ? litR : 0;
  const rc0 = performance.now();
  renderer.render(scene, camera);
  pushPerf(perfSeries.renderCallMs, performance.now() - rc0);
  // Llamadas de dibujo y triángulos de la escena principal (incluye el pase de sombras). Se leen antes de las manos, que reinician el contador.
  perf.drawCalls = renderer.info.render.calls;
  perf.triangles = renderer.info.render.triangles;
  pushPerf(perfSeries.drawCalls, perf.drawCalls);
  pushPerf(perfSeries.triangles, perf.triangles);
  if (firstPersonActive && me) {
    const mode: HandsMode = me.station?.type === 'helm' ? 'helm' : me.frame === 'world' ? 'swim' : 'idle';
    hud.update(interactPrompt(me, st.players.filter((q) => q.id !== LOCAL_PLAYER_ID), st.ship, st.installedUpgrades));
    // Estado de la partida (M6.7): agua, casco, contadores, objeto en mano, aviso y flecha al agujero más cercano.
    hud.updateStatus(statusView(st, me));
    hud.updateInventory(inventoryBarView(me.inventory));
    hud.setLeak(hudEvents.leakActive(st.timeS));
    hud.updateArrow(holeArrowVisible(me, st.hull.holes) ? nearestOpenHole(st.hull.holes, me.localPos, me.yaw) : null);
    const swingView = swing.view();
    const weapon = heldWeapon(me);
    hands.update(
      {
        mode,
        walkedM: view.walkedM,
        renderTimeS: renderClockS,
        rudderAngleRad: st.controls?.rudderAngleRad ?? 0,
        swing: swingView ? { k: hitFx.displayK(swingView.k), timing: swingView.timing } : null,
        weaponLengthM: weapon.id === 'fists' ? 0 : weapon.reachM * 0.6,
      },
      camera,
      shipView.group,
    );
    hands.setHands(me.equipped.hands);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(hands.scene, camera);
    renderer.autoClear = true;
  }
  perf.renderMs = performance.now() - t0;
  frames += 1;
  perf.frames = frames;
}

/** Pose de cámara y casco del último frame dibujado (solo para medir jitter en pruebas). */
function renderPose(): RenderPose {
  const v = (o: THREE.Vector3): [number, number, number] => [o.x, o.y, o.z];
  const q = (o: THREE.Quaternion): [number, number, number, number] => [o.x, o.y, o.z, o.w];
  return {
    frame: frames,
    camera: { pos: v(camera.position), quat: q(camera.quaternion) },
    ship: { pos: v(shipView.group.position), quat: q(shipView.group.quaternion) },
  };
}

if (import.meta.env.DEV || import.meta.env.VITE_TEST === '1') {
  const probe: WaterProbeContext = {
    renderer,
    scene,
    ocean,
    sky,
    params: oceanParams,
    timeS: () => sim.getState().timeS,
    // Islas, rocas y puerto no deben aparecer en la lectura del mar: su cima se leería como altura del agua.
    occluders: [shipView.group, islands.group, rocks.group, port.group],
  };
  installTestHooks({
    get ready() {
      return ready;
    },
    get seed() {
      return sim.getState().seed;
    },
    appPhase() {
      return appPhase;
    },
    resultsVisible() {
      return results.visible;
    },
    /** Fuerza el fin de partida (solo pruebas): derrota por estructura o victoria en el estado vivo. */
    forceEnd(kind: 'won' | 'lost') {
      const st = sim.getState();
      if (kind === 'lost') {
        st.hull.structure = 0;
        stepTicks(1);
      } else {
        st.phase = 'won';
      }
    },
    renderMemory() {
      return { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
    },
    pointerLockRequests() {
      return pointerLockRequests;
    },
    settings() {
      return { ...settings };
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
    step(n: number) {
      stepTicks(n);
      acc = 0;
      // Tras step se dibuja la pose actual (alpha 1) y sin tiempo de render: los efectos no avanzan.
      frameDeltaS = 0;
      render(1);
    },
    state() {
      return JSON.parse(JSON.stringify(sim.getState()));
    },
    hash() {
      return sim.hash();
    },
    events() {
      // Los eventos ya se drenaron en stepOnce: el hook devuelve los acumulados desde la última lectura.
      return eventLog.splice(0);
    },
    primary(on: boolean) {
      local.onMouseButton(0, on);
    },
    setTime(timeS: number) {
      sim.setTime(timeS);
    },
    spawnEnemy(kind: 'serpent' | 'skeleton', distM: number) {
      return sim.spawnEnemyNearPlayer(kind, LOCAL_PLAYER_ID, distM);
    },
    enemyStats() {
      return { ...enemyViews.getStats(), playerHits };
    },
    threatStats() {
      return { ...threatViews.getStats(), rainStreaks: rainView.getDrawn(), flash: lightningView.lastIntensity() };
    },
    hudState() {
      return { vignette: damageHud.vignetteOpacity(), damageHits: playerHits };
    },
    fx() {
      return { hits: hitFx.hits, misses: hitFx.misses, log: hitFx.log.slice() as readonly FxRecord[] };
    },
    setWind(dirRad: number, speed: number) {
      sim.setWind(dirRad, speed);
    },
    debugDirectControl(on: boolean) {
      sim.setDebugDirectControl(on);
    },
    perf() {
      return { ...perf };
    },
    perfDrain() {
      const out: PerfSeries = {
        simTickMs: perfSeries.simTickMs.splice(0),
        renderCallMs: perfSeries.renderCallMs.splice(0),
        drawCalls: perfSeries.drawCalls.splice(0),
        triangles: perfSeries.triangles.splice(0),
      };
      return out;
    },
    camera(preset) {
      viewOverride = null;
      rig.setPreset(preset);
    },
    lookFrom(pos, target, noFog) {
      viewOverride = {
        pos: new THREE.Vector3(pos.x, pos.y, pos.z),
        target: new THREE.Vector3(target.x, target.y, target.z),
        noFog: noFog === true,
      };
    },
    placePlayer(pose) {
      sim.placePlayer(LOCAL_PLAYER_ID, pose);
      // Un salto de sitio no se interpola: la vista previa es la nueva.
      viewCurr = readPlayerView(null);
      viewPrev = viewCurr;
    },
    renderPose() {
      return renderPose();
    },
    look(name) {
      currentLook = name;
      // El look también fija las olas de la sim (calma, nublado, tormenta): océano y barco usan la misma altura.
      sim.setWeather(WAVE_SCALE[name], sim.getState().windDir);
      applyLookPreset(name, scene, lookObjects);
    },
    waterHeightCPU(x, z) {
      const p = oceanParams();
      return waterHeightAt(x, z, sim.getState().timeS, p.waveScale, p.windDir);
    },
    sampleWaterGPU(points) {
      return sampleWaterHeightsGPU(probe, points);
    },
    openHoles(holes) {
      // Escribe en el estado vivo de la sim (como los tests de inundación): sin choque, sin enfriamiento.
      const list = sim.getState().hull.holes;
      for (const h of holes) {
        if (!list.some((q) => q.slotId === h.slotId)) list.push({ slotId: h.slotId, size: h.size });
      }
    },
    setFloodL(liters) {
      const hull = sim.getState().hull;
      hull.floodL = liters;
      // La masa del agua pesa en la física (M6.2): se fija a la vez que los litros.
      sim.addMassKg(floodMassKg(liters));
    },
    setPatched(slotIds) {
      holeView.setPatched(slotIds);
    },
    disposedSims() {
      return disposedSims;
    },
    spawnShowcase(): ShowcaseInfo {
      return itemViews.spawnShowcase();
    },
    highlightShowcase(index: number | null) {
      itemViews.highlightShowcase(index);
    },
    cosmeticSlot(index: number) {
      local.pressCosmeticSlot(index);
    },
    mirrorState() {
      return { selectorOpen: cosmeticSelector.isOpen(), ...mirror.visibleState() };
    },
    giveItems(defIds: readonly ItemDefId[]) {
      const me = sim.getState().players.find((q) => q.id === LOCAL_PLAYER_ID);
      if (!me) throw new Error('giveItems: no hay jugador local');
      // itemDef lanza si el id no existe: los ids vienen del código de la prueba.
      for (const id of defIds) addToSlots(me.inventory, { defId: itemDef(id as ItemDefId).id, liters: 0 });
    },
    audio() {
      return audio.stats();
    },
    audioRecord(seconds: number) {
      return audio.record(seconds);
    },
    installUpgrade(defId: string) {
      const id = itemDef(defId as ItemDefId).id;
      const st = sim.getState();
      if (!st.installedUpgrades.includes(id)) st.installedUpgrades.push(id);
    },
    placeShip(x, z, yawRad, speedMs) {
      sim.placeShipForTest(x, z, yawRad, speedMs);
      // Un salto de sitio no se interpola: se publican dos poses iguales para que la vista no arrastre el barco.
      const pose = sim.getState().ship;
      if (pose) {
        shipView.pushTick(pose, sim.getState().controls);
        shipView.pushTick(pose, sim.getState().controls);
      }
    },
  });
}

// Compila de una vez los programas de todos los materiales (islas, rocas, puerto incluidos): si no, el primer
// frame omite lo que aún no compiló y el mundo aparece con retraso.
renderer.compile(scene, camera);
// Primer frame dibujado antes de arrancar el bucle: a partir de aquí `ready` es true.
render(1);
ready = true;

let lastNow: number | null = null;
function frame(now: number): void {
  requestAnimationFrame(frame);
  renderClockS = now / 1000;
  const frameDelta = lastNow === null ? 0 : Math.min((now - lastNow) / 1000, MAX_FRAME_DELTA_S);
  lastNow = now;
  frameDeltaS = frameDelta;

  // El ratón llega por eventos (PointerLockInput). La cámara libre (F1) vuela con las teclas del frame.
  rig.update(frameDelta, pointer.pressedKeys);

  if (appPhase === 'menu') updateMenuOrbit(frameDelta);
  const simRunning = appPhase === 'playing' && !paused && !restarting;
  if (simRunning) {
    acc += frameDelta;
    let steps = 0;
    const t0 = performance.now();
    while (acc >= DT) {
      if (steps === MAX_STEPS_PER_FRAME) {
        acc = 0;
        break;
      }
      const tk0 = performance.now();
      stepOnce();
      pushPerf(perfSeries.simTickMs, performance.now() - tk0);
      acc -= DT;
      steps++;
    }
    perf.simMs = performance.now() - t0;
  }

  render(Math.min(1, acc / DT));
  const af = audioFrame(simRunning ? frameDelta : 0);
  if (af) audio.update(af);
}

/** Datos del audio de este frame, leídos de la sim y de la cámara. Solo lectura. */
/** Aplica los ajustes a la cámara, la entrada, el audio, la calidad y la sacudida. */
function applySettings(): void {
  camera.fov = settings.fovDeg;
  camera.updateProjectionMatrix();
  local.setLookOptions(settings.sensitivity, settings.invertY);
  shake.setStrength(settings.shakePct / 100);
  audio.setBusVolume('music', settings.volMusicPct / 100);
  audio.setBusVolume('sfx', settings.volSfxPct / 100);
  audio.setBusVolume('ambience', settings.volAmbiencePct / 100);
  audio.setBusVolume('ui', settings.volUiPct / 100);
  const q = qualityPlan(settings.quality, window.devicePixelRatio);
  renderer.setPixelRatio(q.pixelRatio);
  resize();
  lights.sun.shadow.mapSize.set(q.shadowMapPx, q.shadowMapPx);
  if (lights.sun.shadow.map) {
    lights.sun.shadow.map.dispose();
    lights.sun.shadow.map = null;
  }
}

/** Cambia el preset de luz y mar (dusk para el título, clear para jugar). */
function setLook(name: LookName): void {
  if (currentLook === name) return;
  currentLook = name;
  applyLookPreset(currentLook, scene, lookObjects);
}

/** Aplica una fase: muestra el título o la pausa, pausa el audio y suelta las teclas pegadas. */
function syncPhase(): void {
  mainMenu.hide();
  pauseOverlay.hide();
  if (appPhase === 'menu') mainMenu.show();
  else if (appPhase === 'paused') pauseOverlay.show();
  else settingsPanel.close();
  audio.setPaused(appPhase === 'paused');
  // Con el bloqueo activo el navegador manda los clics al canvas: el título y la pausa necesitan el puntero libre.
  if (appPhase !== 'playing' && pointer.locked) document.exitPointerLock();
  pointer.clear();
  if (appPhase !== 'menu') viewOverride = null;
  document.body.dataset.phase = appPhase;
}

/** Transición de fase (ui/pause.ts). La sim solo avanza en 'playing'. */
function flow(event: FlowEvent): void {
  const next = nextPhase(appPhase, event);
  if (next === appPhase) return;
  appPhase = next;
  syncPhase();
}

/** Resumen de la partida para la pantalla de resultados; null mientras sigue. */
function summaryOf(st: GameState): RunSummary | null {
  if (st.phase === 'playing') return null;
  const me = st.players.find((p) => p.id === LOCAL_PLAYER_ID);
  return {
    outcome: st.phase,
    timeS: st.timeS,
    holesOpened: runStats.holesOpened,
    holesPatched: runStats.holesPatched,
    enemiesKilled: runStats.enemiesKilled,
    doubloons: me?.inventory.doubloons ?? 0,
    structure: Math.max(0, Math.round(st.hull.structure)),
    kraken: runStats.kraken(st.phase),
  };
}

/** Nueva partida desde los resultados (Otra vez / Misma semilla): sin cambiar de fase, con el puntero pedido por el clic. */
function playAgain(seed: number): void {
  currentSeed = seed;
  setLook('clear');
  requestLock();
  void restartGame();
}

/** Zarpar: semilla (vacía = aleatoria), nueva Simulation con dispose de la anterior, y bloqueo del puntero. */
async function startFromMenu(text: string): Promise<void> {
  currentSeed = parseSeed(text) ?? randomSeed();
  setLook('clear');
  // El gesto del clic en Zarpar debe ser síncrono: el bloqueo se pide antes del await.
  requestLock();
  await restartGame();
  flow('start');
}

/** Menú (desde la pausa): vuelve al título con un mundo de fondo de la misma semilla. */
async function toMenu(): Promise<void> {
  setLook('dusk');
  await restartGame();
  flow('toMenu');
}

const menuOrbitTarget = new THREE.Vector3();
const menuOrbitPos = new THREE.Vector3();
let menuOrbitAngle = 0;
const menuOrbitView = { pos: menuOrbitPos, target: menuOrbitTarget, noFog: false };
/** Cámara lenta alrededor del barco para el título. Solo lee la sim; no la avanza. */
function updateMenuOrbit(dtS: number): void {
  menuOrbitAngle += TUNING.ui.menuOrbitRadPerS * dtS;
  const ship = sim.getState().ship?.pos ?? { x: 0, y: 0, z: 0 };
  menuOrbitTarget.set(ship.x, ship.y + 2, ship.z);
  menuOrbitPos.set(
    ship.x + TUNING.ui.menuOrbitRadiusM * Math.cos(menuOrbitAngle),
    ship.y + TUNING.ui.menuOrbitHeightM,
    ship.z + TUNING.ui.menuOrbitRadiusM * Math.sin(menuOrbitAngle),
  );
  viewOverride = menuOrbitView;
}

function audioFrame(dtS: number): AudioFrame | null {
  const st = sim.getState();
  if (!st.ship) return null;
  const q = st.ship.quat;
  const rollRad = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
  const cam = camera.position;
  let shoreDistM: number | null = null;
  let nearIsland: { x: number; z: number } | null = null;
  for (const isl of world.islands) {
    const d = Math.hypot(isl.x - cam.x, isl.z - cam.z) - isl.r;
    if (shoreDistM === null || d < shoreDistM) {
      shoreDistM = d;
      nearIsland = { x: isl.x, z: isl.z };
    }
  }
  camera.getWorldDirection(compassFwd);
  const storm = sim.stormAt(st.timeS);
  return {
    dtS,
    simTimeS: st.timeS,
    storm: storm ? { startS: storm.startS, durationS: storm.durationS } : null,
    stormOn: storm !== null,
    krakenOn: st.kraken !== null,
    krakenWarn: st.krakenArriveS !== null,
    shipPos: st.ship.pos,
    shipQuat: st.ship.quat,
    holes: st.hull.holes,
    apparentWindSpeedMs: st.controls.apparentWindSpeedMs,
    rollRad,
    shipVel: st.ship.linvel,
    shoreDistM,
    nearIsland,
    listener: { pos: { x: cam.x, y: cam.y, z: cam.z }, fwd: { x: compassFwd.x, y: compassFwd.y, z: compassFwd.z } },
  };
}
// Arranque: ajustes guardados y fase inicial (título o partida directa en modo prueba).
applySettings();
syncPhase();
requestAnimationFrame(frame);
