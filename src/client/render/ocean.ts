import * as THREE from 'three';
import { LOOK_PRESETS, type SunDirection } from '../../shared/lookPresets';
import { buildOceanShaders, createOceanUniforms, type OceanUniforms } from './oceanShader';

/** Parámetros por frame del océano. Los colores son cadenas hex como en los presets. */
export interface OceanParams {
  waveScale: number;
  windDir: number;
  sunDir: SunDirection;
  sunColor: string;
  fogColor: string;
  fogDensity: number;
  /** Color del cenit del cielo, para el reflejo. Por defecto el del preset 'clear'. */
  zenithColor?: string;
  /** Visibilidad del sol (0 = oculto). Por defecto 1. */
  sunVisibility?: number;
}

/** Constantes de malla (render, no números de diseño). */
const CELLS = 64; // celdas por lado de cada anillo: 64x64 celdas, 65x65 vértices
const RING_COUNT = 7; // anillos concéntricos
const BASE_CELL_M = 2; // celda del anillo 0 (paso de snap mínimo)

/**
 * Océano en anillos LOD concéntricos. Cada anillo es un cuadrado de CELLS x CELLS celdas que
 * comparten una misma geometría unitaria y se escalan por su celda. El anillo i tiene celda
 * BASE_CELL_M * 2^i (anillo 0: 2 m, extensión 128 m; anillo 6: 128 m, extensión 8192 m).
 * Los anillos se solapan (no hay huecos): los exteriores quedan bajo los interiores con
 * polygonOffset, así no aparecen costuras ni grietas y no hace falta regenerar índices.
 * Cada anillo sigue a la cámara con su propio paso de snap (su celda), para que los vértices
 * caigan siempre en la misma rejilla mundial y no naden.
 */
export class Ocean {
  /** Grupo con los anillos. Añadirlo a la escena. */
  readonly mesh: THREE.Group;
  private readonly uniforms: OceanUniforms;
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly rings: THREE.Mesh[] = [];
  private readonly geometry: THREE.BufferGeometry;
  private readonly cells: number[] = [];

  constructor() {
    this.mesh = new THREE.Group();
    this.uniforms = createOceanUniforms();
    this.geometry = buildUnitGridGeometry();
    const shaders = buildOceanShaders();

    for (let i = 0; i < RING_COUNT; i++) {
      // Un material por anillo (solo para su polygonOffset) con los mismos uniforms compartidos.
      const material = new THREE.ShaderMaterial({
        vertexShader: shaders.vertexShader,
        fragmentShader: shaders.fragmentShader,
        uniforms: this.uniforms,
        fog: false,
        toneMapped: true,
      });
      if (i > 0) {
        // Los anillos exteriores quedan detrás de los interiores en el mismo plano.
        material.polygonOffset = true;
        material.polygonOffsetFactor = 1;
        material.polygonOffsetUnits = 2 * i;
      }
      const ring = new THREE.Mesh(this.geometry, material);
      ring.frustumCulled = false;
      ring.renderOrder = i;
      const cell = BASE_CELL_M * 2 ** i;
      this.cells.push(cell);
      ring.scale.set(cell, 1, cell);
      this.mesh.add(ring);
      this.materials.push(material);
      this.rings.push(ring);
    }
  }

  /** Sigue a la cámara (snap por celda de cada anillo) y fija los uniforms del frame. */
  update(camera: THREE.Camera, timeS: number, params: OceanParams): void {
    const u = this.uniforms;
    u.uTime!.value = timeS;
    u.uWaveScale!.value = params.waveScale;
    u.uWindDir!.value = params.windDir;
    (u.uSunDir!.value as THREE.Vector3).set(params.sunDir[0], params.sunDir[1], params.sunDir[2]);
    (u.uSunColor!.value as THREE.Color).set(params.sunColor);
    u.uSunVisibility!.value = params.sunVisibility ?? 1;
    (u.uFogColor!.value as THREE.Color).set(params.fogColor);
    u.uFogDensity!.value = params.fogDensity;
    (u.uZenithColor!.value as THREE.Color).set(params.zenithColor ?? LOOK_PRESETS.clear.zenithColor);

    for (let i = 0; i < this.rings.length; i++) {
      const cell = this.cells[i]!;
      const ring = this.rings[i]!;
      ring.position.set(snap(camera.position.x, cell), 0, snap(camera.position.z, cell));
    }
  }

  /** Alterna la salida de altura (HEIGHT_OUTPUT) en todos los anillos. */
  setHeightOutput(on: boolean): void {
    for (const m of this.materials) {
      m.defines = on ? { HEIGHT_OUTPUT: '' } : {};
      m.needsUpdate = true;
    }
  }

  /** Libera geometría y materiales. */
  dispose(): void {
    this.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}

/** Redondea x al múltiplo más cercano de step. */
function snap(x: number, step: number): number {
  return Math.round(x / step) * step;
}

/** Rejilla unitaria CELLS x CELLS centrada en el origen (posiciones en x,z; y = 0). */
function buildUnitGridGeometry(): THREE.BufferGeometry {
  const n = CELLS + 1;
  const positions = new Float32Array(n * n * 3);
  const half = CELLS / 2;
  for (let v = 0; v < n; v++) {
    for (let u = 0; u < n; u++) {
      const o = (v * n + u) * 3;
      positions[o] = u - half;
      positions[o + 1] = 0;
      positions[o + 2] = v - half;
    }
  }
  const indices = new Uint32Array(CELLS * CELLS * 6);
  let k = 0;
  for (let v = 0; v < CELLS; v++) {
    for (let u = 0; u < CELLS; u++) {
      const a = v * n + u; // (u, v)
      const b = (v + 1) * n + u; // (u, v+1)
      const c = v * n + u + 1; // (u+1, v)
      const d = (v + 1) * n + u + 1; // (u+1, v+1)
      // Triángulos con normal +Y (anti-horario visto desde arriba).
      indices[k++] = a;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = d;
      indices[k++] = c;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}
