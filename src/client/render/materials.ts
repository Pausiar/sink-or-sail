// Materiales PBR del barco (solo cliente). Las texturas salen de proceduralTextures.ts.
import * as THREE from 'three';
import { createClothTexture, createWoodTexture, TEX } from './proceduralTextures';

/** Juego de materiales del barco. */
export interface ShipMaterials {
  /** Casco exterior: madera de tablones. */
  readonly hull: THREE.MeshStandardMaterial;
  /** Cubierta: madera algo más clara. */
  readonly deck: THREE.MeshStandardMaterial;
  /** Interior de bodega: madera más oscura. */
  readonly hold: THREE.MeshStandardMaterial;
  /** Metal: cabrestante, herrajes, aros. */
  readonly metal: THREE.MeshStandardMaterial;
  /** Vela y lona enrollada. */
  readonly sail: THREE.MeshStandardMaterial;
  /** Espejo de la bodega. */
  readonly mirror: THREE.MeshStandardMaterial;
  /** Agujeros y sombras de imbornal (casi negro). */
  readonly dark: THREE.MeshStandardMaterial;
}

/** Colores base de los materiales (sRGB). */
const COLORS = {
  hull: [120, 78, 44] as [number, number, number],
  deck: [150, 104, 62] as [number, number, number],
  hold: [96, 62, 36] as [number, number, number],
} as const;

/** Crea los materiales del barco. Sus texturas se generan una vez por llamada. */
export function createShipMaterials(): ShipMaterials {
  const hullMap = createWoodTexture(TEX.seedWood, COLORS.hull);
  const deckMap = createWoodTexture(TEX.seedDeckWood, COLORS.deck);
  const holdMap = createWoodTexture(TEX.seedHoldWood, COLORS.hold);
  const clothMap = createClothTexture(TEX.seedCloth);

  return {
    hull: new THREE.MeshStandardMaterial({ map: hullMap, roughness: 0.82, metalness: 0, side: THREE.DoubleSide }),
    deck: new THREE.MeshStandardMaterial({ map: deckMap, roughness: 0.78, metalness: 0, side: THREE.DoubleSide }),
    hold: new THREE.MeshStandardMaterial({ map: holdMap, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }),
    metal: new THREE.MeshStandardMaterial({ color: '#5b6168', roughness: 0.42, metalness: 0.85 }),
    sail: new THREE.MeshStandardMaterial({ map: clothMap, roughness: 0.95, metalness: 0, side: THREE.DoubleSide }),
    mirror: new THREE.MeshStandardMaterial({ color: '#c9dde6', roughness: 0.08, metalness: 0.9 }),
    dark: new THREE.MeshStandardMaterial({ color: '#15100c', roughness: 1, metalness: 0 }),
  };
}

/** Libera texturas y materiales. */
export function disposeShipMaterials(m: ShipMaterials): void {
  for (const mat of Object.values(m)) {
    mat.map?.dispose();
    mat.dispose();
  }
}
