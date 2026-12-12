import * as THREE from 'three';
import { hash01 } from '../views/enemyViews';

/** Trazos de lluvia: pool fijo; la intensidad solo cambia cuántos se dibujan (setDrawRange). Sin azar: posiciones por hash. */
const STREAK_CAP = 600;
const BOX_M = 60;
const BOX_H_M = 30;
const FALL_MS = 22;
const STREAK_M = 1.1;

export class RainView {
  private readonly geo: THREE.BufferGeometry;
  private readonly mesh: THREE.LineSegments;
  private readonly pos: Float32Array;
  private drawn = 0;

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(STREAK_CAP * 2 * 3);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({ color: 0xb8c4cc, transparent: true, opacity: 0.45, depthWrite: false });
    this.mesh = new THREE.LineSegments(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** `center` sigue a la cámara; `intensity` 0..1 (0 = sin lluvia). */
  update(center: { x: number; y: number; z: number }, intensity: number, renderTimeS: number): void {
    const n = Math.round(Math.min(1, Math.max(0, intensity)) * STREAK_CAP);
    this.mesh.visible = n > 0;
    if (n === 0) {
      this.drawn = 0;
      return;
    }
    for (let i = 0; i < n; i++) {
      const x0 = (hash01(i * 4) - 0.5) * 2 * BOX_M;
      const z0 = (hash01(i * 4 + 1) - 0.5) * 2 * BOX_M;
      const phase = hash01(i * 4 + 2);
      const fall = (renderTimeS * FALL_MS + phase * BOX_H_M) % BOX_H_M;
      const yTop = center.y + BOX_H_M / 2 - fall;
      const o = i * 6;
      this.pos[o] = center.x + x0;
      this.pos[o + 1] = yTop;
      this.pos[o + 2] = center.z + z0;
      this.pos[o + 3] = center.x + x0 - 0.15;
      this.pos[o + 4] = yTop - STREAK_M;
      this.pos[o + 5] = center.z + z0;
    }
    this.geo.setDrawRange(0, n * 2);
    this.geo.attributes.position!.needsUpdate = true;
    this.drawn = n;
  }

  getDrawn(): number {
    return this.drawn;
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
