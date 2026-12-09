import * as THREE from 'three';
import { type LookPreset, type SunDirection, SKY_LOOK } from '../../shared/lookPresets';

/** Radio de la cúpula; el vértice se proyecta con z = w, así que queda siempre en el plano lejano. */
const DOME_RADIUS = 500;

/** Cúpula de cielo: malla para la escena y copia para generar el entorno PMREM. */
export interface SkyDome {
  /** Malla añadida a la escena principal. */
  readonly mesh: THREE.Mesh;
  /** Escena mínima con la cúpula, para PMREMGenerator.fromScene. */
  readonly envScene: THREE.Scene;
  readonly material: THREE.ShaderMaterial;
}

const vertexShader = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  // Solo rotación de la vista: la cúpula no se traslada con la cámara.
  vec4 p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunVisibility;
uniform float uDiskCos;
uniform float uDiskEdge;
uniform float uDiskGain;
uniform float uHaloPower;
uniform float uHaloGain;
uniform float uHorizonCurve;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  // Gradiente horizonte -> cenit. Bajo el horizonte se usa el color del horizonte (igual que la niebla).
  float up = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(up, uHorizonCurve));
  // Disco y halo solar.
  float cosSun = dot(d, uSunDir);
  float disk = smoothstep(uDiskCos, uDiskCos + uDiskEdge, cosSun) * uDiskGain;
  float halo = pow(max(cosSun, 0.0), uHaloPower) * uHaloGain;
  col += uSunColor * (disk + halo) * uSunVisibility;
  gl_FragColor = vec4(col, 1.0);
  // Sin tone mapping: en three la niebla se aplica tras el tone mapping, así que el horizonte
  // del cielo debe salir con el mismo valor que la niebla para no dejar línea dura.
  #include <colorspace_fragment>
}
`;

/** Crea la cúpula de cielo y la añade a la escena. */
export function createSky(scene: THREE.Scene): SkyDome {
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color() },
      uSunVisibility: { value: 1 },
      uDiskCos: { value: SKY_LOOK.sunDiskCos },
      uDiskEdge: { value: SKY_LOOK.sunDiskEdge },
      uDiskGain: { value: SKY_LOOK.sunDiskGain },
      uHaloPower: { value: SKY_LOOK.haloPower },
      uHaloGain: { value: SKY_LOOK.haloGain },
      uHorizonCurve: { value: SKY_LOOK.horizonCurve },
    },
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });

  const geometry = new THREE.SphereGeometry(DOME_RADIUS, 32, 16);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  scene.add(mesh);

  const envMesh = new THREE.Mesh(geometry, material);
  const envScene = new THREE.Scene();
  envScene.add(envMesh);

  return { mesh, envScene, material };
}

/** Aplica un preset y la dirección del sol a la cúpula. */
export function updateSky(sky: SkyDome, preset: LookPreset, sunDir: SunDirection): void {
  const u = sky.material.uniforms;
  (u.uZenith!.value as THREE.Color).set(preset.zenithColor);
  (u.uHorizon!.value as THREE.Color).set(preset.fogColor);
  (u.uSunColor!.value as THREE.Color).set(preset.sunColor);
  (u.uSunDir!.value as THREE.Vector3).set(sunDir[0], sunDir[1], sunDir[2]);
  u.uSunVisibility!.value = preset.sunVisibility;
}
