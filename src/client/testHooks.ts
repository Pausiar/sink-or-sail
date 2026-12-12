/** Ganchos de prueba expuestos como `window.__game`. Se instalan solo desde main.ts en DEV o VITE_TEST=1. */
import * as THREE from 'three';
import type { LookName } from '../shared/lookPresets';
import type { AudioStats } from './audio/audioEngine';
import type { CameraPresetName } from './render/camera';
import type { Ocean, OceanParams } from './render/ocean';
import type { SkyDome } from './render/sky';
import type { FxRecord } from './render/fx/hitFx';

/** Muestras crudas de la sonda de rendimiento (M14.1): se acumulan por frame y se vacían con perfDrain(). */
export interface PerfSeries {
  /** Ms de sim por tick (cada llamada a stepOnce del bucle de frame). */
  simTickMs: number[];
  /** Ms de renderer.render(scene, camera) por frame (solo la escena principal, sin manos). */
  renderCallMs: number[];
  /** Llamadas de dibujo por frame (escena principal). */
  drawCalls: number[];
  /** Triángulos por frame (escena principal). */
  triangles: number[];
}

/** Tiempos medidos por el cliente (ms). */
export interface PerfSample {
  /** Tiempo gastado en la sim en el último frame (o en la última llamada a step). */
  simMs: number;
  /** Tiempo de render del último frame. */
  renderMs: number;
  /** Frames de rAF renderizados desde el arranque. */
  frames: number;
  /** Llamadas de dibujo de la escena principal en el último frame (incluye sombras). */
  drawCalls: number;
  /** Triángulos dibujados por la escena principal en el último frame (incluye sombras; mide el efecto del LOD). */
  triangles: number;
}

/** Punto del plano horizontal (m). */
export interface WaterPoint {
  x: number;
  z: number;
}

/** Pose de cámara y del casco tal como quedaron en el último frame dibujado (M4.3, medida de jitter). */
export interface RenderPose {
  /** Frames de rAF renderizados hasta esta lectura (para no contar dos veces el mismo frame). */
  frame: number;
  camera: { pos: [number, number, number]; quat: [number, number, number, number] };
  ship: { pos: [number, number, number]; quat: [number, number, number, number] };
}

/** Contrato de `window.__game`. */
export interface GameHooks {
  /** true cuando la sim está creada y se ha dibujado el primer frame. */
  readonly ready: boolean;
  readonly seed: number;
  /** Fase de la aplicación: 'menu' (título), 'playing' (partida) o 'paused' (pausa). */
  appPhase(): 'menu' | 'playing' | 'paused';
  /** Veces que se pidió el bloqueo del puntero con gesto (Zarpar, Seguir, P). */
  pointerLockRequests(): number;
  /** true mientras se ven la cinemática o los resultados de fin de partida. */
  resultsVisible(): boolean;
  /** Fuerza el fin de partida en el estado vivo (solo pruebas): derrota por estructura o victoria. */
  forceEnd(kind: 'won' | 'lost'): void;
  /** Geometrías y texturas vivas en el renderer (renderer.info.memory). */
  renderMemory(): { geometries: number; textures: number };
  /** Copia de los ajustes vigentes (esquema de ui/settings.ts). */
  settings(): Record<string, number | boolean | string>;
  pause(): void;
  resume(): void;
  /** Avanza n ticks de sim de forma síncrona (funciona en pausa) y renderiza. */
  step(n: number): void;
  /** Copia JSON del estado de la sim. */
  state(): unknown;
  hash(): number;
  /** Eventos de la sim desde la última lectura (p. ej. AnchorDropped, ShipJolt). */
  events(): unknown[];
  /** Fija el viento del barco (solo pruebas): dirRad hacia donde sopla (rad, sobre (x, z)), speed en m/s. */
  setWind(dirRad: number, speed: number): void;
  /** Modo de depuración: las teclas R/F/X y flechas mandan la vela, el timón y el ancla sin puesto (solo pruebas). */
  debugDirectControl(on: boolean): void;
  perf(): PerfSample;
  /** Devuelve las muestras crudas acumuladas desde la última llamada y las vacía (M14.1). */
  perfDrain(): PerfSeries;
  /** Coloca la cámara en un preset fijo (PLAN.md §1.4). */
  camera(preset: CameraPresetName): void;
  /** Cámara de inspección en coordenadas de la sim (capturas de M5). noFog quita la niebla para vistas aéreas. */
  lookFrom(pos: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }, noFog?: boolean): void;
  /** Coloca al jugador local en una pose (solo capturas, M4.6). Pies en el marco indicado; la vista no interpola el salto. */
  placePlayer(pose: { frame: 'deck' | 'world'; feet: { x: number; y: number; z: number }; yaw: number; pitch: number }): void;
  /** Pose de la cámara y del casco del último frame dibujado (M4.3). */
  renderPose(): RenderPose;
  /** Cambia el look (cielo, sol, niebla, exposición y escala de olas). */
  look(name: LookName): void;
  /** Altura del agua en CPU (waterHeightAt) con el tiempo de la sim, waveScale y windDir actuales. */
  waterHeightCPU(x: number, z: number): number;
  /** Altura del agua en GPU en cada punto (ver sampleWaterHeightsGPU). */
  sampleWaterGPU(points: WaterPoint[]): number[];
  /** Abre agujeros en ranuras (M6.6, solo pruebas): escribe en el estado vivo de la sim, sin choque ni enfriamiento. */
  openHoles(holes: readonly { slotId: number; size: 'small' | 'medium' | 'large' }[]): void;
  /** Fija los litros de la bodega y la masa de agua en la sim (M6.6, solo pruebas). */
  setFloodL(liters: number): void;
  /** Marca las ranuras con parche (M6.6, solo pruebas): la sim aún no tiene ese campo (M6.4). */
  setPatched(slotIds: readonly number[]): void;
  /** Simulaciones liberadas con dispose() al reiniciar con R (M6.7, solo pruebas). */
  disposedSims(): number;
  /** Teletransporta el barco (solo pruebas, M6.7): (x, z) con rumbo `yawRad` (0 = +z) y `speedMs` hacia proa. */
  placeShip(x: number, z: number, yawRad: number, speedMs: number): void;
  /** Estantería de muestra con todos los objetos (solo DEV y pruebas, M7.5): visual, fuera de la sim. */
  spawnShowcase(): { readonly count: number; readonly center: { readonly x: number; readonly y: number; readonly z: number } };
  /** Resalta una pieza de la estantería por su índice, o quita el resaltado con null (M7.5, solo pruebas). */
  highlightShowcase(index: number | null): void;
  /** Pone objetos en las ranuras del jugador local (solo pruebas, M7.5): sin tope de cantidad, para capturas del inventario. */
  giveItems(defIds: readonly string[]): void;
  /** Instala una mejora del barco sin pasar por el montaje (solo pruebas, M11.3): farol, catalejo, bomba... */
  installUpgrade(defId: string): void;
  /** Medidas del audio (M12.1): estado del contexto, nodos vivos, voces y picos/RMS por bus. null antes del primer gesto. */
  audio(): AudioStats | null;
  /** Graba `seconds` s del máster con MediaRecorder y devuelve el WebM en base64 (M12.1). */
  audioRecord(seconds: number): Promise<string>;
  /** Pulsa o suelta el botón primario (golpe) del jugador local, como un clic izquierdo (solo pruebas). */
  primary(on: boolean): void;
  /** Efectos de golpe disparados (M8.4): contadores y registro por tick de sim. */
  fx(): { readonly hits: number; readonly misses: number; readonly log: readonly FxRecord[] };
  /** Coloca un enemigo (solo pruebas, M9.5) a distM metros por delante del jugador local; devuelve su id. */
  spawnEnemy(kind: 'serpent' | 'skeleton', distM: number): number;
  /** Avanza el director hasta t segundos sin física (M10.1): ataques de tiburón, aviso y llegada del kraken. */
  setTime(timeS: number): void;
  /** Vistas de enemigos dibujadas en el último frame, y golpes recibidos por el jugador local (M9.5). */
  enemyStats(): {
    readonly skeletons: number;
    readonly serpents: number;
    readonly debris: number;
    readonly awake: number;
    readonly skipped: number;
    readonly playerHits: number;
  };
  /** Amenazas del mar dibujadas en el último frame (M10.4): tiburones, tentáculos, ojo, burbujas, lluvia y destello. */
  threatStats(): {
    readonly sharks: number;
    readonly sharkJumps: number;
    readonly tentaclesUp: number;
    readonly tentaclesDrawn: number;
    readonly eyeVisible: boolean;
    readonly bubbles: number;
    readonly rainStreaks: number;
    readonly flash: number;
  };
  /** Viñeta de daño (0 a 1) y golpes recibidos (M9.5). */
  hudState(): { readonly vignette: number; readonly damageHits: number };
  /** Pide la ranura cosmética 0 (cabeza), 1 (cara) o 2 (manos) del jugador local, como la tecla 1–3 del selector (M11.3). */
  cosmeticSlot(index: number): void;
  /** Estado del espejo en el último frame: selector abierto, si el avatar se dibuja y qué cosmético muestra (M11.3). */
  mirrorState(): {
    readonly selectorOpen: boolean;
    readonly avatarOn: boolean;
    readonly hat: string | null;
    readonly face: string | null;
    readonly hands: string | null;
  };
}

declare global {
  interface Window {
    __game?: GameHooks;
  }
}

/** Instala `window.__game`. El llamador decide la condición (DEV o VITE_TEST). */
export function installTestHooks(hooks: GameHooks): void {
  window.__game = hooks;
}

/** Lado de la lectura cenital de altura (px). Constante de prueba, no de diseño. */
const PROBE_SIZE_PX = 256;
/** Lado del área cubierta por la lectura cenital (m), centrada en el origen. */
const PROBE_EXTENT_M = 64;
const PROBE_HALF_M = PROBE_EXTENT_M / 2;
/** Altura de la cámara cenital (m); el océano está en y = 0 y el rango de vista llega hasta 0. */
const PROBE_CAMERA_Y_M = 100;

/** Datos del océano que necesita la lectura GPU. */
export interface WaterProbeContext {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly ocean: Ocean;
  readonly sky: SkyDome;
  /** Parámetros por frame del océano vigentes (sin cámara). */
  params(): OceanParams;
  /** Tiempo de la sim (s), el mismo que usa el render del océano. */
  timeS(): number;
  /** Objetos que no deben aparecer en la lectura (el barco taparía el mar y falsearía la altura). */
  readonly occluders?: readonly THREE.Object3D[];
}

/**
 * Altura del agua en GPU en los puntos pedidos. Renderiza el océano con HEIGHT_OUTPUT desde una
 * cámara ortográfica cenital a un render target Float de PROBE_SIZE_PX² que cubre
 * PROBE_EXTENT_M², lee los píxeles e interpola bilinealmente entre centros de píxel.
 * Restaura siempre el estado de render (salida de altura, cielo, render target), incluso si falla.
 * Lanza un Error si falta EXT_color_buffer_float (WebGL2 sin extensión de punto flotante).
 */
export function sampleWaterHeightsGPU(ctx: WaterProbeContext, points: readonly WaterPoint[]): number[] {
  const gl = ctx.renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float')) {
    throw new Error('EXT_color_buffer_float no disponible: no se puede leer la altura del océano en GPU');
  }
  for (const p of points) {
    if (Math.abs(p.x) > PROBE_HALF_M || Math.abs(p.z) > PROBE_HALF_M) {
      throw new RangeError(`punto (${p.x}, ${p.z}) fuera de la lectura de ${PROBE_EXTENT_M} m`);
    }
  }

  const n = PROBE_SIZE_PX;
  const rt = new THREE.WebGLRenderTarget(n, n, { type: THREE.FloatType, format: THREE.RGBAFormat });
  const cam = new THREE.OrthographicCamera(-PROBE_HALF_M, PROBE_HALF_M, PROBE_HALF_M, -PROBE_HALF_M, 0.1, 500);
  cam.position.set(0, PROBE_CAMERA_Y_M, 0);
  cam.up.set(0, 0, -1);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();

  const skyWasVisible = ctx.sky.mesh.visible;
  const occluders = ctx.occluders ?? [];
  const occluderWasVisible = occluders.map((o) => o.visible);
  const buf = new Float32Array(n * n * 4);
  try {
    ctx.ocean.update(cam, ctx.timeS(), ctx.params());
    ctx.ocean.setHeightOutput(true);
    ctx.sky.mesh.visible = false;
    for (const o of occluders) o.visible = false;
    ctx.renderer.setRenderTarget(rt);
    ctx.renderer.clear();
    ctx.renderer.render(ctx.scene, cam);
    ctx.renderer.readRenderTargetPixels(rt, 0, 0, n, n, buf);
  } finally {
    ctx.renderer.setRenderTarget(null);
    ctx.sky.mesh.visible = skyWasVisible;
    occluders.forEach((o, i) => (o.visible = occluderWasVisible[i]!));
    ctx.ocean.setHeightOutput(false);
    rt.dispose();
  }

  const v = new THREE.Vector3();
  return points.map((p) => {
    // Coordenadas de píxel continuas: el centro del píxel i está en i (readPixels, origen abajo-izquierda).
    v.set(p.x, 0, p.z).project(cam);
    const fx = ((v.x + 1) / 2) * n - 0.5;
    const fy = ((v.y + 1) / 2) * n - 0.5;
    const x0 = clampIndex(Math.floor(fx), n);
    const y0 = clampIndex(Math.floor(fy), n);
    const x1 = clampIndex(x0 + 1, n);
    const y1 = clampIndex(y0 + 1, n);
    const tx = Math.min(1, Math.max(0, fx - x0));
    const ty = Math.min(1, Math.max(0, fy - y0));
    const h = (ix: number, iy: number): number => buf[(iy * n + ix) * 4]!;
    const top = h(x0, y0) + (h(x1, y0) - h(x0, y0)) * tx;
    const bottom = h(x0, y1) + (h(x1, y1) - h(x0, y1)) * tx;
    return top + (bottom - top) * ty;
  });
}

/** Limita un índice de píxel al rango válido [0, n-1]. */
function clampIndex(i: number, n: number): number {
  return Math.min(n - 1, Math.max(0, i));
}
