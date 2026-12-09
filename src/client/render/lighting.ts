import * as THREE from 'three';
import { type LookPreset, type SunDirection, SKY_LOOK } from '../../shared/lookPresets';

/** Luces de la escena: sol direccional y luz hemisférica. */
export interface SceneLights {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
}

/** Crea las luces y las añade a la escena. Sus valores se fijan con updateLights. */
export function createSceneLights(scene: THREE.Scene): SceneLights {
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SKY_LOOK.shadowMapSize, SKY_LOOK.shadowMapSize);
  const cam = sun.shadow.camera;
  cam.left = -SKY_LOOK.shadowHalfExtent;
  cam.right = SKY_LOOK.shadowHalfExtent;
  cam.top = SKY_LOOK.shadowHalfExtent;
  cam.bottom = -SKY_LOOK.shadowHalfExtent;
  cam.updateProjectionMatrix();
  // El target debe estar en la escena para que su matriz se actualice.
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  scene.add(hemi);

  return { sun, hemi };
}

/** Aplica color, intensidad y posición del sol según el preset. */
export function updateLights(lights: SceneLights, preset: LookPreset, sunDir: SunDirection): void {
  const { sun, hemi } = lights;
  const d = SKY_LOOK.sunDistance;
  sun.color.set(preset.sunColor);
  sun.intensity = preset.sunIntensity;
  sun.position.set(sunDir[0] * d, sunDir[1] * d, sunDir[2] * d);
  sun.target.position.set(0, 0, 0);
  sun.target.updateMatrixWorld();

  hemi.color.set(preset.hemiSkyColor);
  hemi.groundColor.set(preset.hemiGroundColor);
  hemi.intensity = preset.hemiIntensity;
}
