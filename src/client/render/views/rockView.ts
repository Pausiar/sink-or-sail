// Vista de las rocas (PLAN.md M5.4): icosaedros deformados por ruido, centrados en el nivel del mar
// (mitad emergida). Cuatro variantes de geometría, cada una como InstancedMesh (cuatro llamadas de dibujo).
// Posiciones y radios vienen de WorldSpec (rockGroups y reef); el RNG es el de la sim, por índice.

import * as THREE from 'three';
import { hash32, Rng } from '../../../sim/core/rng';
import type { RockSpec, WorldSpec } from '../../../sim/world/worldGen';
import { deformUnitGeometry, ISLAND_VIEW } from './islandView';

/** Constantes visuales de las rocas (no son números de juego). */
export const ROCK_VIEW = {
  color: ISLAND_VIEW.rockColor,
  variants: 4,
  /** Detalle del icosaedro (2 = 320 caras). */
  detail: 2,
  /** Amplitud (fracción del radio) y frecuencia del ruido de deformación. */
  deformAmp: 0.22,
  deformFreq: 1.6,
  /** Altura relativa del eje vertical frente al horizontal. */
  heightScale: 0.7,
  /** Variación de brillo por instancia (fracción). */
  shadeJitter: 0.15,
} as const;

/** Lista plana de rocas del mundo: alrededor de islas, sueltas en mar abierto y arrecife del puerto. */
export function allRocks(spec: WorldSpec): RockSpec[] {
  return [...spec.rockGroups.flatMap((g) => g.rocks), ...spec.reef];
}

/** Rocas: una geometría por variante, con instancias en (x, 0, z) y escala (r, 0,7 r, r). */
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
      const geo = new THREE.IcosahedronGeometry(1, ROCK_VIEW.detail);
      deformUnitGeometry(geo, 101 + 17 * v, ROCK_VIEW.deformAmp, ROCK_VIEW.deformFreq);
      geo.scale(1, ROCK_VIEW.heightScale, 1);
      geo.computeVertexNormals();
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
