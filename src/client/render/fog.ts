import * as THREE from 'three';
import type { LookPreset } from '../../shared/lookPresets';

/**
 * Aplica la niebla exponencial del preset a la escena.
 * Reutiliza la instancia existente si ya es FogExp2 para no crear objetos por cambio de look.
 */
export function applyFog(scene: THREE.Scene, preset: LookPreset): THREE.FogExp2 {
  if (scene.fog instanceof THREE.FogExp2) {
    scene.fog.color.set(preset.fogColor);
    scene.fog.density = preset.fogDensity;
    return scene.fog;
  }
  const fog = new THREE.FogExp2(preset.fogColor, preset.fogDensity);
  scene.fog = fog;
  return fog;
}
