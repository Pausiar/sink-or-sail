import * as THREE from 'three';
import { Simulation } from '../sim/simulation';
import { DT } from '../sim/core/clock';
import { type LookName, LOOK_PRESETS, presetSunDirection } from '../shared/lookPresets';
import { TUNING } from '../shared/tuning';
import type { PlayerId } from '../shared/types';
import { WAVE_SCALE, waterHeightAt } from '../shared/waves';
import { CameraRig, isDebugFlyAllowed } from './render/camera';
import { applyLookPreset, createRenderer } from './render/renderer';
import { createSceneLights } from './render/lighting';
import { createSky } from './render/sky';
import { Ocean, type OceanParams } from './render/ocean';
import { ShipView } from './render/views/shipView';
import { PointerLockInput } from './input/pointerLock';
import { DebugBindings } from './input/bindings';
import { DebugHud } from './ui/debugHud';
import {
  type PerfSample,
  installTestHooks,
  sampleWaterHeightsGPU,
  type WaterProbeContext,
} from './testHooks';

/** Tope de ticks por frame de rAF; el acumulador sobrante se descarta (evita espiral de la muerte). */
const MAX_STEPS_PER_FRAME = 5;
/** Delta máximo de frame que entra en el acumulador (s). */
const MAX_FRAME_DELTA_S = 0.25;
/** Lejano de la cámara (m): el mar debe verse hasta el horizonte. */
const CAMERA_FAR_M = 12000;
/** Texto de ayuda que se oculta tras el primer clic. */
const HUD_TEXT =
  'Click: capturar ratón · WASD mover · Q/E bajar/subir · Shift rápido · F1 alternar cámara';

const canvas = document.getElementById('game');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('No se encontró el canvas #game');
}

const renderer = createRenderer(canvas);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, CAMERA_FAR_M);
const sky = createSky(scene);
const lights = createSceneLights(scene);
let currentLook: LookName = 'clear';
const lookObjects = { renderer, sky, lights };
applyLookPreset(currentLook, scene, lookObjects);

const ocean = new Ocean();
scene.add(ocean.mesh);

/** Jugador local: el que maneja el barco con las teclas de depuración (M3.5). */
const LOCAL_PLAYER_ID: PlayerId = 0;
const NO_KEYS: ReadonlySet<string> = new Set();
const debugBindings = new DebugBindings(() => input?.pressedKeys ?? NO_KEYS);

// Cámara: arranca en la vista lateral del barco. El vuelo de depuración (F1) solo existe en DEV o VITE_TEST.
const flyAllowed = isDebugFlyAllowed(import.meta.env);
const rig = new CameraRig(camera, flyAllowed);
rig.setPreset('ship-side');
const input = flyAllowed
  ? new PointerLockInput(canvas, {
      onKeyPress: (code) => {
        if (code === 'F1') rig.toggleDebugFly();
        debugBindings.onKeyPress(code);
      },
    })
  : null;
let debugHud: DebugHud | null = null;
if (flyAllowed) {
  // La cámara libre de depuración arranca activa (F1 la alterna).
  rig.toggleDebugFly();
  installHud(canvas);
  debugHud = new DebugHud(document.body);
}

/** Texto de ayuda superpuesto; desaparece tras el primer clic sobre el canvas. */
function installHud(target: HTMLCanvasElement): void {
  const hud = document.createElement('div');
  hud.textContent = HUD_TEXT;
  hud.style.cssText =
    'position:fixed;left:12px;bottom:12px;padding:6px 10px;font:13px system-ui,sans-serif;' +
    'color:#fff;background:rgba(0,0,0,0.35);border-radius:4px;pointer-events:none;user-select:none;';
  document.body.appendChild(hud);
  target.addEventListener('click', () => hud.remove(), { once: true });
}

function resize(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

window.addEventListener('resize', resize);
resize();

// La semilla la elige el cliente (única excepción a "sin Math.random": solo para elegir semilla).
const seed = 1 + Math.floor(Math.random() * (2 ** 31 - 2));
const sim = await Simulation.create(seed);
sim.setWeather(WAVE_SCALE.clear, TUNING.waves.startWindDirRad);
sim.spawnShip({ keelYM: -TUNING.ship.draftM });
sim.addPlayer({
  id: LOCAL_PLAYER_ID,
  entityId: sim.entityIds.create(),
  inputSource: debugBindings,
  cosmetics: [],
  isLocal: true,
});
const shipView = new ShipView();
scene.add(shipView.group);
{
  const pose = sim.getState().ship;
  if (pose) shipView.pushTick(pose, sim.getState().controls);
}

let acc = 0;
/** Reloj de render (s, del rAF): solo mueve el gualdrapeo de la vela. */
let renderClockS = 0;
let paused = false;
let ready = false;
let frames = 0;
const perf: PerfSample = { simMs: 0, renderMs: 0, frames: 0 };

/** Avanza un tick de sim con la entrada del jugador local y guarda la pose del barco para la interpolación. */
function stepOnce(): void {
  sim.step(new Map([[LOCAL_PLAYER_ID, debugBindings.sample(sim.getState().tick + 1)]]));
  const pose = sim.getState().ship;
  if (pose) shipView.pushTick(pose, sim.getState().controls);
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
function oceanParams(): OceanParams {
  const p = LOOK_PRESETS[currentLook];
  const st = sim.getState();
  return {
    waveScale: st.waveScale,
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

/** Dibuja el cielo, el océano y la escena. `alpha` = fracción del tick entre la pose previa y la actual del barco. */
function render(alpha: number): void {
  const t0 = performance.now();
  // La cúpula de cielo sigue a la cámara para que nunca quede atrás del radio de la cúpula.
  sky.mesh.position.copy(camera.position);
  shipView.update(alpha, renderClockS);
  ocean.update(camera, sim.getState().timeS, oceanParams());
  debugHud?.update(sim.getState().controls);
  renderer.render(scene, camera);
  perf.renderMs = performance.now() - t0;
  frames += 1;
  perf.frames = frames;
}

if (import.meta.env.DEV || import.meta.env.VITE_TEST === '1') {
  const probe: WaterProbeContext = {
    renderer,
    scene,
    ocean,
    sky,
    params: oceanParams,
    timeS: () => sim.getState().timeS,
    occluders: [shipView.group],
  };
  installTestHooks({
    get ready() {
      return ready;
    },
    get seed() {
      return sim.getState().seed;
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
      // Tras step se dibuja la pose actual (alpha 1), no la interpolada.
      render(1);
    },
    state() {
      return JSON.parse(JSON.stringify(sim.getState()));
    },
    hash() {
      return sim.hash();
    },
    events() {
      return sim.drainEvents();
    },
    setWind(dirRad: number, speed: number) {
      sim.setWind(dirRad, speed);
    },
    perf() {
      return { ...perf };
    },
    camera(preset) {
      rig.setPreset(preset);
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
  });
}

// Primer frame dibujado antes de arrancar el bucle: a partir de aquí `ready` es true.
render(1);
ready = true;

let lastNow: number | null = null;
function frame(now: number): void {
  requestAnimationFrame(frame);
  renderClockS = now / 1000;
  const frameDelta = lastNow === null ? 0 : Math.min((now - lastNow) / 1000, MAX_FRAME_DELTA_S);
  lastNow = now;

  if (input) {
    const mouse = input.consumeMouseDelta();
    rig.look(mouse.dx, mouse.dy);
    rig.update(frameDelta, input.pressedKeys);
  }

  if (!paused) {
    acc += frameDelta;
    let steps = 0;
    const t0 = performance.now();
    while (acc >= DT) {
      if (steps === MAX_STEPS_PER_FRAME) {
        acc = 0;
        break;
      }
      stepOnce();
      acc -= DT;
      steps++;
    }
    perf.simMs = performance.now() - t0;
  }

  render(Math.min(1, acc / DT));
}
requestAnimationFrame(frame);
