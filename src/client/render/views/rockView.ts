// Vista de las rocas (PLAN.md M5.4): icosaedros deformados por ruido, centrados en el nivel del mar
// (mitad emergida). Cuatro variantes de geometría, cada una como InstancedMesh (cuatro llamadas de dibujo).
// Posiciones y radios vienen de WorldSpec (rockGroups y reef); el RNG es el de la sim, por índice.

import * as THREE from 'three';
import { hash32, Rng } from '../../../sim/core/rng';
import type { RockSpec, WorldSpec } from '../../../sim/world/worldGen';
import { ISLAND_VIEW, valueNoise3 } from './islandView';

/**
 * Constantes visuales de las rocas (no son números de juego). La forma visual debe caber en el colisor, que es
 * una esfera de radio r centrada en y = 0: el ruido sólo hunde la superficie y la cima queda en r.
 */
export const ROCK_VIEW = {
  color: ISLAND_VIEW.rockColor,
  variants: 4,
  /** Detalle del icosaedro (2 = 320 caras). */
  detail: 2,
  /** Hundimiento máximo (fracción de r) y frecuencia del ruido: radio = 1 − deformAmp · ruido, ruido en [0, 1]. */
  deformAmp: 0.22,
  deformFreq: 1.6,
  /** Escala vertical (1 = la cima llega a r; con 0,7 la cima queda a 0,7 r y `scene-audit` lo marca). */
  heightScale: 1,
  /** Variación de brillo por instancia (fracción). */
  shadeJitter: 0.15,
} as const;

/** Lista plana de rocas del mundo: alrededor de islas, sueltas en mar abierto y arrecife del puerto. */
export function allRocks(spec: WorldSpec): RockSpec[] {
  return [...spec.rockGroups.flatMap((g) => g.rocks), ...spec.reef];
}

/**
 * Geometría unitaria de una roca: icosaedro girado para que un vértice apunte a +Y (así la cima es un vértice,
 * y = 1) y hundido por ruido determinista. El vértice del polo no se mueve; el resto nunca sale de la esfera unitaria.
 */
function rockGeometry(seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, ROCK_VIEW.detail);
  const pos = geo.getAttribute('position');
  let top = 0;
  for (let i = 1; i < pos.count; i++) if (pos.getY(i) > pos.getY(top)) top = i;
  const pole = new THREE.Vector3().fromBufferAttribute(pos, top).normalize();
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(pole, new THREE.Vector3(0, 1, 0)));

  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (v.y > 1 - 1e-4) continue;
    const n = valueNoise3(v.x * ROCK_VIEW.deformFreq + 10, v.y * ROCK_VIEW.deformFreq + 10, v.z * ROCK_VIEW.deformFreq + 10, seed);
    const r = 1 - ROCK_VIEW.deformAmp * n;
    pos.setXYZ(i, v.x * r, v.y * r, v.z * r);
  }
  pos.needsUpdate = true;
  geo.scale(1, ROCK_VIEW.heightScale, 1);
  geo.computeVertexNormals();
  return geo;
}

/** Rocas: una geometría por variante, con instancias en (x, 0, z) y escala r (uniforme). */
export class RocksView {
  readonly group = new THREE.Group();
  /** Número de rocas dibujadas (para pruebas y capturas). */
  readonly count: number;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly material: THREE.MeshStandardMaterial;

  constructor(spec: WorldSpec) {
    const rocks = allRocks(spec);
    this.count = rocks.length;
    this.material = new THREE.MeshStandardMaterial({ color: ROCK_VIEW.color, roughness: 0.92, flatShading: true });

    const variants: THREE.BufferGeometry[] = [];
    for (let v = 0; v < ROCK_VIEW.variants; v++) {
      const geo = rockGeometry(101 + 17 * v);
      variants.push(geo);
      this.geometries.push(geo);
    }

    const buckets: { rock: RockSpec; rng: Rng }[][] = variants.map(() => []);
    rocks.forEach((rock, i) => {
      const rng = new Rng(hash32(`rock:${spec.seed}:${i}`));
      const v = Math.floor(rng.next() * ROCK_VIEW.variants) % ROCK_VIEW.variants;
      buckets[v]!.push({ rock, rng });
    });

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const tint = new THREE.Color();
    variants.forEach((geo, v) => {
      const items = buckets[v]!;
      if (items.length === 0) return;
      const mesh = new THREE.InstancedMesh(geo, this.material, items.length);
      items.forEach(({ rock, rng }, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng.range(0, 2 * Math.PI));
        // Centro en el nivel del mar: la mitad de la roca queda fuera del agua.
        pos.set(rock.x, 0, rock.z);
        scale.set(rock.r, rock.r, rock.r);
        mesh.setMatrixAt(i, m.compose(pos, q, scale));
        const k = 1 + ROCK_VIEW.shadeJitter * (2 * rng.next() - 1);
        mesh.setColorAt(i, tint.setScalar(k));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.group.add(mesh);
    });
  }

  /** Libera geometrías y material. */
  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.material.dispose();
  }
}
