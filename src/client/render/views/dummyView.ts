// Saco de práctica (PLAN.md M8.4, solo vista): un poste en cubierta y el saco colgado, en la posición que da
// `dummyCenter` de la sim. Coordenadas locales del barco: el grupo del barco lo lleva a la escena.
import * as THREE from 'three';
import { dummyCenter } from '../../../sim/items/dummy';
import type { DummyState } from '../../../sim/core/state';
import { SHIP_SHAPE } from '../../../sim/ship/shipShape';
import { TUNING } from '../../../shared/tuning';

export class DummyView {
  readonly mesh = new THREE.Group();
  private readonly sackMat = new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.9 });
  private readonly postMat = new THREE.MeshStandardMaterial({ color: 0x5a3b22, roughness: 0.8 });
  private readonly sackGeo = new THREE.CylinderGeometry(0.2, 0.24, 0.8, 14);
  private readonly postGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.9, 8);
  private readonly sack: THREE.Mesh;

  constructor() {
    const c = TUNING.combat.dummy;
    const post = new THREE.Mesh(this.postGeo, this.postMat);
    post.position.set(c.x, SHIP_SHAPE.deckY + 0.95, c.z);
    this.sack = new THREE.Mesh(this.sackGeo, this.sackMat);
    this.mesh.add(post, this.sack);
  }

  /** Coloca el saco según el estado de la sim (null = no hay saco). */
  update(d: DummyState | null): void {
    this.mesh.visible = d !== null;
    if (!d) return;
    const p = dummyCenter(d);
    this.sack.position.set(p.x, p.y, p.z);
  }

  dispose(): void {
    this.sackGeo.dispose();
    this.postGeo.dispose();
    this.sackMat.dispose();
    this.postMat.dispose();
  }
}
