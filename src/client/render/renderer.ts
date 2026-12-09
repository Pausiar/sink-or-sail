import * as THREE from 'three';
import {
  LOOK_PRESETS,
  type LookName,
  type LookPreset,
  presetSunDirection,
} from '../../shared/lookPresets';
import { applyFog } from './fog';
import { type SceneLights, updateLights } from './lighting';
import { type SkyDome, updateSky } from './sky';

/** Objetos de escena que necesita applyLookPreset. */
export interface LookObjects {
  readonly renderer: THREE.WebGLRenderer;
  readonly sky: SkyDome;
  readonly lights: SceneLights;
}

/** Crea el renderer WebGL con tone mapping ACES, sRGB y sombras PCF (PCFSoftShadowMap está retirado en r187). No fija tamaño ni pixel ratio. */
export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = LOOK_PRESETS.clear.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

/** Render target PMREM vigente de cada escena, para liberarlo al regenerar. */
const envTargets = new WeakMap<THREE.Scene, THREE.WebGLRenderTarget>();

/** Regenera el PMREM del cielo y lo asigna como scene.environment. Libera el anterior. */
function regenerateEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene, sky: SkyDome): void {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(sky.envScene, 0, 0.1, 1000);
  pmrem.dispose();
  envTargets.get(scene)?.dispose();
  envTargets.set(scene, target);
  scene.environment = target.texture;
}

/**
 * Aplica un look completo: cielo, sol, luz hemisférica, niebla, exposición y entorno PMREM.
 * Devuelve el preset aplicado.
 */
export function applyLookPreset(name: LookName, scene: THREE.Scene, objects: LookObjects): LookPreset {
  const preset = LOOK_PRESETS[name];
  const sunDir = presetSunDirection(preset);
  updateSky(objects.sky, preset, sunDir);
  updateLights(objects.lights, preset, sunDir);
  applyFog(scene, preset);
  objects.renderer.toneMappingExposure = preset.exposure;
  regenerateEnvironment(objects.renderer, scene, objects.sky);
  return preset;
}
