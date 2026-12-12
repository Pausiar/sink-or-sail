// Geometría del barco (datos puros, PLAN.md §1.7, §2.3, §2.4 y M2.1).
// Sin three ni DOM. Coordenadas locales: x = babor/estribor (derecha), y = arriba, z = hacia proa.
// Origen: quilla en la sección central (x = 0, y = 0, z = 0). La flotación en reposo está en y = calado.

import { TUNING } from '../../shared/tuning';
import { clamp } from '../../shared/math';

/** Vector en coordenadas locales del barco (m). */
export interface ShipVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Sección transversal de referencia (11 a lo largo de la eslora). */
export interface ShipSection {
  /** Posición longitudinal (m, + proa). */
  readonly zM: number;
  /** Semi-manga en la flotación (m). */
  readonly halfBeamM: number;
  /** Altura de la quilla en esta sección (m). */
  readonly keelY: number;
  /** Calado de la sección: distancia vertical de la flotación a la quilla (m). */
  readonly depthBelowWaterlineM: number;
}

/** Ranura donde puede abrirse un agujero por choque (§2.4). */
export interface HoleSlot {
  readonly id: number;
  /** Posición sobre la superficie del casco (m). */
  readonly position: ShipVec3;
  /** Normal unitaria hacia fuera del casco. */
  readonly normal: ShipVec3;
  /** true si la ranura está bajo la línea de flotación de diseño. */
  readonly belowWaterline: boolean;
}

/** Punto de muestreo de boyancia con su volumen (§1.7). */
export interface BuoyancyPoint {
  /** Centroide del volumen de casco de la celda (m). */
  readonly position: ShipVec3;
  /** Base inferior de la celda (m). Fuerza F = rho g V clamp((waterY - baseY) / heightM, 0, 1). */
  readonly baseY: number;
  /** Altura de la celda (m). */
  readonly heightM: number;
  /** Volumen de casco de la celda bajo la flotación de diseño (m^3). */
  readonly volumeM3: number;
  /** Volumen de reserva de la celda entre la flotación de diseño y la cubierta (m^3). Aporta empuje cuando el agua sube (M2.3). */
  readonly reserveVolumeM3: number;
  /** Centroide del volumen de reserva (m). Si el volumen es 0, es el centro de la celda sobre la flotación. */
  readonly reservePosition: ShipVec3;
}

/** Caja alineada con los ejes del barco. */
export interface ShipBox {
  readonly center: ShipVec3;
  /** Tamaño ancho (x), alto (y), fondo (z) en m. */
  readonly sizeM: readonly [number, number, number];
}

/** Forma completa del barco. */
export interface ShipShape {
  readonly lengthM: number;
  readonly beamM: number;
  readonly draftM: number;
  readonly freeboardM: number;
  /** Altura de la cubierta sobre la quilla (m). */
  readonly deckY: number;
  readonly sections: readonly ShipSection[];
  readonly deck: { readonly yM: number; readonly zFromM: number; readonly zToM: number };
  readonly hold: {
    readonly centerZM: number;
    readonly lengthM: number;
    readonly widthM: number;
    readonly heightM: number;
    readonly floorY: number;
    readonly topY: number;
  };
  readonly mast: { readonly base: ShipVec3; readonly heightM: number };
  /** Timón: punto de referencia sobre la cubierta, en popa. */
  readonly rudder: ShipVec3;
  readonly capstan: { readonly base: ShipVec3; readonly heightM: number };
  readonly stair: { readonly zM: number; readonly widthM: number; readonly bottomY: number; readonly topY: number };
  /** Dos imbornales en la bodega, uno a cada banda. */
  readonly scuppers: readonly ShipVec3[];
  readonly bench: ShipBox;
  readonly plankBox: ShipBox;
  readonly mirror: ShipBox;
  readonly boardingLadder: { readonly zM: number; readonly bottomY: number; readonly topY: number };
  readonly boardingVolume: { readonly center: ShipVec3; readonly radiusM: number };
  readonly holeSlots: readonly HoleSlot[];
  readonly buoyancyPoints: readonly BuoyancyPoint[];
}

const S = TUNING.ship;
/** Número de secciones de referencia a lo largo de la eslora (estructural, no de diseño). */
const SECTION_COUNT = 11;
/** Resolución de la integración numérica del volumen por celda (no es número de diseño). */
const SUB_X = 4;
const SUB_Y = 6;
const SUB_Z = 4;
/** Subdivisiones en altura del volumen de reserva (entre flotación y cubierta). */
const SUB_RESERVE_Y = 4;

const HALF_LEN = S.lengthM / 2;
const DECK_Y = S.draftM + S.freeboardM;

/** Semi-manga de la flotación a la altura z (m). Proa afilada hasta 0; popa más ancha (espejo). */
export function waterlineHalfBeamAt(z: number): number {
  const u = clamp(Math.abs(z) / HALF_LEN, 0, 1);
  if (z >= 0) return S.maxHalfBeamM * Math.sqrt(1 - Math.pow(u, S.bowTaperExp));
  return S.maxHalfBeamM - (S.maxHalfBeamM - S.sternHalfBeamM) * Math.pow(u, S.sternTaperExp);
}

/** Altura de la quilla en la posición z (m). Sube hacia proa y popa. */
export function keelHeightAt(z: number): number {
  const u = clamp(z / HALF_LEN, -1, 1);
  return u >= 0 ? S.keelRiseBowM * u * u : S.keelRiseSternM * u * u;
}

/** Semi-manga del casco a la altura y y la posición z (m). 0 fuera del casco. */
export function hullHalfWidthAt(y: number, z: number): number {
  const keel = keelHeightAt(z);
  if (y < keel || y > DECK_Y || Math.abs(z) > HALF_LEN) return 0;
  const hb = waterlineHalfBeamAt(z);
  if (y >= S.draftM) return hb;
  const t = (y - keel) / (S.draftM - keel);
  return hb * Math.pow(t, S.sectionExp);
}

/** true si el punto está dentro del casco exterior (cubierta incluida). */
export function isInsideHull(p: ShipVec3): boolean {
  return Math.abs(p.x) <= hullHalfWidthAt(p.y, p.z) + 1e-9 && p.y >= keelHeightAt(p.z) && p.y <= DECK_Y;
}

/**
 * Volumen sumergido de los puntos de boyancia con la superficie del agua a `draftM`
 * (altura sobre la quilla). Cada punto aporta V clamp((draftM - baseY) / heightM, 0, 1).
 */
export function submergedVolumeAt(draftM: number): number {
  let total = 0;
  for (const bp of SHIP_SHAPE.buoyancyPoints) {
    total += bp.volumeM3 * clamp((draftM - bp.baseY) / bp.heightM, 0, 1);
  }
  return total;
}

/** Ranuras de agujero filtradas por si están bajo la línea de flotación de diseño. */
export function holeSlotsByWaterline(belowWaterline: boolean): HoleSlot[] {
  return SHIP_SHAPE.holeSlots.filter((s) => s.belowWaterline === belowWaterline);
}

/** Normal hacia fuera de la superficie x = s * w(y, z), por diferencias finitas. */
function outwardNormal(side: number, y: number, z: number): ShipVec3 {
  const eps = 1e-4;
  const dwdy = (hullHalfWidthAt(y + eps, z) - hullHalfWidthAt(y - eps, z)) / (2 * eps);
  const dwdz = (hullHalfWidthAt(y, z + eps) - hullHalfWidthAt(y, z - eps)) / (2 * eps);
  const nx = side;
  const ny = -dwdy;
  const nz = -dwdz;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  return { x: nx / len, y: ny / len, z: nz / len };
}

function buildSections(): ShipSection[] {
  const out: ShipSection[] = [];
  for (let s = 0; s < SECTION_COUNT; s++) {
    const z = -HALF_LEN + (s * S.lengthM) / (SECTION_COUNT - 1);
    out.push({
      zM: z,
      halfBeamM: waterlineHalfBeamAt(z),
      keelY: keelHeightAt(z),
      depthBelowWaterlineM: S.draftM - keelHeightAt(z),
    });
  }
  return out;
}

function buildHoleSlots(): HoleSlot[] {
  const slots: HoleSlot[] = [];
  const perSide = S.holeSlotsPerSide;
  const belowPerSide = S.holeSlotsBelowPerSide;
  const abovePerSide = perSide - belowPerSide;
  let id = 0;
  for (const side of [-1, 1]) {
    // Bajo flotación: repartidas en z entre popa y proa, a holeBelowDepthM bajo la línea de flotación.
    const yBelow = S.draftM - S.holeBelowDepthM;
    for (let i = 0; i < belowPerSide; i++) {
      const z = S.holeBelowZFromM + (i * (S.holeBelowZToM - S.holeBelowZFromM)) / (belowPerSide - 1);
      const x = side * hullHalfWidthAt(yBelow, z);
      slots.push({
        id: id++,
        position: { x, y: yBelow, z },
        normal: outwardNormal(side, yBelow, z),
        belowWaterline: true,
      });
    }
    // Sobre flotación: en el costado, a holeAboveHeightM sobre la línea de flotación.
    const yAbove = S.draftM + S.holeAboveHeightM;
    for (let i = 0; i < abovePerSide; i++) {
      const z = S.holeAboveZFromM + (i * (S.holeAboveZToM - S.holeAboveZFromM)) / (abovePerSide - 1);
      slots.push({
        id: id++,
        position: { x: side * hullHalfWidthAt(yAbove, z), y: yAbove, z },
        normal: { x: side, y: 0, z: 0 },
        belowWaterline: false,
      });
    }
  }
  return slots;
}

function buildBuoyancyPoints(): BuoyancyPoint[] {
  const rows = S.buoyancyRows;
  const cols = S.buoyancyColumns;
  const dz = S.lengthM / rows;
  const points: BuoyancyPoint[] = [];
  for (let k = 0; k < rows; k++) {
    const zLo = -HALF_LEN + k * dz;
    // Rango de la fila: quilla más baja y manga máxima dentro de la fila.
    let baseY = Infinity;
    let hbMax = 0;
    for (let a = 0; a <= SUB_Z; a++) {
      const z = zLo + ((a + 0.5) * dz) / (SUB_Z + 1);
      baseY = Math.min(baseY, keelHeightAt(z));
      hbMax = Math.max(hbMax, waterlineHalfBeamAt(z));
    }
    const heightM = S.draftM - baseY;
    const colW = (2 * hbMax) / cols;
    const dy = heightM / SUB_Y;
    for (let j = 0; j < cols; j++) {
      const xLo = -hbMax + j * colW;
      const dx = colW / SUB_X;
      let vol = 0;
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let a = 0; a < SUB_X; a++) {
        for (let b = 0; b < SUB_Y; b++) {
          for (let c = 0; c < SUB_Z; c++) {
            const x = xLo + (a + 0.5) * dx;
            const y = baseY + (b + 0.5) * dy;
            const z = zLo + ((c + 0.5) * dz) / SUB_Z;
            if (Math.abs(x) > hullHalfWidthAt(y, z)) continue;
            const dv = dx * dy * (dz / SUB_Z);
            vol += dv;
            sx += x * dv;
            sy += y * dv;
            sz += z * dv;
          }
        }
      }
      // Celda sin casco: se usa el centro de la celda con volumen 0.
      const cx = vol > 0 ? sx / vol : xLo + colW / 2;
      const cy = vol > 0 ? sy / vol : baseY + heightM / 2;
      const cz = vol > 0 ? sz / vol : zLo + dz / 2;
      // Reserva: casco entre la flotación de diseño y la cubierta, con la misma rejilla en x, z.
      const reserveH = DECK_Y - S.draftM;
      const dyRes = reserveH / SUB_RESERVE_Y;
      let rVol = 0;
      let rx = 0;
      let ry = 0;
      let rz = 0;
      for (let a = 0; a < SUB_X; a++) {
        for (let b = 0; b < SUB_RESERVE_Y; b++) {
          for (let c = 0; c < SUB_Z; c++) {
            const x = xLo + (a + 0.5) * dx;
            const y = S.draftM + (b + 0.5) * dyRes;
            const z = zLo + ((c + 0.5) * dz) / SUB_Z;
            if (Math.abs(x) > hullHalfWidthAt(y, z)) continue;
            const dv = dx * dyRes * (dz / SUB_Z);
            rVol += dv;
            rx += x * dv;
            ry += y * dv;
            rz += z * dv;
          }
        }
      }
      points.push({
        position: { x: cx, y: cy, z: cz },
        baseY,
        heightM,
        volumeM3: vol,
        reserveVolumeM3: rVol,
        reservePosition:
          rVol > 0
            ? { x: rx / rVol, y: ry / rVol, z: rz / rVol }
            : { x: xLo + colW / 2, y: S.draftM + reserveH / 2, z: zLo + dz / 2 },
      });
    }
  }
  return points;
}

function buildShape(): ShipShape {
  const floorY = DECK_Y - S.holdHeightM;
  const boxAt = (x: number, y: number, z: number, size: readonly [number, number, number]): ShipBox => ({
    center: { x, y, z },
    sizeM: size,
  });
  const mirrorMidY = S.mirrorBottomYM + S.mirrorSizeM[1] / 2;
  const scupperX = S.scupperXM;
  return {
    lengthM: S.lengthM,
    beamM: 2 * S.maxHalfBeamM,
    draftM: S.draftM,
    freeboardM: S.freeboardM,
    deckY: DECK_Y,
    sections: buildSections(),
    deck: { yM: DECK_Y, zFromM: -HALF_LEN, zToM: HALF_LEN },
    hold: {
      centerZM: 0,
      lengthM: S.holdLengthM,
      widthM: S.holdWidthM,
      heightM: S.holdHeightM,
      floorY,
      topY: DECK_Y,
    },
    mast: { base: { x: 0, y: DECK_Y, z: S.mastZM }, heightM: S.mastHeightM },
    rudder: { x: 0, y: DECK_Y + S.rudderHeightM, z: S.rudderZM },
    capstan: { base: { x: 0, y: DECK_Y, z: S.capstanZM }, heightM: S.capstanHeightM },
    stair: { zM: S.stairZM, widthM: S.stairWidthM, bottomY: floorY, topY: DECK_Y },
    scuppers: [
      { x: -scupperX, y: floorY, z: S.scupperZM },
      { x: scupperX, y: floorY, z: S.scupperZM },
    ],
    bench: boxAt(S.benchX, floorY + S.benchSizeM[1] / 2, S.benchZ, S.benchSizeM),
    plankBox: boxAt(S.plankBoxX, floorY + S.plankBoxSizeM[1] / 2, S.plankBoxZ, S.plankBoxSizeM),
    mirror: boxAt(0, mirrorMidY, S.mirrorZM, [S.mirrorSizeM[0], S.mirrorSizeM[1], S.mirrorThicknessM]),
    boardingLadder: { zM: -HALF_LEN, bottomY: S.draftM, topY: DECK_Y },
    boardingVolume: { center: { x: 0, y: DECK_Y, z: -HALF_LEN }, radiusM: S.boardingRadiusM },
    holeSlots: buildHoleSlots(),
    buoyancyPoints: buildBuoyancyPoints(),
  };
}

/** Datos del casco del barco. Se calculan una vez al cargar el módulo (puros y deterministas). */
export const SHIP_SHAPE: ShipShape = buildShape();
