import * as THREE from 'three';
import { Simulation } from '../sim/simulation';
import { DT } from '../sim/core/clock';
import type { PlayerInputFrame } from '../sim/players/inputFrame';
import { wrapAngle } from '../shared/math';
import type { PlayerId } from '../shared/types';
import { type PerfSample, installTestHooks } from './testHooks';

/** Tope de ticks por frame de rAF; el acumulador sobrante se descarta (evita espiral de la muerte). */
const MAX_STEPS_PER_FRAME = 5;
/** Delta máximo de frame que entra en el acumulador (s). */
const MAX_FRAME_DELTA_S = 0.25;

const canvas = document.getElementById('game');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('No se encontró el canvas #game');
}

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1d3b5a);

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
camera.position.set(0, 1.5, 4);
camera.lookAt(0, 0, 0);

const cube = new THREE.Mesh(
  new THREE.BoxGeometry(1.5, 1.5, 1.5),
  new THREE.MeshNormalMaterial(),
);
scene.add(cube);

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

/** Ángulo del spinner al inicio del último tick, para interpolar al renderizar. */
let prevSpinAngle = sim.getState().spinAngle;
let acc = 0;
let paused = false;
let ready = false;
let frames = 0;
const perf: PerfSample = { simMs: 0, renderMs: 0, frames: 0 };

function noInputs(): Map<PlayerId, PlayerInputFrame> {
  return new Map();
}

/** Avanza un tick de sim, guardando el ángulo previo para interpolar. */
function stepOnce(): void {
  prevSpinAngle = sim.getState().spinAngle;
  sim.step(noInputs());
}

/** Avanza n ticks y mide el tiempo de sim. */
function stepTicks(n: number): void {
  const t0 = performance.now();
  for (let i = 0; i < n; i++) stepOnce();
  perf.simMs = performance.now() - t0;
}

/** Dibuja con alpha en [0,1): 0 = estado actual de sim, cerca de 1 = casi el siguiente tick. */
function render(alpha: number): void {
  const t0 = performance.now();
  const s = sim.getState();
  const angle = wrapAngle(prevSpinAngle + wrapAngle(s.spinAngle - prevSpinAngle) * alpha);
  cube.rotation.set(0, angle, 0);
  renderer.render(scene, camera);
  perf.renderMs = performance.now() - t0;
  frames += 1;
  perf.frames = frames;
}

if (import.meta.env.DEV || import.meta.env.VITE_TEST === '1') {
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
      prevSpinAngle = sim.getState().spinAngle;
      render(0);
    },
    state() {
      return JSON.parse(JSON.stringify(sim.getState()));
    },
    hash() {
      return sim.hash();
    },
    events() {
      return [];
    },
    perf() {
      return { ...perf };
    },
  });
}

// Primer frame dibujado antes de arrancar el bucle: a partir de aquí `ready` es true.
render(0);
ready = true;

let lastNow: number | null = null;
function frame(now: number): void {
  requestAnimationFrame(frame);
  const frameDelta = lastNow === null ? 0 : (now - lastNow) / 1000;
  lastNow = now;

  if (!paused) {
    acc += Math.min(frameDelta, MAX_FRAME_DELTA_S);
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

  render(paused ? 0 : acc / DT);
}
requestAnimationFrame(frame);
