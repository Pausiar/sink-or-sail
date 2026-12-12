import * as THREE from 'three';
import { LOOK_PRESETS, type SunDirection } from '../../shared/lookPresets';
import { buildOceanShaders, createOceanUniforms, OCEAN_SHORE_MAX, type OceanUniforms } from './oceanShader';

/** Parámetros por frame del océano. Los colores son cadenas hex como en los presets. */
export interface OceanParams {
  waveScale: number;
  windDir: number;
  sunDir: SunDirection;
  sunColor: string;
  fogColor: string;
  fogDensity: number;
  /** Oscurecimiento del agua 0..1 (aviso del kraken, M10.4). */
  dread?: number;
  /** Color del cenit del cielo, para el reflejo. Por defecto el del preset 'clear'. */
  zenithColor?: string;
  /** Visibilidad del sol (0 = oculto). Por defecto 1. */
  sunVisibility?: number;
  /** Inversa de la matriz del barco (mundo a local del casco). Si existe, el océano no se pinta dentro del casco. */
  hullInverse?: THREE.Matrix4 | null;
  /** Islas próximas (x, z, radio) en coordenadas de vista, para la espuma de orilla. Máx. OCEAN_SHORE_MAX. */
  shoreCircles?: readonly { x: number; z: number; r: number }[];
}

/** Constantes de malla (render, no números de diseño). */
const CELLS = 64; // celdas por lado de cada anillo: 64x64 celdas, 65x65 vértices
const RING_COUNT = 7; // anillos concéntricos
const BASE_CELL_M = 2; // celda del anillo 0 (paso de snap mínimo)
/** Valor de hueco vacío: con min > max el descarte nunca se activa. */
const EMPTY = 1e9;

/**
 * Océano en anillos LOD concéntricos. Cada anillo es un cuadrado de CELLS x CELLS celdas que
 * comparten una misma geometría unitaria y se escalan por su celda. El anillo i tiene celda
 * BASE_CELL_M * 2^i (anillo 0: 2 m, extensión 128 m; anillo 6: 128 m, extensión 8192 m).
 * El anillo i dibuja su cuadrado menos el cuadrado del anillo i-1 (descarte en fragment shader),
 * con el hueco encogido una celda del anillo i-1 para tapar grietas de muestreo en el borde.
 * Así no hace falta regenerar índices. El centro de cada anillo se redondea a su propia celda,
 * para que sus vértices caigan siempre en la misma rejilla mundial.
 */
export class Ocean {
  /** Grupo con los anillos. Añadirlo a la escena. */
  readonly mesh: THREE.Group;
  private readonly uniforms: OceanUniforms;
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly rings: THREE.Mesh[] = [];
  private readonly geometry: THREE.BufferGeometry;
  private readonly cells: number[] = [];
  /** Uniforms de hueco de cada anillo (uHoleMin/uHoleMax); el anillo 0 no tiene hueco. */
  private readonly holeUniforms: { min: THREE.Vector2; max: THREE.Vector2 }[] = [];

  constructor() {
    this.mesh = new THREE.Group();
    this.uniforms = createOceanUniforms();
    this.geometry = buildUnitGridGeometry();
    const shaders = buildOceanShaders();

    for (let i = 0; i < RING_COUNT; i++) {
      const cell = BASE_CELL_M * 2 ** i;
      // Hueco vacío por defecto (min > max nunca descarta). Cada anillo tiene su propio hueco y
      // comparte el resto de uniforms por referencia.
      const hole = { min: new THREE.Vector2(EMPTY, EMPTY), max: new THREE.Vector2(-EMPTY, -EMPTY) };
      this.holeUniforms.push(hole);
      const material = new THREE.ShaderMaterial({
        vertexShader: shaders.vertexShader,
        fragmentShader: shaders.fragmentShader,
        uniforms: { ...this.uniforms, uHoleMin: { value: hole.min }, uHoleMax: { value: hole.max } },
        fog: false,
        toneMapped: true,
      });
      const ring = new THREE.Mesh(this.geometry, material);
      ring.frustumCulled = false;
      ring.renderOrder = i;
      ring.scale.set(cell, 1, cell);
      this.cells.push(cell);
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
    u.uDread!.value = params.dread ?? 0;
    (u.uZenithColor!.value as THREE.Color).set(params.zenithColor ?? LOOK_PRESETS.clear.zenithColor);
    u.uHullMaskOn!.value = params.hullInverse ? 1 : 0;
    const shores = (params.shoreCircles ?? []).slice(0, OCEAN_SHORE_MAX);
    shores.forEach((c, i) => (u.uShore!.value as THREE.Vector4[])[i]!.set(c.x, c.z, c.r, 0));
    u.uShoreCount!.value = shores.length;
    if (params.hullInverse) (u.uHullInverse!.value as THREE.Matrix4).copy(params.hullInverse);

    // Centro de cada anillo: su celda. El hueco del anillo i es el cuadrado completo del anillo i-1.
    for (let i = 0; i < this.rings.length; i++) {
      const cell = this.cells[i]!;
      const ring = this.rings[i]!;
      const cx = snap(camera.position.x, cell);
      const cz = snap(camera.position.z, cell);
      ring.position.set(cx, 0, cz);
      if (i > 0) {
        // El hueco se encoge una celda del anillo interior: la franja que queda solapada tapa las
        // grietas de muestreo en el borde (el solape es de la misma superficie, sin costuras).
        const prev = this.rings[i - 1]!;
        const prevCell = this.cells[i - 1]!;
        const half = (CELLS / 2) * prevCell - prevCell;
        const hole = this.holeUniforms[i]!;
        hole.min.set(prev.position.x - half, prev.position.z - half);
        hole.max.set(prev.position.x + half, prev.position.z + half);
      }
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
