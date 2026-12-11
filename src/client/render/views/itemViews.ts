// Vistas de objetos (PLAN.md M7.5): un modelo procedural por definición de `itemDefs`, un cofre con tapa articulada,
// el resaltado del objeto apuntado y la estantería de muestra (`__game.spawnShowcase()`, solo DEV y pruebas).
// Cada modelo es UNA malla: sus piezas se fusionan con colores de vértice y se comparten (geometría y material), así
// que un objeto cuesta una llamada de dibujo. Solo vista: no toca la sim (las consultas de apuntado son funciones puras
// de la sim).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CHEST_HEIGHT_M, ITEM_IDS, itemDef, type ItemDefId } from '../../../sim/items/itemDefs';
import { aimedChest, worldLookRay } from '../../../sim/items/chests';
import { pickWorldItem, pickWorldObject, lookRay } from '../../../sim/items/pickups';
import type { ChestState, GameState, PlayerState } from '../../../sim/core/state';

/** Color de cada pieza (hex). Paleta fija para que los objetos se lean de un vistazo. */
const C = {
  wood: 0x8a5a2b,
  darkWood: 0x4a2f1a,
  iron: 0x5d6168,
  steel: 0x9aa3ad,
  gold: 0xe0a82e,
  bronze: 0xb07a3a,
  brass: 0xc9a54a,
  cloth: 0xb3262e,
  sail: 0xf1ecdc,
  skin: 0xe0b48a,
  black: 0x1b1b1d,
  yellow: 0xf2d03b,
  green: 0x3c8d4a,
  blue: 0x2e5fa3,
  purple: 0x7e4bb0,
  glow: 0xffd27a,
  rum: 0x6b2c12,
  glass: 0x7fb88a,
  tar: 0x0e0e0f,
  paper: 0xeee6c8,
  wool: 0x8c7a5c,
  red: 0xc73a2e,
  white: 0xf4f4f0,
  grey: 0x8a8f96,
} as const;

/** Acumula piezas (geometrías con su transformación y color) y las fusiona en una sola geometría. */
class PartBuilder {
  private readonly parts: THREE.BufferGeometry[] = [];

  /** Añade una geometría en `pos` (m) con giro `rot` (rad, Euler XYZ) y color `color`. */
  add(g: THREE.BufferGeometry, color: number, pos: readonly number[] = [0, 0, 0], rot: readonly number[] = [0, 0, 0]): this {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(pos[0]!, pos[1]!, pos[2]!),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] ?? 0, rot[1] ?? 0, rot[2] ?? 0)),
      new THREE.Vector3(1, 1, 1),
    );
    const geo = g.clone();
    geo.deleteAttribute('uv');
    geo.applyMatrix4(m);
    const c = new THREE.Color(color);
    const n = geo.attributes.position!.count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(geo);
    return this;
  }

  box(w: number, h: number, d: number, color: number, pos?: readonly number[], rot?: readonly number[]): this {
    this.add(new THREE.BoxGeometry(w, h, d), color, pos, rot);
    return this;
  }

  cyl(rTop: number, rBot: number, h: number, color: number, pos?: readonly number[], rot?: readonly number[], seg = 12): this {
    this.add(new THREE.CylinderGeometry(rTop, rBot, h, seg), color, pos, rot);
    return this;
  }

  sphere(r: number, color: number, pos?: readonly number[], thetaLength = Math.PI): this {
    this.add(new THREE.SphereGeometry(r, 10, 8, 0, Math.PI * 2, 0, thetaLength), color, pos);
    return this;
  }

  torus(r: number, tube: number, color: number, pos?: readonly number[], rot?: readonly number[], arc = Math.PI * 2): this {
    this.add(new THREE.TorusGeometry(r, tube, 6, 14, arc), color, pos, rot);
    return this;
  }

  /** Geometría fusionada, centrada en el origen (el centro del objeto es el de la sim: suelo + altura / 2). */
  build(center = true): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false);
    if (!merged) throw new Error('itemViews: no se pudieron fusionar las piezas');
    if (center) merged.center();
    return merged;
  }
}

/** Forma de cada objeto: piezas en metros, lado largo sobre el eje x u z como en la mano. */
const MODELS: Record<ItemDefId, (b: PartBuilder) => void> = {
  fists: (b) => b.sphere(0.1, C.skin, [-0.12, 0, 0]).sphere(0.1, C.skin, [0.12, 0, 0]),
  oar: (b) => b.cyl(0.03, 0.03, 1.8, C.wood, [0, 0, 0], [0, 0, Math.PI / 2]).box(0.4, 0.04, 0.2, C.darkWood, [0.95, 0, 0]),
  pan: (b) => b.cyl(0.3, 0.3, 0.05, C.iron, [0, 0, 0]).box(0.05, 0.03, 0.5, C.darkWood, [0, 0, 0.5]),
  guitar: (b) =>
    b.cyl(0.2, 0.2, 0.08, C.wood, [0, 0, -0.2], [Math.PI / 2, 0, 0], 16)
      .cyl(0.15, 0.15, 0.08, C.wood, [0, 0, 0.0], [Math.PI / 2, 0, 0], 16)
      .box(0.06, 0.05, 0.6, C.darkWood, [0, 0, 0.5])
      .box(0.1, 0.04, 0.12, C.darkWood, [0, 0, 0.9]),
  ladle: (b) => b.sphere(0.12, C.steel, [0, 0, 0.15], Math.PI / 2).box(0.03, 0.03, 0.5, C.wood, [0, 0, -0.2]),
  swordfish: (b) =>
    b.cyl(0.08, 0.05, 0.8, C.grey, [0, 0, 0], [0, 0, Math.PI / 2])
      .cyl(0.02, 0.005, 0.6, C.steel, [0.7, 0, 0], [0, 0, Math.PI / 2], 6),
  handAnchor: (b) =>
    b.torus(0.25, 0.04, C.iron, [0, 0, -0.5], [Math.PI / 2, 0, 0])
      .box(0.06, 0.06, 1.0, C.iron, [0, 0, 0.1])
      .box(0.5, 0.06, 0.1, C.iron, [0, 0, 0.6]),
  guitarNeck: (b) => b.box(0.08, 0.06, 0.9, C.darkWood, [0, 0, 0]).box(0.14, 0.08, 0.2, C.wood, [0, 0, 0.55]),
  bagpipe: (b) =>
    b.sphere(0.22, C.wool, [0, 0, 0], Math.PI)
      .cyl(0.02, 0.02, 0.5, C.darkWood, [0.3, 0, 0], [0, 0, Math.PI / 2], 6)
      .cyl(0.02, 0.02, 0.4, C.darkWood, [-0.25, 0.1, 0.1], [0, 0, Math.PI / 2], 6),
  drum: (b) => b.cyl(0.2, 0.2, 0.2, C.red, [0, 0, 0]).cyl(0.21, 0.21, 0.02, C.paper, [0, 0.11, 0]),
  accordion: (b) =>
    b.box(0.4, 0.06, 0.3, C.red, [0, 0.07, 0]).box(0.4, 0.06, 0.3, C.black, [0, 0, 0]).box(0.4, 0.06, 0.3, C.red, [0, -0.07, 0]),
  trumpet: (b) =>
    b.torus(0.1, 0.02, C.brass, [0, 0, 0], [Math.PI / 2, 0, 0], Math.PI * 1.5)
      .cyl(0.09, 0.03, 0.22, C.brass, [0.2, 0, 0], [0, 0, Math.PI / 2]),
  ukulele: (b) => b.cyl(0.15, 0.15, 0.06, C.wood, [0, 0, -0.1], [Math.PI / 2, 0, 0], 16).box(0.05, 0.04, 0.4, C.darkWood, [0, 0, 0.3]),
  planks2: (b) => b.box(0.3, 0.05, 1.2, C.wood, [0, -0.025, 0]).box(0.3, 0.05, 1.2, C.wood, [0, 0.025, 0]),
  planks3: (b) =>
    b.box(0.3, 0.05, 1.2, C.wood, [0, -0.05, 0]).box(0.3, 0.05, 1.2, C.wood, [0, 0, 0]).box(0.3, 0.05, 1.2, C.wood, [0, 0.05, 0]),
  plankStack: (b) => {
    for (let i = 0; i < 4; i++) b.box(0.3, 0.05, 1.2, i % 2 ? C.wood : C.darkWood, [0, -0.075 + i * 0.05, 0]);
  },
  tar: (b) => b.cyl(0.12, 0.12, 0.2, C.tar, [0, 0, 0]).box(0.2, 0.08, 0.02, C.paper, [0, 0, 0.13]),
  carpenterKit: (b) => b.box(0.4, 0.2, 0.3, C.red, [0, 0, 0]).box(0.2, 0.04, 0.04, C.black, [0, 0.12, 0]),
  banana: (b) => b.torus(0.25, 0.05, C.yellow, [0, 0, 0], [Math.PI / 2, 0, 0], Math.PI / 2),
  rum: (b) =>
    b.cyl(0.06, 0.06, 0.3, C.rum, [0, 0, 0])
      .cyl(0.025, 0.025, 0.12, C.rum, [0, 0.2, 0])
      .cyl(0.03, 0.03, 0.03, C.paper, [0, 0.27, 0]),
  sailPatch: (b) => b.box(0.5, 0.02, 0.5, C.sail, [0, 0, 0]).box(0.15, 0.03, 0.15, C.blue, [0.15, 0.02, 0.15]),
  hullReinforced: (b) =>
    b.box(0.6, 0.2, 0.1, C.wood, [0, 0, 0]).box(0.62, 0.22, 0.02, C.iron, [0, 0, 0.12]).box(0.62, 0.22, 0.02, C.iron, [0, 0, -0.12]),
  bronzeRudder: (b) => b.box(0.08, 0.5, 0.4, C.bronze, [0, 0, 0]).cyl(0.03, 0.03, 0.2, C.bronze, [0, 0, 0.3], [Math.PI / 2, 0, 0]),
  greasedCapstan: (b) =>
    b.cyl(0.25, 0.25, 0.3, C.wood, [0, 0, 0], [0, 0, 0], 14).box(0.5, 0.04, 0.04, C.iron, [0, 0.12, 0]).box(0.04, 0.04, 0.5, C.iron, [0, 0.12, 0]),
  bilgePump: (b) => b.box(0.3, 0.15, 0.2, C.grey, [0, 0, 0]).cyl(0.02, 0.02, 0.45, C.iron, [0, 0.25, 0.1], [Math.PI / 4, 0, 0]),
  spyglass: (b) =>
    b.cyl(0.05, 0.05, 0.25, C.brass, [0, 0, 0], [0, 0, Math.PI / 2])
      .cyl(0.04, 0.04, 0.2, C.brass, [0.2, 0, 0], [0, 0, Math.PI / 2])
      .cyl(0.035, 0.035, 0.12, C.brass, [0.36, 0, 0], [0, 0, Math.PI / 2]),
  bowLantern: (b) =>
    b.box(0.2, 0.3, 0.2, C.iron, [0, 0, 0]).sphere(0.07, C.glow, [0, 0, 0], Math.PI).box(0.04, 0.34, 0.04, C.iron, [0.1, 0, 0.1]),
  magicPlankBox: (b) => b.box(0.45, 0.3, 0.45, C.wood, [0, 0, 0]).sphere(0.08, C.purple, [0, 0.2, 0]),
  tricorn: (b) => b.cyl(0.08, 0.3, 0.12, C.black, [0, 0, 0], [0, 0, 0], 3),
  redScarf: (b) => b.torus(0.15, 0.04, C.red, [0, 0, 0], [Math.PI / 2, 0, 0]),
  woolHat: (b) => b.sphere(0.15, C.green, [0, 0.02, 0], Math.PI / 2 + 0.3).cyl(0.17, 0.17, 0.04, C.wool, [0, -0.02, 0]),
  chickenHat: (b) => b.sphere(0.12, C.white, [0, 0, 0]).add(new THREE.ConeGeometry(0.05, 0.12, 6), C.red, [0, 0.15, 0]),
  eyePatch: (b) => b.cyl(0.07, 0.07, 0.01, C.black, [0, 0, 0], [Math.PI / 2, 0, 0]).torus(0.1, 0.01, C.black, [0, 0, 0], [0, Math.PI / 2, 0]),
  fakeBeard: (b) => b.box(0.2, 0.15, 0.05, C.darkWood, [0, 0, 0]),
  kitchenGloves: (b) => b.cyl(0.05, 0.05, 0.2, C.yellow, [-0.12, 0, 0]).cyl(0.05, 0.05, 0.2, C.yellow, [0.12, 0, 0]),
  stripedSleeves: (b) => b.cyl(0.06, 0.06, 0.12, C.red, [-0.12, 0.06, 0]).cyl(0.06, 0.06, 0.12, C.white, [-0.12, -0.06, 0]).cyl(0.06, 0.06, 0.12, C.red, [0.12, 0.06, 0]).cyl(0.06, 0.06, 0.12, C.white, [0.12, -0.06, 0]),
  rubberHook: (b) => b.torus(0.08, 0.02, C.green, [0, 0, 0], [Math.PI / 2, 0, 0]).cyl(0.01, 0.01, 0.12, C.steel, [0.08, 0, 0]),
  doubloons: (b) => {
    for (let i = 0; i < 4; i++) b.cyl(0.08, 0.08, 0.02, C.gold, [i * 0.01, i * 0.02, 0]);
  },
  bucket: (b) => b.cyl(0.15, 0.12, 0.35, C.steel, [0, 0, 0], [0, 0, 0], 14).torus(0.14, 0.012, C.iron, [0, 0.18, 0], [Math.PI / 2, 0, 0], Math.PI),
};

/** Geometría fusionada por definición, creada una vez. */
const geometryCache = new Map<ItemDefId, THREE.BufferGeometry>();

/** Geometría de un objeto (cacheada). Lanza si falta el modelo de una definición. */
export function itemGeometry(id: ItemDefId): THREE.BufferGeometry {
  const hit = geometryCache.get(id);
  if (hit) return hit;
  const build = MODELS[id];
  if (!build) throw new Error(`itemViews: falta el modelo de «${id}»`);
  const b = new PartBuilder();
  build(b);
  const g = b.build();
  geometryCache.set(id, g);
  return g;
}

/** Material compartido de los objetos: color de vértice, sin brillo excesivo. */
const itemMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05 });
/** Material del objetivo resaltado: el mismo color de vértice con brillo amarillo (emisión). */
const highlightMaterial = itemMaterial.clone();
highlightMaterial.emissive.setHex(0xffe14d);
highlightMaterial.emissiveIntensity = 1;

/** Vista de un objeto suelto: una malla con su geometría compartida. */
export function itemMesh(id: ItemDefId): THREE.Mesh {
  const m = new THREE.Mesh(itemGeometry(id), itemMaterial);
  m.name = `item:${id}`;
  return m;
}

/** Cofre: cuerpo fijo y tapa articulada en su borde trasero. `setOpen` la abre (rad). */
export interface ChestView {
  readonly group: THREE.Group;
  readonly lid: THREE.Group;
  setOpen(opened: boolean): void;
}

const CHEST_BODY_H = 0.48;
const CHEST_LID_H = CHEST_HEIGHT_M - CHEST_BODY_H;
/** Ángulo de la tapa abierta (rad). */
export const CHEST_LID_OPEN_RAD = 1.6;

/** Geometrías del cofre, compartidas entre cofres. */
const chestGeo = new Map<'chestSmall' | 'chestLarge', { body: THREE.BufferGeometry; lid: THREE.BufferGeometry }>();
function chestGeometry(tier: 'chestSmall' | 'chestLarge'): { body: THREE.BufferGeometry; lid: THREE.BufferGeometry } {
  const hit = chestGeo.get(tier);
  if (hit) return hit;
  const wood = tier === 'chestLarge' ? C.darkWood : C.wood;
  const body = new PartBuilder()
    .box(0.9, CHEST_BODY_H, 0.6, wood, [0, 0, 0])
    .box(0.92, 0.04, 0.62, tier === 'chestLarge' ? C.gold : C.brass, [0, -0.1, 0])
    .box(0.92, 0.04, 0.62, tier === 'chestLarge' ? C.gold : C.brass, [0, 0.1, 0])
    .box(0.1, 0.12, 0.04, C.gold, [0, 0.0, 0.31]);
  // Tapa en coordenadas de su pivote trasero (la malla se desplaza en `chestView`).
  const lid = new PartBuilder().box(0.9, CHEST_LID_H, 0.6, wood, [0, 0, 0]).box(0.92, 0.03, 0.62, C.brass, [0, CHEST_LID_H / 2 + 0.02, 0]);
  const g = { body: body.build(false), lid: lid.build(false) };
  chestGeo.set(tier, g);
  return g;
}

/** Modelo de cofre de un tier; origen en la base (como `ChestState.pos`). */
export function chestView(tier: 'chestSmall' | 'chestLarge'): ChestView {
  const g = chestGeometry(tier);
  const group = new THREE.Group();
  group.name = `chest:${tier}`;
  const body = new THREE.Mesh(g.body, itemMaterial);
  body.position.set(0, CHEST_BODY_H / 2, 0);
  group.add(body);
  const lid = new THREE.Group();
  lid.position.set(0, CHEST_BODY_H, -0.3);
  const lidMesh = new THREE.Mesh(g.lid, itemMaterial);
  // La tapa cerrada ocupa z de −0,3 a 0,3 sobre el pivote trasero: su centro está a (0, h/2, 0,3) del pivote.
  lidMesh.position.set(0, CHEST_LID_H / 2, 0.3);
  lid.add(lidMesh);
  group.add(lid);
  return {
    group,
    lid,
    setOpen(opened: boolean) {
      lid.rotation.x = opened ? -CHEST_LID_OPEN_RAD : 0;
    },
  };
}

/** Objetivo de resaltado: un objeto del barco, uno del mundo o un cofre. */
export type AimTarget = { readonly kind: 'deck' | 'object' | 'chest'; readonly id: number };

/**
 * Lo que E cogería o abriría con la mirada actual (mismas consultas que la sim). Null si no hay nada al alcance.
 * Pura: no toca la escena.
 */
export function aimTarget(st: GameState, me: PlayerState): AimTarget | null {
  if (me.frame === 'deck') {
    if (me.station !== null) return null;
    const { eye, dir } = lookRay(me);
    const w = pickWorldItem(st.items, eye, dir);
    return w ? { kind: 'deck', id: w.id } : null;
  }
  const c = aimedChest(me, st.chests);
  if (c) return { kind: 'chest', id: c.id };
  const { eye, dir } = worldLookRay(me);
  const o = pickWorldObject(st.worldObjects, eye, dir);
  return o ? { kind: 'object', id: o.id } : null;
}

/** Altura de la estantería de muestra (m) y su separación. */
const SHELF_COLS = 10;
const SHELF_ROWS = 5;
const SHELF_STEP_M = 1.1;
const SHELF_COL_M = 0.9;
const SHELF_BASE_Y_M = 1.2;

/** Resultado de `spawnShowcase`: cuántos objetos se colocaron y el centro (para la cámara de la captura). */
export interface ShowcaseInfo {
  readonly count: number;
  readonly center: { readonly x: number; readonly y: number; readonly z: number };
}

/**
 * Origen de la estantería (visual; no existe en la sim). Elevada sobre el relieve: con el mundo de cada carga (semilla
 * aleatoria sin `?seed`) una isla podría tapar la estantería a nivel del mar.
 */
const SHOWCASE_ORIGIN = { x: 300, y: 40, z: -300 };

/** Vistas de objetos sueltos, cofres y estantería. El llamador las añade a la escena. */
export class ItemViews {
  /** Objetos del mundo (coordenadas del mundo). */
  readonly worldGroup = new THREE.Group();
  /** Objetos de cubierta: hijos del grupo del barco, en coordenadas locales. */
  readonly deckGroup = new THREE.Group();
  /** Estantería de muestra (DEV). Vacía hasta `spawnShowcase`. */
  readonly showcaseGroup = new THREE.Group();

  private readonly worldViews = new Map<number, THREE.Object3D>();
  private readonly deckViews = new Map<number, THREE.Object3D>();
  private readonly chestViews = new Map<number, ChestView>();
  private showcaseItems: THREE.Object3D[] = [];
  /** Resaltado del apuntado (cada frame) y resaltado de la estantería: ranuras independientes. */
  private aimHighlight: THREE.Object3D | null = null;
  private shelfHighlight: THREE.Object3D | null = null;

  constructor() {
    this.worldGroup.name = 'items-world';
    this.deckGroup.name = 'items-deck';
    this.showcaseGroup.name = 'showcase';
  }

  /** Pone al día las vistas con el estado de la sim y resalta el objetivo (null, sin resaltado). */
  sync(st: GameState, target: AimTarget | null): void {
    this.syncWorldObjects(st);
    this.syncDeckItems(st);
    this.syncChests(st);
    this.setHighlight('aim', this.viewOf(target));
  }

  /** Estantería con todos los objetos de `ITEM_IDS` y dos cofres. Solo se construye una vez. */
  spawnShowcase(): ShowcaseInfo {
    const { x: ox, y: oy, z: oz } = SHOWCASE_ORIGIN;
    const base = oy + SHELF_BASE_Y_M;
    const center = { x: ox, y: base + (SHELF_ROWS * SHELF_STEP_M) / 2, z: oz };
    if (this.showcaseItems.length > 0) return { count: this.showcaseItems.length, center };
    const boards = new THREE.Group();
    const frame = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: C.wood, roughness: 0.9 });
    const width = SHELF_COLS * SHELF_COL_M;
    for (let r = 0; r <= SHELF_ROWS; r++) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, 0.05, 0.7), wood);
      board.position.set(ox, base + r * SHELF_STEP_M - 0.025, oz);
      boards.add(board);
    }
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, SHELF_BASE_Y_M + SHELF_ROWS * SHELF_STEP_M, 0.1), wood);
      post.position.set(ox + side * (width / 2 + 0.15), oy + (SHELF_BASE_Y_M + SHELF_ROWS * SHELF_STEP_M) / 2, oz);
      frame.add(post);
    }
    this.showcaseGroup.add(boards, frame);
    const ids = ITEM_IDS.filter((id) => id !== 'fists');
    ids.forEach((id, i) => {
      const r = Math.floor(i / SHELF_COLS);
      const c = i % SHELF_COLS;
      const view = itemMesh(id);
      const h = itemDef(id).heightM;
      // Un contenedor por objeto, en su sitio: el resaltado escala desde su origen, es decir, desde el centro del objeto.
      const holder = new THREE.Group();
      holder.position.set(ox - width / 2 + SHELF_COL_M / 2 + c * SHELF_COL_M, base + r * SHELF_STEP_M + h / 2 + 0.025, oz);
      holder.add(view);
      holder.userData.itemId = id;
      this.showcaseGroup.add(holder);
      this.showcaseItems.push(holder);
    });
    // Dos cofres en el suelo de la estantería inferior no caben: se ponen delante, sobre el mar, a la altura del pie.
    for (const [i, tier, opened] of [
      [0, 'chestSmall', false],
      [1, 'chestLarge', true],
    ] as const) {
      const cv = chestView(tier);
      cv.setOpen(opened);
      cv.group.position.set(ox - 1.5 + i * 2.2, oy, oz + 2.5);
      this.showcaseGroup.add(cv.group);
      this.showcaseItems.push(cv.group);
    }
    return { count: this.showcaseItems.length, center };
  }

  /** Resalta una pieza de la estantería (índice en el orden de construcción) o quita el resaltado con null. */
  highlightShowcase(index: number | null): void {
    if (index === null) {
      this.setHighlight('shelf', null);
      return;
    }
    const v = this.showcaseItems[index];
    if (!v) throw new Error(`highlightShowcase: no hay objeto ${index} (hay ${this.showcaseItems.length})`);
    this.setHighlight('shelf', v);
  }

  /** Ids de los objetos de la estantería, en orden (para las pruebas). */
  showcaseIds(): string[] {
    return this.showcaseItems.map((o) => String(o.userData.itemId ?? o.name));
  }

  /** Vista de un objetivo de `aimTarget`, o null. */
  private viewOf(t: AimTarget | null): THREE.Object3D | null {
    if (t === null) return null;
    if (t.kind === 'chest') return this.chestViews.get(t.id)?.group ?? null;
    if (t.kind === 'object') return this.worldViews.get(t.id) ?? null;
    return this.deckViews.get(t.id) ?? null;
  }

  private syncWorldObjects(st: GameState): void {
    const alive = new Set<number>();
    for (const o of st.worldObjects) {
      alive.add(o.id);
      let v = this.worldViews.get(o.id);
      if (!v) {
        v = itemMesh(o.item.defId);
        this.worldGroup.add(v);
        this.worldViews.set(o.id, v);
      }
      // `pos` del objeto es su centro (suelo + altura / 2, o en el aire): la malla se centra en ese punto.
      v.position.set(o.pos.x, o.pos.y, o.pos.z);
    }
    this.removeStale(this.worldViews, alive, this.worldGroup);
  }

  private syncDeckItems(st: GameState): void {
    const alive = new Set<number>();
    for (const w of st.items) {
      alive.add(w.id);
      let v = this.deckViews.get(w.id);
      if (!v) {
        v = itemMesh(w.item.defId);
        this.deckGroup.add(v);
        this.deckViews.set(w.id, v);
      }
      // Un objeto en reposo está apoyado en su suelo: su centro está a media altura sobre `pos`.
      const h = itemDef(w.item.defId).heightM;
      v.position.set(w.pos.x, w.pos.y + (w.resting ? h / 2 : 0), w.pos.z);
    }
    this.removeStale(this.deckViews, alive, this.deckGroup);
  }

  private syncChests(st: GameState): void {
    const alive = new Set<number>();
    for (const c of st.chests) {
      alive.add(c.id);
      let cv = this.chestViews.get(c.id);
      if (!cv) {
        cv = chestView(c.tier);
        cv.group.userData.chestId = c.id;
        this.worldGroup.add(cv.group);
        this.chestViews.set(c.id, cv);
      }
      cv.group.position.set(c.pos.x, c.pos.y, c.pos.z);
      cv.setOpen(c.opened);
    }
    for (const [id, cv] of this.chestViews) {
      if (!alive.has(id)) {
        this.worldGroup.remove(cv.group);
        this.chestViews.delete(id);
      }
    }
  }

  private removeStale(views: Map<number, THREE.Object3D>, alive: Set<number>, parent: THREE.Object3D): void {
    for (const [id, v] of views) {
      if (alive.has(id)) continue;
      if (v === this.aimHighlight) this.setHighlight('aim', null);
      parent.remove(v);
      views.delete(id);
    }
  }

  /** Resalta `v` en la ranura dada (quita el resaltado anterior de esa ranura). */
  private setHighlight(slot: 'aim' | 'shelf', v: THREE.Object3D | null): void {
    const prev = slot === 'aim' ? this.aimHighlight : this.shelfHighlight;
    if (v === prev) return;
    this.restoreMaterials(prev);
    if (slot === 'aim') this.aimHighlight = v;
    else this.shelfHighlight = v;
    if (!v) return;
    v.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        c.userData.baseMaterial = c.material;
        c.material = highlightMaterial;
      }
    });
  }

  private restoreMaterials(v: THREE.Object3D | null): void {
    if (!v) return;
    v.traverse((c) => {
      if (c instanceof THREE.Mesh && c.userData.baseMaterial) {
        c.material = c.userData.baseMaterial as THREE.Material;
        delete c.userData.baseMaterial;
      }
    });
  }
}
