// Mundo de cubierta (PLAN.md §1.7 y M4.1): segundo mundo Rapier en coordenadas locales del barco.
// Solo contiene colisores estáticos derivados de SHIP_SHAPE: cubierta con escotilla, barandillas,
// bodega (suelo y paredes), escalera como rampa, mástil, poste del timón y cajas.
// Gravedad 0: la gravedad local la aplica playerSystem a mano.
// Constantes sin nombre en tuning.ts son estructurales (grosores y radios), como en shipShape.ts.

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TUNING } from '../../shared/tuning';
import { SHIP_SHAPE, waterlineHalfBeamAt } from '../ship/shipShape';

/** Grosor de la losa de cubierta (m). Su cara superior está a deckY. */
const DECK_THICKNESS_M = 0.2;
/** Grosor del suelo de la bodega (m). Su cara superior está a floorY. */
const FLOOR_THICKNESS_M = 0.2;
/** Grosor de las paredes de la bodega (m). */
const WALL_THICKNESS_M = 0.1;
/** Grosor de la barandilla (m). */
const RAIL_THICKNESS_M = 0.05;
/** Grosor de la rampa de la escalera (m). */
const RAMP_THICKNESS_M = 0.1;
/** Radio del mástil y del poste del timón (m). */
const MAST_RADIUS_M = 0.15;
const RUDDER_POST_RADIUS_M = 0.1;
/** Puntos de muestreo por tramo al construir envolventes convexas de la cubierta (estructural). */
const SAMPLES_PER_BAND = 12;
/** Segmentos de barandilla a lo largo de la eslora (estructural, ~1 m por segmento). */
const RAIL_SEGMENTS = 14;

const HALF_LEN = SHIP_SHAPE.lengthM / 2;
const DECK_Y = SHIP_SHAPE.deckY;
const RAIL_TOP_Y = DECK_Y + TUNING.deck.railHeightM;
const STAIR = SHIP_SHAPE.stair;
const HOLD = SHIP_SHAPE.hold;

/** Altura de la escalera (m) y su tramo horizontal y longitud inclinada para el ángulo de diseño. */
const STAIR_RISE_M = STAIR.topY - STAIR.bottomY;
const STAIR_ANGLE_RAD = (TUNING.deck.stairAngleDeg * Math.PI) / 180;
const STAIR_RUN_M = STAIR_RISE_M / Math.tan(STAIR_ANGLE_RAD);
const STAIR_SLOPE_LEN_M = STAIR_RISE_M / Math.sin(STAIR_ANGLE_RAD);
/** Margen de la escotilla más allá del pie de la rampa (m): radio de la cápsula más su offset. */
const LANDING_MARGIN_M = TUNING.player.capsuleRadiusM + TUNING.player.characterOffsetM;

/** Geometría de la cubierta publicada para pruebas y para otros sistemas (coordenadas locales, m). */
export const DECK_LAYOUT = {
  /** Escotilla sobre la escalera: rango longitudinal en cubierta y semiancho. */
  hatchZFromM: STAIR.zM - STAIR_RUN_M / 2,
  // La escotilla se alarga más allá del pie de la rampa: si la losa de proa empezara justo en el pie, la cabeza
  // de quien baja (cápsula de 1,8 m) toparía con su borde antes de pisar el suelo de la bodega (ver NOTES.md, M4.2).
  hatchZToM: STAIR.zM + STAIR_RUN_M / 2 + LANDING_MARGIN_M,
  hatchHalfWidthM: STAIR.widthM / 2,
  /** Hueco de la barandilla de popa (escalera de abordaje): semiancho (m). */
  ladderGapHalfWidthM: STAIR.widthM / 2,
  /** Interior de la bodega: semiancho y semilongitud (m). */
  holdHalfWidthM: HOLD.widthM / 2,
  holdHalfLengthM: HOLD.lengthM / 2,
  /** Altura de la cara superior de la cubierta y del suelo de la bodega (m, sobre la quilla). */
  deckY: DECK_Y,
  holdFloorY: HOLD.floorY,
  /** Altura de la barandilla (m sobre la cubierta) y su grosor (m). */
  railTopY: RAIL_TOP_Y,
  railThicknessM: RAIL_THICKNESS_M,
  /** Pendiente de la escalera y longitud inclinada (m). */
  stairAngleRad: STAIR_ANGLE_RAD,
  stairSlopeLenM: STAIR_SLOPE_LEN_M,
} as const;

/** Mundo Rapier de la cubierta. Requiere `initRapier()` completado antes de crearlo. */
export class DeckWorld {
  readonly world: RAPIER.World;

  private constructor(world: RAPIER.World) {
    this.world = world;
  }

  /** Crea el mundo con todos los colisores estáticos del barco. Lanza si una envolvente es degenerada. */
  static create(): DeckWorld {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const deck = new DeckWorld(world);
    for (const desc of buildColliderDescs()) world.createCollider(desc);
    // Sincroniza el pipeline de consultas: sin esto los rayos no ven los colisores recién creados.
    world.step();
    return deck;
  }

  /** Libera la memoria WASM del mundo. Tras esto el objeto no debe usarse. */
  dispose(): void {
    this.world.free();
  }
}

/** Par (x, z) en el plano de cubierta (m). */
type PlanPoint = readonly [number, number];

/** Envolvente convexa de un polígono en planta entre dos alturas (m). */
function prismHull(corners: readonly PlanPoint[], yBottom: number, yTop: number): RAPIER.ColliderDesc {
  const pts: number[] = [];
  for (const [x, z] of corners) pts.push(x, yBottom, z, x, yTop, z);
  const desc = RAPIER.ColliderDesc.convexHull(new Float32Array(pts));
  if (!desc) throw new Error('DeckWorld: envolvente convexa degenerada');
  return desc;
}

/** Caja alineada con los ejes del barco entre x0..x1, z0..z1 e y0..y1 (m). */
function boxDesc(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): RAPIER.ColliderDesc {
  return RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2).setTranslation(
    (x0 + x1) / 2,
    (y0 + y1) / 2,
    (z0 + z1) / 2,
  );
}

/** Semiancho de la cubierta a la altura z (m). Es el de la flotación: la cubierta está sobre ella. */
function deckHalfWidthAt(z: number): number {
  return waterlineHalfBeamAt(z);
}

/**
 * Banda de cubierta entre zFrom y zTo, limitada por xLeft(z) y xRight(z). Se muestrea a lo largo de z
 * y se envuelve convexamente (la región es convexa, así que la envolvente no sale del casco).
 */
function deckBand(
  zFrom: number,
  zTo: number,
  xLeft: (z: number) => number,
  xRight: (z: number) => number,
  yBottom: number,
  yTop: number,
): RAPIER.ColliderDesc {
  const corners: PlanPoint[] = [];
  for (let k = 0; k <= SAMPLES_PER_BAND; k++) {
    const z = zFrom + (k * (zTo - zFrom)) / SAMPLES_PER_BAND;
    corners.push([xLeft(z), z], [xRight(z), z]);
  }
  return prismHull(corners, yBottom, yTop);
}

/** Cubierta: la losa completa de popa a proa salvo la escotilla de la escalera. */
function deckDescs(): RAPIER.ColliderDesc[] {
  const L = DECK_LAYOUT;
  const yBottom = DECK_Y - DECK_THICKNESS_M;
  const wide = (z: number) => deckHalfWidthAt(z);
  const negWide = (z: number) => -deckHalfWidthAt(z);
  const hatchLeft = () => -L.hatchHalfWidthM;
  const hatchRight = () => L.hatchHalfWidthM;
  return [
    // Popa hasta el inicio de la escotilla.
    deckBand(-HALF_LEN, L.hatchZFromM, negWide, wide, yBottom, DECK_Y),
    // Proa desde el final de la escotilla.
    deckBand(L.hatchZToM, HALF_LEN, negWide, wide, yBottom, DECK_Y),
    // Franjas laterales dentro de la zona de la escotilla.
    deckBand(L.hatchZFromM, L.hatchZToM, negWide, hatchLeft, yBottom, DECK_Y),
    deckBand(L.hatchZFromM, L.hatchZToM, hatchRight, wide, yBottom, DECK_Y),
  ];
}

/** Barandillas de 1,0 m a lo largo de ambas bandas, con hueco en la popa para la escalera de abordaje. */
function railDescs(): RAPIER.ColliderDesc[] {
  const out: RAPIER.ColliderDesc[] = [];
  const step = SHIP_SHAPE.lengthM / RAIL_SEGMENTS;
  for (const side of [-1, 1]) {
    for (let k = 0; k < RAIL_SEGMENTS; k++) {
      const z0 = -HALF_LEN + k * step;
      const z1 = z0 + step;
      const outer = (z: number) => side * deckHalfWidthAt(z);
      const inner = (z: number) => side * Math.max(0, deckHalfWidthAt(z) - RAIL_THICKNESS_M);
      out.push(
        prismHull(
          [
            [outer(z0), z0],
            [outer(z1), z1],
            [inner(z1), z1],
            [inner(z0), z0],
          ],
          DECK_Y,
          RAIL_TOP_Y,
        ),
      );
    }
  }
  // Barandilla de popa con hueco central.
  const sternZ0 = -HALF_LEN;
  const sternZ1 = sternZ0 + RAIL_THICKNESS_M;
  const gap = DECK_LAYOUT.ladderGapHalfWidthM;
  const sternHalf = deckHalfWidthAt(sternZ0);
  out.push(
    deckBand(
      sternZ0,
      sternZ1,
      () => gap,
      () => sternHalf,
      DECK_Y,
      RAIL_TOP_Y,
    ),
    deckBand(
      sternZ0,
      sternZ1,
      () => -sternHalf,
      () => -gap,
      DECK_Y,
      RAIL_TOP_Y,
    ),
  );
  return out;
}

/** Bodega: suelo, paredes laterales y de los extremos, bajo la cubierta. */
function holdDescs(): RAPIER.ColliderDesc[] {
  const L = DECK_LAYOUT;
  const hw = L.holdHalfWidthM;
  const hl = L.holdHalfLengthM;
  const floorY = L.holdFloorY;
  const ceilingY = DECK_Y - DECK_THICKNESS_M;
  return [
    boxDesc(-hw, hw, floorY - FLOOR_THICKNESS_M, floorY, -hl, hl),
    boxDesc(-hw - WALL_THICKNESS_M, -hw, floorY, ceilingY, -hl, hl),
    boxDesc(hw, hw + WALL_THICKNESS_M, floorY, ceilingY, -hl, hl),
    boxDesc(-hw, hw, floorY, ceilingY, -hl - WALL_THICKNESS_M, -hl),
    boxDesc(-hw, hw, floorY, ceilingY, hl, hl + WALL_THICKNESS_M),
  ];
}

/** Escalera de cubierta a bodega como rampa de TUNING.deck.stairAngleDeg, en el hueco de la escotilla. */
function stairDesc(): RAPIER.ColliderDesc {
  // El eje local z de la rampa baja hacia proa (+z): R_x(φ) manda z a (0, -sinφ, cosφ).
  const phi = STAIR_ANGLE_RAD;
  const surfaceY = (STAIR.topY + STAIR.bottomY) / 2;
  // Normal de la superficie superior (hacia arriba y hacia proa): R_x(φ)·(0,1,0) = (0, cosφ, sinφ).
  const nY = Math.cos(phi);
  const nZ = Math.sin(phi);
  const half = RAMP_THICKNESS_M / 2;
  const desc = RAPIER.ColliderDesc.cuboid(STAIR.widthM / 2, half, STAIR_SLOPE_LEN_M / 2);
  desc.setTranslation(0, surfaceY - nY * half, STAIR.zM - nZ * half);
  desc.setRotation({ x: Math.sin(phi / 2), y: 0, z: 0, w: Math.cos(phi / 2) });
  return desc;
}

/** Mástil y poste del timón, verticales sobre la cubierta. */
function fixtureDescs(): RAPIER.ColliderDesc[] {
  const mastH = SHIP_SHAPE.mast.heightM;
  const rudderH = SHIP_SHAPE.rudder.y - DECK_Y;
  return [
    RAPIER.ColliderDesc.cylinder(mastH / 2, MAST_RADIUS_M).setTranslation(
      SHIP_SHAPE.mast.base.x,
      DECK_Y + mastH / 2,
      SHIP_SHAPE.mast.base.z,
    ),
    RAPIER.ColliderDesc.cylinder(rudderH / 2, RUDDER_POST_RADIUS_M).setTranslation(
      SHIP_SHAPE.rudder.x,
      DECK_Y + rudderH / 2,
      SHIP_SHAPE.rudder.z,
    ),
  ];
}

/** Cajas de la bodega tomadas de la forma del barco (banco, caja de tablas, espejo). */
function crateDescs(): RAPIER.ColliderDesc[] {
  const boxes = [SHIP_SHAPE.bench, SHIP_SHAPE.plankBox, SHIP_SHAPE.mirror];
  return boxes.map((b) => {
    const [w, h, d] = b.sizeM;
    const { x, y, z } = b.center;
    return boxDesc(x - w / 2, x + w / 2, y - h / 2, y + h / 2, z - d / 2, z + d / 2);
  });
}

/** Todos los colisores estáticos del barco, en orden fijo (determinista). */
function buildColliderDescs(): RAPIER.ColliderDesc[] {
  return [
    ...deckDescs(),
    ...railDescs(),
    ...holdDescs(),
    stairDesc(),
    ...fixtureDescs(),
    ...crateDescs(),
  ];
}
