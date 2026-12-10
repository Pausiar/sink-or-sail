// Vista de los agujeros del casco (solo cliente, M6.6). Un agujero = decal oscuro astillado + astillas, por fuera y
// por dentro del casco; un parche = 1–3 tablas clavadas en cruz sobre el agujero. Las ranuras son SHIP_SHAPE.holeSlots
// y el estado sale de `hull.holes` (M6.1). Coordenadas locales del barco: el grupo se añade a ShipView.group.
// Sin Math.random: el aspecto de cada agujero sale de `clientHash01(índice, sal)`.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { HoleSize, HoleState } from '../../../sim/core/state';
import { type HoleSlot, SHIP_SHAPE } from '../../../sim/ship/shipShape';
import { SHIP_LOOK } from './shipView';

/**
 * Constantes visuales de agujeros. `areaM2` copia la tabla de tamaños de PLAN.md §2.4 (solo para dibujar el radio
 * del decal; la sim usa sus propios valores). Las astillas y tablas no son números de juego.
 */
export const HOLE_LOOK = {
  areaM2: { small: 0.12, medium: 0.3, large: 0.65 } as Record<HoleSize, number>,
  /** Separación del decal respecto al casco (m): evita z-fighting con la piel. */
  decalOffsetM: 0.012,
  /** Número de vértices del contorno astillado del decal. */
  outlineVertices: 16,
  /** Astillas por agujero según el tamaño. */
  splintersBySize: { small: 4, medium: 7, large: 10 } as Record<HoleSize, number>,
  /** Tablas del parche según el tamaño (1–3, en cruz). */
  planksBySize: { small: 1, medium: 2, large: 3 } as Record<HoleSize, number>,
  /** Longitud de la tabla respecto al diámetro del agujero, grosor y ancho (m). */
  plankLengthFactor: 1.25,
  plankThicknessM: 0.025,
  plankWidthM: 0.1,
  /** Espesor de la pared de la bodega: debe coincidir con SHIP_LOOK.holdWallThicknessM (ver shipView.ts). */
  holdWallOffsetM: 0.005,
} as const;

/** Número pseudoaleatorio determinista en [0, 1) a partir de un índice y una sal (RNG propio del cliente). */
export function clientHash01(index: number, salt: number): number {
  let h = Math.imul(index ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 0x27d4eb2d, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Radio (m) de un agujero de área `areaM2`, con forma circular equivalente. */
export function holeRadiusM(size: HoleSize): number {
  return Math.sqrt(HOLE_LOOK.areaM2[size] / Math.PI);
}

/** Base ortonormal (t1, t2) del plano tangente a la normal `n` (unitaria). */
function tangentBasis(n: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
  const ref = Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const t1 = new THREE.Vector3().crossVectors(n, ref).normalize();
  const t2 = new THREE.Vector3().crossVectors(n, t1).normalize();
  return [t1, t2];
}

/** Normal hacia fuera de la ranura, en coordenadas locales del barco. */
function slotNormal(slot: HoleSlot): THREE.Vector3 {
  return new THREE.Vector3(slot.normal.x, slot.normal.y, slot.normal.z).normalize();
}

/**
 * Ancla interior de una ranura: bajo la flotación, la cara interior de la piel (normal hacia dentro del casco);
 * sobre la flotación, la cara de la pared de la bodega más cercana (la cavidad entre pared y piel no se ve).
 */
function innerAnchor(slot: HoleSlot, outward: THREE.Vector3): { p: THREE.Vector3; n: THREE.Vector3 } {
  if (slot.belowWaterline) {
    const p = new THREE.Vector3(slot.position.x, slot.position.y, slot.position.z).addScaledVector(outward, -HOLE_LOOK.decalOffsetM);
    return { p, n: outward.clone().negate() };
  }
  const s = Math.sign(slot.position.x) || 1;
  const wallX = s * (SHIP_SHAPE.hold.widthM / 2 - SHIP_LOOK.holdWallThicknessM - HOLE_LOOK.holdWallOffsetM);
  return { p: new THREE.Vector3(wallX, slot.position.y, slot.position.z), n: new THREE.Vector3(-s, 0, 0) };
}

/** Contorno astillado del decal: radio alternado con ruido por vértice (determinista por ranura). */
function outlineShape(radius: number, slotId: number): THREE.Shape {
  const shape = new THREE.Shape();
  const n = HOLE_LOOK.outlineVertices;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const spike = i % 2 === 0 ? 1 : 0.72;
    const r = radius * spike * (0.85 + 0.3 * clientHash01(i, slotId * 31 + 7));
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

/** Matriz que apoya una caja de ejes (x = largo, y = grosor, z = ancho) sobre la superficie con normal `n`. */
function boxOnSurface(center: THREE.Vector3, n: THREE.Vector3, along: THREE.Vector3): THREE.Matrix4 {
  const x = along.clone().normalize();
  const y = n.clone();
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(center);
}

/** Astillas en un plano: pequeñas cajas que salen de la piel, dispuestas en el disco del agujero. */
function splinterGeometry(center: THREE.Vector3, n: THREE.Vector3, radius: number, count: number, slotId: number, salt: number): THREE.BufferGeometry {
  const [t1, t2] = tangentBasis(n);
  const geos: THREE.BufferGeometry[] = [];
  for (let k = 0; k < count; k++) {
    const h1 = clientHash01(k, slotId * 131 + salt);
    const h2 = clientHash01(k, slotId * 131 + salt + 1);
    const h3 = clientHash01(k, slotId * 131 + salt + 2);
    const a = h1 * Math.PI * 2;
    const r = radius * (0.55 + 0.7 * h2);
    const dir = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a));
    const length = 0.07 + 0.09 * h3;
    const tilt = (h2 - 0.5) * 0.9;
    // Eje de la astilla: en el plano tangente, levantada `tilt` respecto a la piel.
    const perp = new THREE.Vector3().crossVectors(n, dir);
    const lift = n.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(perp, Math.sin(tilt)).normalize();
    // Punto de anclaje: sobre el disco, un poco fuera de la piel (la astilla asoma y no atraviesa el casco).
    const pos = center.clone().addScaledVector(dir, r).addScaledVector(n, 0.01 + 0.02 * h1);
    const x = dir.clone();
    const y = lift;
    const z = new THREE.Vector3().crossVectors(x, y).normalize();
    const geo = new THREE.BoxGeometry(length, 0.012, 0.012);
    geo.applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z).setPosition(pos));
    geos.push(geo);
  }
  const merged = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  if (!merged) throw new Error('splinterGeometry: no se pudieron unir las astillas');
  return merged;
}

/** Tablas del parche en cruz sobre el agujero (1–3 según el tamaño). */
function plankGeometry(center: THREE.Vector3, n: THREE.Vector3, radius: number, count: number): THREE.BufferGeometry {
  const [t1, t2] = tangentBasis(n);
  const geos: THREE.BufferGeometry[] = [];
  const len = 2 * radius * HOLE_LOOK.plankLengthFactor;
  for (let i = 0; i < count; i++) {
    const a = (i * Math.PI) / count;
    const dir = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a));
    const pos = center.clone().addScaledVector(n, HOLE_LOOK.decalOffsetM + HOLE_LOOK.plankThicknessM / 2 + 0.01);
    const geo = new THREE.BoxGeometry(len, HOLE_LOOK.plankThicknessM, HOLE_LOOK.plankWidthM);
    // Eje x = tabla, eje y = grosor (normal a la piel), z = ancho.
    geo.applyMatrix4(boxOnSurface(pos, n, dir));
    geos.push(geo);
  }
  const merged = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  if (!merged) throw new Error('plankGeometry: no se pudieron unir las tablas');
  return merged;
}

/** Registro de un agujero ya construido (una vez por ranura). */
interface SlotRecord {
  readonly group: THREE.Group;
  readonly patch: THREE.Group;
  readonly size: HoleSize;
  readonly geometries: THREE.BufferGeometry[];
}

/** Vista de los agujeros: un grupo por ranura abierta, creado la primera vez que se abre. */
export class HoleView {
  /** Grupo raíz. Añadirlo al grupo del barco (coordenadas locales). */
  readonly group: THREE.Group;
  private readonly records = new Map<number, SlotRecord>();
  /** Ranuras con parche. La sim aún no tiene el campo (M6.4): hoy solo lo fija el hook de pruebas. */
  private readonly patched = new Set<number>();
  private readonly decalMat: THREE.MeshStandardMaterial;
  private readonly splinterMat: THREE.MeshStandardMaterial;
  private readonly plankMat: THREE.MeshStandardMaterial;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'holes';
    this.decalMat = new THREE.MeshStandardMaterial({
      color: '#120c08',
      roughness: 1,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.splinterMat = new THREE.MeshStandardMaterial({ color: '#8a6238', roughness: 0.9, metalness: 0 });
    this.plankMat = new THREE.MeshStandardMaterial({ color: '#a57a48', roughness: 0.85, metalness: 0 });
  }

  /** Marca las ranuras con parche (1–3 tablas). Sustituye el conjunto anterior. */
  setPatched(slotIds: readonly number[]): void {
    this.patched.clear();
    for (const id of slotIds) this.patched.add(id);
  }

  /** Muestra los agujeros de `holes` y oculta el resto. Llamar una vez por frame tras la pose del barco. */
  update(holes: readonly HoleState[]): void {
    const open = new Map<number, HoleState>();
    for (const h of holes) open.set(h.slotId, h);
    for (const slot of SHIP_SHAPE.holeSlots) {
      const h = open.get(slot.id);
      const rec = this.records.get(slot.id);
      if (!h) {
        if (rec) rec.group.visible = false;
        continue;
      }
      let current = rec;
      if (!current || current.size !== h.size) {
        if (current) this.disposeRecord(slot.id, current);
        current = this.build(slot, h.size);
        this.records.set(slot.id, current);
        this.group.add(current.group);
      }
      current.group.visible = true;
      current.patch.visible = this.patched.has(slot.id);
    }
  }

  /** Libera geometrías (los materiales son de esta vista). */
  dispose(): void {
    for (const [id, rec] of this.records) this.disposeRecord(id, rec);
    this.records.clear();
    this.decalMat.dispose();
    this.splinterMat.dispose();
    this.plankMat.dispose();
  }

  private disposeRecord(_id: number, rec: SlotRecord): void {
    this.group.remove(rec.group);
    for (const g of rec.geometries) g.dispose();
  }

  private build(slot: HoleSlot, size: HoleSize): SlotRecord {
    const group = new THREE.Group();
    group.name = `hole-${slot.id}`;
    const patch = new THREE.Group();
    patch.name = `patch-${slot.id}`;
    const geometries: THREE.BufferGeometry[] = [];
    const radius = holeRadiusM(size);
    const n = slotNormal(slot);
    const center = new THREE.Vector3(slot.position.x, slot.position.y, slot.position.z);
    const outline = new THREE.ShapeGeometry(outlineShape(radius, slot.id));
    geometries.push(outline);

    // Por fuera: decal sobre la piel, mirando hacia fuera, con astillas en el disco.
    const outPos = center.clone().addScaledVector(n, HOLE_LOOK.decalOffsetM);
    const outDecal = new THREE.Mesh(outline, this.decalMat);
    outDecal.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    outDecal.position.copy(outPos);
    group.add(outDecal);
    const outSplinters = splinterGeometry(center, n, radius, HOLE_LOOK.splintersBySize[size], slot.id, 11);
    geometries.push(outSplinters);
    group.add(new THREE.Mesh(outSplinters, this.splinterMat));

    // Por dentro: decal y astillas en la cara interior (piel o pared de la bodega).
    const inner = innerAnchor(slot, n);
    const inDecal = new THREE.Mesh(outline, this.decalMat);
    inDecal.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), inner.n);
    inDecal.position.copy(inner.p.clone().addScaledVector(inner.n, HOLE_LOOK.decalOffsetM));
    group.add(inDecal);
    const inSplinters = splinterGeometry(inner.p, inner.n, radius, HOLE_LOOK.splintersBySize[size], slot.id, 23);
    geometries.push(inSplinters);
    group.add(new THREE.Mesh(inSplinters, this.splinterMat));

    // Parche: tablas en cruz sobre la piel exterior.
    const planks = plankGeometry(center, n, radius, HOLE_LOOK.planksBySize[size]);
    geometries.push(planks);
    patch.add(new THREE.Mesh(planks, this.plankMat));
    patch.visible = false;
    group.add(patch);

    return { group, patch, size, geometries };
  }
}

/** Posición de una ranura en coordenadas del mundo, con la pose interpolada del grupo del barco (ShipView.group). */
export function slotWorldPoint(slot: HoleSlot, group: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  return out.set(slot.position.x, slot.position.y, slot.position.z).applyQuaternion(group.quaternion).add(group.position);
}

/** Normal hacia fuera de una ranura en coordenadas del mundo. */
export function slotWorldOutward(slot: HoleSlot, group: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  return out.set(slot.normal.x, slot.normal.y, slot.normal.z).applyQuaternion(group.quaternion).normalize();
}
