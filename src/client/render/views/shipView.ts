// Vista del barco (solo cliente): malla procedural generada desde SHIP_SHAPE (M2.5a).
// El origen del grupo es la quilla de la sim. Coordenadas locales: x derecha, y arriba, z proa.
// `pushTick` guarda la pose de cada tick y `update(alpha)` la interpola (lerp y slerp) para dibujar.
// El océano recibe la inversa de la matriz del barco (`worldToLocal`) para no pintarse dentro del casco.
import * as THREE from 'three';
import type { ShipPose } from '../../../sim/core/state';
import {
  hullHalfWidthAt,
  keelHeightAt,
  SHIP_SHAPE,
  type ShipBox,
  type ShipVec3,
} from '../../../sim/ship/shipShape';
import { DECK_LAYOUT } from '../../../sim/physics/deckWorld';
import { createShipMaterials, disposeShipMaterials, type ShipMaterials } from '../materials';
import type { ShipControlsState } from '../../../sim/ship/shipSystem';
import { SailView } from './sailView';

/** Constantes de aspecto del barco. Son de render; el diseño (medidas, masa, agujeros) vive en TUNING y SHIP_SHAPE. */
export const SHIP_LOOK = {
  /** Estaciones uniformes a lo largo de la eslora (se añaden las del brocal de la escotilla). */
  stationCount: 64,
  /** Muestras verticales de cada costado, de la quilla a la cubierta. Más muestras = las facetas se ajustan a la forma de SHAPE (sin cuñas de agua en la sentina). */
  sideSamples: 40,
  /** Borda: altura sobre cubierta y grosor (m). */
  bulwarkHeightM: 0.7,
  bulwarkThicknessM: 0.12,
  /** Mástil: radio (m). La botavara y la vela están en sailView.ts (SAIL_LOOK). */
  mastRadiusM: 0.14,
  /** Timón: grosor y profundidad de la pala (m); caña: longitud y grosor (m). */
  bladeThicknessM: 0.1,
  bladeDepthM: 0.55,
  tillerLengthM: 1,
  tillerThicknessM: 0.09,
  /** Cabrestante: radio del fuste y del tambor (m), altura del tambor (m), longitud y grosor de los radios (m). */
  capstanPostRadiusM: 0.12,
  capstanDrumRadiusM: 0.34,
  capstanDrumHeightM: 0.22,
  capstanSpokeLengthM: 0.9,
  capstanSpokeThicknessM: 0.07,
  /** Brocal de la escotilla: grosor y altura (m). */
  coamingThicknessM: 0.1,
  coamingHeightM: 0.12,
  /** Escalera hacia la bodega: número de peldaños. */
  stairSteps: 4,
  /** Cuadernas de la bodega: posiciones z (m) y grosor (m). */
  ribPositionsZM: [-3, -1.5, 0, 1.5, 3] as readonly number[],
  ribThicknessM: 0.14,
  /** Imbornales: radio y grosor de la pieza (m). */
  scupperRadiusM: 0.12,
  scupperDepthM: 0.02,
  /** Escala de abordaje: separación de largueros (m) y grosores; separación de peldaños (m). */
  ladderHalfWidthM: 0.35,
  ladderRailThicknessM: 0.07,
  ladderRungSpacingM: 0.35,
  ladderRungThicknessM: 0.06,
  /** La escala queda fuera de la popa: distancia desde el espejo de popa (m). */
  ladderOffsetM: 0.1,
  /** Grosor de paredes y suelo de la bodega y de la caja de tablas (m). */
  holdWallThicknessM: 0.12,
  boxWallThicknessM: 0.05,
  /** Suelo de la bodega: estaciones a lo largo de la eslora y separación de la piel del casco (m). */
  floorStations: 16,
  floorInsetM: 0.01,
  /** Segmentos radiales de los cilindros. */
  radialSegments: 12,
} as const;

/** Vector de trabajo (coordenadas locales del barco). */
interface V {
  x: number;
  y: number;
  z: number;
}

const HALF_LEN = SHIP_SHAPE.lengthM / 2;
const DECK_Y = SHIP_SHAPE.deckY;
// Escotilla = la del mundo de cubierta de la sim (M4.1), para que la vista y la física coincidan.
const HATCH_HALF_W = DECK_LAYOUT.hatchHalfWidthM;
const HATCH_Z0 = DECK_LAYOUT.hatchZFromM;
const HATCH_Z1 = DECK_LAYOUT.hatchZToM;

const UP: V = { x: 0, y: 1, z: 0 };
const RIGHT: V = { x: 1, y: 0, z: 0 };
const LEFT: V = { x: -1, y: 0, z: 0 };
const STERN: V = { x: 0, y: 0, z: -1 };

/** Constructor de malla sin índices: triángulos planos con UV en metros. Orienta cada triángulo hacia `hint`. */
class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];

  /** `deckPlanks`: en superficies horizontales las vetas van a lo largo de la eslora (uv = z, x). */
  constructor(private readonly deckPlanks = false) {}

  tri(a: V, b: V, c: V, hint: V): void {
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) return; // triángulo degenerado (p. ej. en la proa)
    nx /= len;
    ny /= len;
    nz /= len;
    const flip = nx * hint.x + ny * hint.y + nz * hint.z < 0;
    const p1 = flip ? c : b;
    const p2 = flip ? b : c;
    this.push(a, nx, ny, nz);
    this.push(p1, nx, ny, nz);
    this.push(p2, nx, ny, nz);
  }

  quad(a: V, b: V, c: V, d: V, hint: V): void {
    this.tri(a, b, c, hint);
    this.tri(a, c, d, hint);
  }

  /** Caja alineada con los ejes, con sus seis caras hacia fuera. */
  box(min: V, max: V): void {
    const lo = [min.x, min.y, min.z];
    const hi = [max.x, max.y, max.z];
    for (let axis = 0; axis < 3; axis++) {
      const a1 = (axis + 1) % 3;
      const a2 = (axis + 2) % 3;
      for (const side of [0, 1]) {
        const corner = (u: number, v: number): V => {
          const c = [0, 0, 0];
          c[axis] = side ? hi[axis]! : lo[axis]!;
          c[a1] = u ? hi[a1]! : lo[a1]!;
          c[a2] = v ? hi[a2]! : lo[a2]!;
          return { x: c[0]!, y: c[1]!, z: c[2]! };
        };
        const hint = [0, 0, 0];
        hint[axis] = side ? 1 : -1;
        this.quad(corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1), { x: hint[0]!, y: hint[1]!, z: hint[2]! });
      }
    }
  }

  /** Caja centrada en `c` con tamaño `s` (m). */
  boxAt(c: V, s: readonly [number, number, number]): void {
    this.box(
      { x: c.x - s[0] / 2, y: c.y - s[1] / 2, z: c.z - s[2] / 2 },
      { x: c.x + s[0] / 2, y: c.y + s[1] / 2, z: c.z + s[2] / 2 },
    );
  }

  /** Caja de una ShipBox de SHIP_SHAPE. */
  shipBox(b: ShipBox): void {
    this.boxAt(b.center, b.sizeM);
  }

  private push(p: V, nx: number, ny: number, nz: number): void {
    this.positions.push(p.x, p.y, p.z);
    // Proyección plana según la cara dominante, en metros (tile de textura = 1 m).
    const ax = Math.abs(nx);
    const ay = Math.abs(ny);
    const az = Math.abs(nz);
    let u: number;
    let v: number;
    if (ax >= ay && ax >= az) {
      u = p.z;
      v = p.y;
    } else if (az >= ax && az >= ay) {
      u = p.x;
      v = p.y;
    } else if (this.deckPlanks) {
      u = p.z;
      v = p.x;
    } else {
      u = p.x;
      v = p.z;
    }
    this.uvs.push(u, v);
  }

  toGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }
}

/** Estaciones longitudinales: uniformes más los bordes del brocal (para que la cubierta tenga el hueco exacto). */
function stationZs(): number[] {
  const n = SHIP_LOOK.stationCount;
  const zs: number[] = [];
  for (let i = 0; i < n; i++) zs.push(-HALF_LEN + (i * SHIP_SHAPE.lengthM) / (n - 1));
  zs.push(HATCH_Z0, HATCH_Z1);
  zs.sort((a, b) => a - b);
  const out: number[] = [];
  for (const z of zs) if (out.length === 0 || z - out[out.length - 1]! > 1e-9) out.push(z);
  return out;
}

/** Puntos del costado de estribor en la estación z, de la quilla (j = 0) a la cubierta (j = samples). */
function sidePoints(z: number, samples: number): V[] {
  const keel = keelHeightAt(z);
  const pts: V[] = [];
  for (let j = 0; j <= samples; j++) {
    const y = j === samples ? DECK_Y : keel + ((DECK_Y - keel) * j) / samples;
    pts.push({ x: hullHalfWidthAt(y, z), y, z });
  }
  return pts;
}

const mirrorX = (p: V): V => ({ x: -p.x, y: p.y, z: p.z });

/** Casco exterior: costados en rejilla (estación x altura), espejo de popa y borda. */
function addHull(b: MeshBuilder, zs: number[]): void {
  const M = SHIP_LOOK.sideSamples;
  const sides = zs.map((z) => sidePoints(z, M));
  for (let i = 0; i + 1 < zs.length; i++) {
    const a = sides[i]!;
    const c = sides[i + 1]!;
    for (let j = 0; j < M; j++) {
      b.quad(a[j]!, c[j]!, c[j + 1]!, a[j + 1]!, RIGHT);
      b.quad(mirrorX(a[j]!), mirrorX(a[j + 1]!), mirrorX(c[j + 1]!), mirrorX(c[j]!), LEFT);
    }
  }
  // Espejo de popa: el contorno de la estación 0 (de estribor de quilla a cubierta y de vuelta por babor) en abanico.
  const s0 = sides[0]!;
  const poly = [...s0, ...[...s0].reverse().map(mirrorX)];
  const cen = poly.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y, z: acc.z + p.z }), { x: 0, y: 0, z: 0 });
  const center: V = { x: cen.x / poly.length, y: cen.y / poly.length, z: cen.z / poly.length };
  for (let k = 0; k < poly.length; k++) {
    b.tri(center, poly[k]!, poly[(k + 1) % poly.length]!, STERN);
  }
  // Borda: pared de 0,7 m sobre la cubierta a cada banda, siguiendo el contorno de la cubierta.
  const h = SHIP_LOOK.bulwarkHeightM;
  const t = SHIP_LOOK.bulwarkThicknessM;
  const y0 = DECK_Y;
  const y1 = DECK_Y + h;
  for (const s of [1, -1]) {
    const pt = (i: number, y: number, inner: boolean): V => {
      const hb = sides[i]![M]!.x;
      return { x: s * (inner ? Math.max(hb - t, 0) : hb), y, z: zs[i]! };
    };
    for (let i = 0; i + 1 < zs.length; i++) {
      const outerHint: V = { x: s, y: 0, z: 0 };
      b.quad(pt(i, y0, false), pt(i, y1, false), pt(i + 1, y1, false), pt(i + 1, y0, false), outerHint);
      b.quad(pt(i, y1, false), pt(i, y1, true), pt(i + 1, y1, true), pt(i + 1, y1, false), UP);
      b.quad(pt(i, y0, true), pt(i + 1, y0, true), pt(i + 1, y1, true), pt(i, y1, true), { x: -s, y: 0, z: 0 });
    }
  }
  // Escala de abordaje: dos largueros y peldaños, fuera del espejo, desde la flotación a la cubierta.
  const { bottomY, topY } = SHIP_SHAPE.boardingLadder;
  const zL = -HALF_LEN - SHIP_LOOK.ladderOffsetM;
  const rail = SHIP_LOOK.ladderRailThicknessM;
  const railH = topY - bottomY;
  for (const s of [-1, 1]) {
    b.boxAt({ x: s * SHIP_LOOK.ladderHalfWidthM, y: (bottomY + topY) / 2, z: zL }, [rail, railH, rail]);
  }
  const rungs = Math.floor(railH / SHIP_LOOK.ladderRungSpacingM);
  for (let k = 0; k < rungs; k++) {
    const y = bottomY + (k + 0.5) * SHIP_LOOK.ladderRungSpacingM;
    const rt = SHIP_LOOK.ladderRungThicknessM;
    b.boxAt({ x: 0, y, z: zL }, [2 * SHIP_LOOK.ladderHalfWidthM + rail, rt, rt]);
  }
}

/** Cubierta con el hueco de la escotilla, y el brocal alrededor. */
function addDeck(deck: MeshBuilder, coaming: MeshBuilder, zs: number[]): void {
  for (let i = 0; i + 1 < zs.length; i++) {
    const z0 = zs[i]!;
    const z1 = zs[i + 1]!;
    const hb0 = hullHalfWidthAt(DECK_Y, z0);
    const hb1 = hullHalfWidthAt(DECK_Y, z1);
    const zm = (z0 + z1) / 2;
    const inHatch = zm > HATCH_Z0 && zm < HATCH_Z1;
    const strip = (xa0: number, xa1: number, xb0: number, xb1: number): void => {
      deck.quad(
        { x: xa0, y: DECK_Y, z: z0 },
        { x: xa1, y: DECK_Y, z: z0 },
        { x: xb1, y: DECK_Y, z: z1 },
        { x: xb0, y: DECK_Y, z: z1 },
        UP,
      );
    };
    if (!inHatch) {
      strip(-hb0, hb0, -hb1, hb1);
    } else {
      strip(-hb0, -HATCH_HALF_W, -hb1, -HATCH_HALF_W);
      strip(HATCH_HALF_W, hb0, HATCH_HALF_W, hb1);
    }
  }
  // Brocal: cuatro piezas alrededor del hueco de la escotilla.
  const t = SHIP_LOOK.coamingThicknessM;
  const h = SHIP_LOOK.coamingHeightM;
  const y = DECK_Y + h / 2;
  const span = 2 * HATCH_HALF_W + 2 * t;
  coaming.boxAt({ x: 0, y, z: HATCH_Z1 + t / 2 }, [span, h, t]);
  coaming.boxAt({ x: 0, y, z: HATCH_Z0 - t / 2 }, [span, h, t]);
  const zLen = HATCH_Z1 - HATCH_Z0;
  coaming.boxAt({ x: -HATCH_HALF_W - t / 2, y, z: (HATCH_Z0 + HATCH_Z1) / 2 }, [t, h, zLen]);
  coaming.boxAt({ x: HATCH_HALF_W + t / 2, y, z: (HATCH_Z0 + HATCH_Z1) / 2 }, [t, h, zLen]);
}

/**
 * Suelo de la bodega recortado a la piel del casco. La forma de SHAPE (ancho fijo) sobresale de un
 * casco que se estrecha bajo la flotación; aquí cada estación se limita a la semi-manga de la piel
 * en la cara inferior del suelo. Solo afecta a la vista (SHAPE no cambia).
 */
function addHoldFloor(b: MeshBuilder, floorY: number, thickness: number, halfW: number, zFrom: number, zTo: number): void {
  const n = SHIP_LOOK.floorStations;
  const yBottom = floorY - thickness;
  const halfAt = (z: number): number =>
    Math.max(0, Math.min(halfW, hullHalfWidthAt(yBottom, z) - SHIP_LOOK.floorInsetM));
  for (let i = 0; i < n; i++) {
    const z0 = zFrom + ((zTo - zFrom) * i) / n;
    const z1 = zFrom + ((zTo - zFrom) * (i + 1)) / n;
    const w0 = halfAt(z0);
    const w1 = halfAt(z1);
    b.quad({ x: -w0, y: floorY, z: z0 }, { x: w0, y: floorY, z: z0 }, { x: w1, y: floorY, z: z1 }, { x: -w1, y: floorY, z: z1 }, UP);
    b.quad({ x: -w0, y: yBottom, z: z0 }, { x: -w1, y: yBottom, z: z1 }, { x: w1, y: yBottom, z: z1 }, { x: w0, y: yBottom, z: z0 }, { x: 0, y: -1, z: 0 });
    b.quad({ x: w0, y: yBottom, z: z0 }, { x: w0, y: floorY, z: z0 }, { x: w1, y: floorY, z: z1 }, { x: w1, y: yBottom, z: z1 }, RIGHT);
    b.quad({ x: -w0, y: yBottom, z: z0 }, { x: -w1, y: yBottom, z: z1 }, { x: -w1, y: floorY, z: z1 }, { x: -w0, y: floorY, z: z0 }, LEFT);
  }
  // Extremos (popa y proa del suelo), dentro de los mamparos.
  const w00 = halfAt(zFrom);
  const w11 = halfAt(zTo);
  b.quad({ x: -w00, y: yBottom, z: zFrom }, { x: w00, y: yBottom, z: zFrom }, { x: w00, y: floorY, z: zFrom }, { x: -w00, y: floorY, z: zFrom }, STERN);
  b.quad({ x: -w11, y: yBottom, z: zTo }, { x: -w11, y: floorY, z: zTo }, { x: w11, y: floorY, z: zTo }, { x: w11, y: yBottom, z: zTo }, { x: 0, y: 0, z: 1 });
}

/** Bodega cerrada: suelo, paredes, mamparos, cuadernas, escalera, banco y caja de tablas. */
function addHold(b: MeshBuilder, tableBox: MeshBuilder): void {
  const { floorY, widthM, lengthM, centerZM, topY } = SHIP_SHAPE.hold;
  const hw = widthM / 2;
  const hl = lengthM / 2;
  const zc = centerZM;
  const t = SHIP_LOOK.holdWallThicknessM;
  // Paredes y mamparos dentro de la cavidad: si sobresalieran, la proa (que se estrecha) los dejaría ver por fuera.
  // El mamparo de popa va pegado a z = -hl; el espejo (SHAPE) cae delante de él.
  // Las paredes arrancan en la flotación de diseño: por debajo el casco se estrecha (bajo el agua).
  const mt = SHIP_LOOK.boxWallThicknessM;
  const wallBottomY = SHIP_SHAPE.draftM;
  addHoldFloor(b, floorY, t, hw, zc - hl, zc + hl);
  b.box({ x: -hw, y: wallBottomY, z: zc - hl }, { x: -hw + t, y: topY, z: zc + hl });
  b.box({ x: hw - t, y: wallBottomY, z: zc - hl }, { x: hw, y: topY, z: zc + hl });
  b.box({ x: -hw, y: wallBottomY, z: zc - hl }, { x: hw, y: topY, z: zc - hl + mt });
  b.box({ x: -hw, y: wallBottomY, z: zc + hl - mt }, { x: hw, y: topY, z: zc + hl });
  // Cuadernas: viga bajo la cubierta con dos codales.
  const rt = SHIP_LOOK.ribThicknessM;
  for (const z of SHIP_LOOK.ribPositionsZM) {
    b.boxAt({ x: 0, y: topY - rt / 2, z }, [2 * hw, rt, rt]);
    for (const s of [-1, 1]) {
      b.boxAt({ x: s * (hw - 0.1), y: topY - 0.25, z }, [0.2, 0.5, rt]);
    }
  }
  // Escalera: bloques escalonados desde el suelo hasta la cubierta, bajo la escotilla.
  const steps = SHIP_LOOK.stairSteps;
  const stepDepth = (HATCH_Z1 - HATCH_Z0) / steps;
  const stepRise = (topY - floorY) / steps;
  for (let k = 0; k < steps; k++) {
    const top = floorY + (k + 1) * stepRise;
    b.box(
      { x: -HATCH_HALF_W, y: floorY, z: HATCH_Z0 + k * stepDepth },
      { x: HATCH_HALF_W, y: top, z: HATCH_Z0 + (k + 1) * stepDepth },
    );
  }
  // Banco de carpintero.
  b.shipBox(SHIP_SHAPE.bench);
  // Caja de tablas: fondo y cuatro paredes, abierta por arriba.
  const pb = SHIP_SHAPE.plankBox;
  const [px, py, pz] = pb.sizeM;
  const wt = SHIP_LOOK.boxWallThicknessM;
  const pmin = { x: pb.center.x - px / 2, y: pb.center.y - py / 2, z: pb.center.z - pz / 2 };
  const pmax = { x: pb.center.x + px / 2, y: pb.center.y + py / 2, z: pb.center.z + pz / 2 };
  tableBox.box(pmin, { x: pmax.x, y: pmin.y + wt, z: pmax.z });
  tableBox.box({ x: pmin.x, y: pmin.y, z: pmin.z }, { x: pmin.x + wt, y: pmax.y, z: pmax.z });
  tableBox.box({ x: pmax.x - wt, y: pmin.y, z: pmin.z }, { x: pmax.x, y: pmax.y, z: pmax.z });
  tableBox.box({ x: pmin.x, y: pmin.y, z: pmin.z }, { x: pmax.x, y: pmax.y, z: pmin.z + wt });
  tableBox.box({ x: pmin.x, y: pmin.y, z: pmax.z - wt }, { x: pmax.x, y: pmax.y, z: pmax.z });
}

/** Poste del timón (eje de giro de la pala y la caña) en coordenadas del barco (m). Caña a la altura de la rueda. */
export function rudderPivotLocal(): ShipVec3 {
  const r = SHIP_SHAPE.rudder;
  return { x: r.x, y: r.y, z: r.z };
}

/** Timón (pala y caña) en popa. Coordenadas relativas al poste (`rudderPivotLocal`): la caña sale hacia proa. */
function addRudder(b: MeshBuilder): void {
  const bladeH = rudderPivotLocal().y - DECK_Y;
  b.boxAt({ x: 0, y: -bladeH / 2, z: 0 }, [SHIP_LOOK.bladeThicknessM, bladeH, SHIP_LOOK.bladeDepthM]);
  b.boxAt(
    { x: 0, y: 0, z: SHIP_LOOK.tillerLengthM / 2 },
    [SHIP_LOOK.tillerThicknessM, SHIP_LOOK.tillerThicknessM, SHIP_LOOK.tillerLengthM],
  );
}

/** Dibuja el barco y expone `group` (origen = quilla de la sim). */
export class ShipView {
  /** Grupo raíz del barco. Añadirlo a la escena. */
  readonly group: THREE.Group;
  private readonly materials: ShipMaterials;
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** Pose del tick anterior y del actual (M2.6). */
  private prevPose: ShipPose | null = null;
  private currPose: ShipPose | null = null;
  private readonly prevP = new THREE.Vector3();
  private readonly currP = new THREE.Vector3();
  private readonly prevQ = new THREE.Quaternion();
  private readonly currQ = new THREE.Quaternion();
  private readonly inverse = new THREE.Matrix4();
  /** Controles de la sim del último tick (vela, viento aparente). La vela no se interpola. */
  private controls: ShipControlsState | null = null;
  /** Vela mayor (botavara incluida). Se crea en `buildRig`. */
  private sail!: SailView;
  /** Pivote de pala y caña: gira con el ángulo de la rueda (M4.6). */
  private readonly rudderPivot: THREE.Group;

  constructor(materials?: ShipMaterials) {
    this.materials = materials ?? createShipMaterials();
    this.group = new THREE.Group();
    this.group.name = 'ship';
    const m = this.materials;
    const zs = stationZs();

    const hull = new MeshBuilder();
    addHull(hull, zs);
    this.addMesh(hull.toGeometry(), m.hull);

    // Pala y caña en un pivote sobre el poste: la caña se gira con el ángulo de la rueda (`update`).
    this.rudderPivot = new THREE.Group();
    this.rudderPivot.name = 'rudder';
    const pivot = rudderPivotLocal();
    this.rudderPivot.position.set(pivot.x, pivot.y, pivot.z);
    const rudder = new MeshBuilder();
    addRudder(rudder);
    const rudderGeo = rudder.toGeometry();
    this.rudderPivot.add(new THREE.Mesh(rudderGeo, m.hull));
    this.geometries.push(rudderGeo);
    this.group.add(this.rudderPivot);

    const deck = new MeshBuilder(true);
    const coaming = new MeshBuilder(true);
    addDeck(deck, coaming, zs);
    this.addMesh(deck.toGeometry(), m.deck);
    this.addMesh(coaming.toGeometry(), m.deck);

    const hold = new MeshBuilder();
    const tableBox = new MeshBuilder();
    addHold(hold, tableBox);
    this.addMesh(hold.toGeometry(), m.hold);
    this.addMesh(tableBox.toGeometry(), m.hold);

    // Espejo de la bodega (caja fina con material reflectante).
    const mir = SHIP_SHAPE.mirror;
    const mirrorMesh = new THREE.Mesh(new THREE.BoxGeometry(...mir.sizeM), m.mirror);
    mirrorMesh.position.set(mir.center.x, mir.center.y, mir.center.z);
    this.group.add(mirrorMesh);
    this.geometries.push(mirrorMesh.geometry);

    // Imbornales: discos oscuros en el suelo de la bodega, entrados hacia dentro si caen fuera de la piel.
    for (const s of SHIP_SHAPE.scuppers) {
      const r = SHIP_LOOK.scupperRadiusM;
      const room = hullHalfWidthAt(SHIP_SHAPE.hold.floorY, s.z) - r - SHIP_LOOK.floorInsetM;
      if (room <= 0) continue;
      const x = Math.sign(s.x) * Math.min(Math.abs(s.x), room);
      const geo = new THREE.CylinderGeometry(r, r, SHIP_LOOK.scupperDepthM, SHIP_LOOK.radialSegments);
      this.addMesh(geo, m.dark, { x, y: SHIP_SHAPE.hold.floorY + SHIP_LOOK.scupperDepthM / 2, z: s.z });
    }

    this.buildRig(m);
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
  }

  /** Mástil, vela (botavara y vela en sailView.ts) y cabrestante. */
  private buildRig(m: ShipMaterials): void {
    const mast = SHIP_SHAPE.mast;
    this.addCylinder(SHIP_LOOK.mastRadiusM, mast.heightM, m.deck, {
      x: mast.base.x,
      y: DECK_Y + mast.heightM / 2,
      z: mast.base.z,
    });
    this.sail = new SailView(m);
    this.group.add(this.sail.root);

    const cap = SHIP_SHAPE.capstan;
    const postH = cap.heightM;
    this.addCylinder(SHIP_LOOK.capstanPostRadiusM, postH, m.metal, { x: cap.base.x, y: DECK_Y + postH / 2, z: cap.base.z });
    const drumH = SHIP_LOOK.capstanDrumHeightM;
    const drumY = DECK_Y + postH - drumH / 2;
    this.addCylinder(SHIP_LOOK.capstanDrumRadiusM, drumH, m.metal, { x: cap.base.x, y: drumY, z: cap.base.z });
    const spokes = new MeshBuilder();
    const sl = SHIP_LOOK.capstanSpokeLengthM;
    const st = SHIP_LOOK.capstanSpokeThicknessM;
    spokes.boxAt({ x: cap.base.x, y: drumY, z: cap.base.z }, [sl, st, st]);
    spokes.boxAt({ x: cap.base.x, y: drumY, z: cap.base.z }, [st, st, sl]);
    this.addMesh(spokes.toGeometry(), m.metal);
  }

  /** Cilindro vertical, o tumbado a lo largo de z si `alongZ`. */
  private addCylinder(radius: number, height: number, mat: THREE.Material, pos: ShipVec3, alongZ = false): void {
    const geo = new THREE.CylinderGeometry(radius, radius, height, SHIP_LOOK.radialSegments);
    if (alongZ) geo.rotateX(Math.PI / 2);
    this.addMesh(geo, mat, pos);
  }

  /** Añade una malla al grupo y guarda la geometría para liberarla después. */
  private addMesh(geo: THREE.BufferGeometry, mat: THREE.Material, pos?: ShipVec3): void {
    const mesh = new THREE.Mesh(geo, mat);
    if (pos) mesh.position.set(pos.x, pos.y, pos.z);
    this.group.add(mesh);
    this.geometries.push(geo);
  }

  /**
   * Registra la pose de un tick nuevo. Debe llamarse una vez por tick de sim (no por frame): un frame
   * puede cubrir varios ticks y la interpolación necesita la pose del tick anterior, no la del frame previo.
   */
  pushTick(pose: ShipPose, controls: ShipControlsState): void {
    this.prevPose = this.currPose ?? pose;
    this.currPose = pose;
    this.controls = controls;
  }

  /**
   * Dibuja el barco entre la pose previa y la actual. `alpha` = acc/DT en [0, 1] (1 = pose actual).
   * Posición en lerp y orientación en slerp de cuaterniones. `renderTimeS` es el reloj de render (solo gualdrapeo).
   */
  update(alpha: number, renderTimeS: number): void {
    const cur = this.currPose;
    if (!cur) return;
    if (this.controls) {
      this.sail.update(this.controls, renderTimeS);
      // Caña y pala: rotación alrededor de +y; el ángulo es el de la sim (sin interpolar: la rueda da 60°/s).
      this.rudderPivot.rotation.y = this.controls.rudderAngleRad;
    }
    const prev = this.prevPose ?? cur;
    const a = Math.min(1, Math.max(0, alpha));
    this.prevP.set(prev.pos.x, prev.pos.y, prev.pos.z);
    this.currP.set(cur.pos.x, cur.pos.y, cur.pos.z);
    this.group.position.lerpVectors(this.prevP, this.currP, a);
    this.prevQ.set(prev.quat.x, prev.quat.y, prev.quat.z, prev.quat.w);
    this.currQ.set(cur.quat.x, cur.quat.y, cur.quat.z, cur.quat.w);
    this.group.quaternion.slerpQuaternions(this.prevQ, this.currQ, a);
    this.group.updateMatrix();
  }

  /** Inversa de la matriz del grupo (mundo a local del casco), para la máscara del océano. Válida tras `update`. */
  worldToLocal(): THREE.Matrix4 {
    this.group.updateMatrix();
    return this.inverse.copy(this.group.matrix).invert();
  }

  /** Libera geometrías, texturas y materiales. */
  dispose(): void {
    this.sail.dispose();
    for (const g of this.geometries) g.dispose();
    disposeShipMaterials(this.materials);
  }
}
