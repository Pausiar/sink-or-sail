// Agua de la bodega (solo cliente, M6.6). Un plano con shader sencillo cuyo nivel sale de `hull.floodL`.
// El plano es horizontal en MUNDO: su altura se calcula en coordenadas locales del barco (inclinado en local) a partir
// de la normal `q⁻¹·ŷ`. Cada vértice se limita a la sección interior del casco, así que el agua no asoma por la piel
// (no es visible desde fuera). Coordenadas locales: el mesh se añade al grupo de ShipView.
import * as THREE from 'three';
import { TUNING } from '../../../shared/tuning';
import { hullHalfWidthAt, SHIP_SHAPE } from '../../../sim/ship/shipShape';
import { SHIP_LOOK } from './shipView';

/** Constantes visuales del agua de bodega (no son números de juego). */
export const FLOOD_LOOK = {
  /** Divisiones del plano en x (ancho de la bodega) y en z (eslora de la bodega). */
  gridX: 12,
  gridZ: 14,
  /** Margen a cada lado de la piel al recortar el plano (m). */
  insetM: 0.03,
  /** Tope del agua bajo la cubierta (m): el agua a 6000 L llega casi a la cubierta. */
  topMarginM: 0.05,
  deepColor: '#14384a',
  shallowColor: '#3f8196',
  opacity: 0.88,
} as const;

const VERT = /* glsl */ `
varying vec3 vLocal;
varying vec3 vNormalV;
varying vec3 vViewV;
void main() {
  vLocal = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewV = -mv.xyz;
  vNormalV = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform float uOpacity;
varying vec3 vLocal;
varying vec3 vNormalV;
varying vec3 vViewV;
void main() {
  // Rizado sencillo: dos ondas cruzadas en coordenadas del barco, que se mueven con el tiempo de render.
  float r = 0.5 + 0.25 * sin(vLocal.x * 9.0 + uTime * 1.4) * sin(vLocal.z * 7.0 - uTime * 1.1)
          + 0.25 * sin((vLocal.x + vLocal.z) * 17.0 + uTime * 2.3);
  float fres = pow(1.0 - abs(dot(normalize(vNormalV), normalize(vViewV))), 3.0);
  vec3 col = mix(uDeep, uShallow, clamp(r, 0.0, 1.0) * 0.6 + fres * 0.4);
  gl_FragColor = vec4(col, uOpacity);
}
`;

/** Nivel del agua en la bodega: fracción de los litros respecto al hundimiento, sobre el suelo de la bodega. */
export function floodLevelLocalY(floodL: number): number {
  const f = Math.min(1, Math.max(0, floodL / TUNING.flood.sinkL));
  const floorY = SHIP_SHAPE.hold.floorY;
  return floorY + f * (SHIP_SHAPE.hold.topY - FLOOD_LOOK.topMarginM - floorY);
}

/** Plano de agua de la bodega. `mesh` se añade al grupo del barco. */
export class FloodView {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly qInv = new THREE.Quaternion();
  private readonly upLocal = new THREE.Vector3();

  constructor() {
    const nx = FLOOD_LOOK.gridX;
    const nz = FLOOD_LOOK.gridZ;
    const count = (nx + 1) * (nz + 1);
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    const index: number[] = [];
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < nx; j++) {
        const a = k * (nx + 1) + j;
        const b = a + 1;
        const c = a + (nx + 1);
        const d = c + 1;
        index.push(a, c, b, b, c, d);
      }
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(this.normals, 3));
    this.geometry.setIndex(index);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color(FLOOD_LOOK.deepColor) },
        uShallow: { value: new THREE.Color(FLOOD_LOOK.shallowColor) },
        uOpacity: { value: FLOOD_LOOK.opacity },
      },
      transparent: true,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'flood';
    // El plano cambia cada frame: el radio de culling no se recalcula, así que no se usa culling.
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /**
   * Actualiza el nivel. `q` = orientación del barco (grupo de ShipView, ya interpolada), `nowS` = reloj de render (s).
   * El agua se muestra solo si hay litros; si el barco está casi volcado se oculta (el modelo no aplica).
   */
  update(floodL: number, q: THREE.Quaternion, nowS: number): void {
    if (floodL <= 0) {
      this.mesh.visible = false;
      return;
    }
    // Normal del plano horizontal del mundo, expresada en coordenadas locales: n = q⁻¹·ŷ.
    this.qInv.copy(q).invert();
    this.upLocal.set(0, 1, 0).applyQuaternion(this.qInv);
    const ny = this.upLocal.y;
    if (ny < 0.2) {
      this.mesh.visible = false;
      return;
    }
    const levelY = floodLevelLocalY(floodL);
    const hold = SHIP_SHAPE.hold;
    const floorY = hold.floorY;
    const topY = hold.topY - FLOOD_LOOK.topMarginM;
    const hwIn = hold.widthM / 2 - SHIP_LOOK.holdWallThicknessM;
    const zFrom = hold.centerZM - hold.lengthM / 2 + SHIP_LOOK.boxWallThicknessM;
    const zTo = hold.centerZM + hold.lengthM / 2 - SHIP_LOOK.boxWallThicknessM;
    const nx = FLOOD_LOOK.gridX;
    const nz = FLOOD_LOOK.gridZ;
    const nxL = this.upLocal.x;
    const nzL = this.upLocal.z;
    // Plano horizontal en mundo que pasa por (0, levelY, 0): y(x, z) = levelY − (nx·x + nz·z) / ny.
    const heightAt = (x: number, z: number): number => levelY - (nxL * x + nzL * z) / ny;
    let v = 0;
    for (let k = 0; k <= nz; k++) {
      const z = zFrom + ((zTo - zFrom) * k) / nz;
      for (let j = 0; j <= nx; j++) {
        const x = -hwIn + (2 * hwIn * j) / nx;
        const h = heightAt(x, z);
        const inside =
          h > floorY && h < topY && Math.abs(x) <= Math.min(hwIn, hullHalfWidthAt(h, z) - FLOOD_LOOK.insetM);
        if (inside) {
          this.positions[v * 3] = x;
          this.positions[v * 3 + 1] = h;
        } else {
          // Vértice fuera de la sección del casco: se pliega al centro de la bodega, en el mismo plano.
          this.positions[v * 3] = 0;
          this.positions[v * 3 + 1] = Math.min(topY, Math.max(floorY, heightAt(0, z)));
        }
        this.positions[v * 3 + 2] = z;
        this.normals[v * 3] = this.upLocal.x;
        this.normals[v * 3 + 1] = this.upLocal.y;
        this.normals[v * 3 + 2] = this.upLocal.z;
        v++;
      }
    }
    this.geometry.attributes.position!.needsUpdate = true;
    this.geometry.attributes.normal!.needsUpdate = true;
    this.material.uniforms.uTime!.value = nowS;
    this.mesh.visible = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
