// Vela mayor visual (solo cliente, PLAN.md M3.6): botavara, vela recogida y vela izada con bolsa y gualdrapeo.
// Lee del estado de la sim (izado, viento aparente, fuerza de vela, viento y rumbo). El gualdrapeo usa el
// tiempo de render que pasa el llamador, nunca azar ni reloj dentro de la sim. El pivote está en el pie del mástil.
import * as THREE from 'three';
import { clamp } from '../../../shared/math';
import { TUNING } from '../../../shared/tuning';
import { SHIP_SHAPE } from '../../../sim/ship/shipShape';
import type { ShipControlsState } from '../../../sim/ship/shipSystem';
import type { ShipMaterials } from '../materials';

/** Constantes de aspecto de la vela (render). El diseño (área, fuerza, polar) vive en TUNING.sail. */
export const SAIL_LOOK = {
  /** Botavara: radio y longitud hacia popa desde el mástil (m); altura sobre cubierta (m). */
  boomRadiusM: 0.09,
  boomLengthM: 6,
  boomHeightM: 1.4,
  /** Ángulo máximo de la botavara respecto a crujía (grados). */
  boomMaxDeg: 75,
  /** Vela recogida sobre la botavara: radio (m), longitud (m) y separación del mástil (m). */
  furledRadiusM: 0.26,
  furledLengthM: 3.2,
  furledOffsetM: 0.2,
  /** Margen entre la cima del grátil y la cruz del mástil (m). */
  luffTopMarginM: 0.3,
  /** Divisiones de la malla triangular de la vela. */
  gridDivisions: 12,
  /** Bolsa máxima a fuerza plena y vela completa (m, en el centro del pujamen). */
  bellyMaxM: 1.1,
  /** Desplazamiento a sotavento de la cabeza de la vela con fuerza plena (m). */
  twistM: 0.5,
  /** Gualdrapeo: amplitud (m), frecuencia (Hz) y banda de transición en TWA (grados). */
  flapAmpM: 0.35,
  flapHz: 1.3,
  flapTwaBandDeg: 5,
  /** Gualdrapeo por poca fuerza: fracción de la fuerza de referencia donde empieza y acaba la transición. */
  flapFillStart: 0.05,
  flapFillEnd: 0.2,
} as const;

const DECK_Y = SHIP_SHAPE.deckY;
const MAST = SHIP_SHAPE.mast;
const BOOM_Y_LOCAL = SAIL_LOOK.boomHeightM;
const BOOM_LEN = SAIL_LOOK.boomLengthM;
/** Altura máxima del grátil, con la vela izada hasta la cruz del mástil (m, sobre la botavara). */
const LUFF_MAX_M = MAST.heightM - BOOM_Y_LOCAL - SAIL_LOOK.luffTopMarginM;
const BOOM_MAX_RAD = (SAIL_LOOK.boomMaxDeg * Math.PI) / 180;
/** Fuerza de referencia (N): la de la polar a viento de referencia con Cdrive 1. Normaliza la bolsa. */
const REF_FORCE_N =
  0.5 * TUNING.sail.airDensityKgM3 * TUNING.sail.areaM2 * TUNING.sail.polarReferenceWindMs * TUNING.sail.polarReferenceWindMs;
/** Zona muerta de §2.3 (rad): último nudo de Cdrive a cero. */
const DEAD_ZONE_RAD = (() => {
  const zeros = TUNING.sail.cdriveKnotsDeg.filter(([, c]) => c === 0);
  const last = zeros[zeros.length - 1];
  return ((last?.[0] ?? 0) * Math.PI) / 180;
})();

/** Hermite de [a, b] (como en sail.ts). */
function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Ángulo entre la proa y la dirección de la que viene el viento verdadero (rad, ≥ 0). */
function trueWindAngleRad(c: ShipControlsState): number {
  const from = c.wind.dirRad + Math.PI;
  return Math.abs(Math.atan2(Math.sin(from - c.headingRad), Math.cos(from - c.headingRad)));
}

/** Vela mayor y botavara. `root` es el pivote: añádelo al grupo del barco. */
export class SailView {
  /** Pivote en el pie del mástil (y = botavara). Gira con el ángulo de la botavara. */
  readonly root = new THREE.Group();
  private readonly boom: THREE.Mesh;
  private readonly furled: THREE.Mesh;
  private readonly sail: THREE.Mesh;
  private readonly sailGeo: THREE.BufferGeometry;
  private readonly geometries: THREE.BufferGeometry[] = [];
  /** Coordenadas de cada vértice en el triángulo: a a lo largo del pujamen, b a lo largo del grátil. */
  private readonly coordA: Float32Array;
  private readonly coordB: Float32Array;
  private readonly vertexCount: number;
  private readonly positions: Float32Array;

  constructor(m: ShipMaterials) {
    this.root.name = 'sail';
    this.root.position.set(MAST.base.x, DECK_Y + BOOM_Y_LOCAL, MAST.base.z);

    // Botavara: cilindro tumbado a lo largo de popa (-z), desde el mástil.
    const boomGeo = new THREE.CylinderGeometry(SAIL_LOOK.boomRadiusM, SAIL_LOOK.boomRadiusM, BOOM_LEN, 12);
    boomGeo.rotateX(Math.PI / 2);
    this.boom = new THREE.Mesh(boomGeo, m.deck);
    this.boom.position.set(0, 0, -BOOM_LEN / 2);
    this.root.add(this.boom);
    this.geometries.push(boomGeo);

    // Vela recogida: rollo sobre la botavara; visible solo con la vela arriada.
    const furledLen = SAIL_LOOK.furledLengthM;
    const furledGeo = new THREE.CylinderGeometry(SAIL_LOOK.furledRadiusM, SAIL_LOOK.furledRadiusM, furledLen, 12);
    furledGeo.rotateX(Math.PI / 2);
    this.furled = new THREE.Mesh(furledGeo, m.sail);
    this.furled.position.set(0, 0, -SAIL_LOOK.furledOffsetM - furledLen / 2);
    this.root.add(this.furled);
    this.geometries.push(furledGeo);

    // Malla de la vela: triángulo (pujamen en la botavara, grátil en el mástil, pujamen de la cabeza a la escota).
    const N = SAIL_LOOK.gridDivisions;
    const rowStart: number[] = [];
    let count = 0;
    for (let j = 0; j <= N; j++) {
      rowStart.push(count);
      count += N - j + 1;
    }
    this.vertexCount = count;
    const idx = (i: number, j: number): number => rowStart[j]! + i;
    const index: number[] = [];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N - j; i++) {
        index.push(idx(i, j), idx(i + 1, j), idx(i, j + 1));
        if (i < N - j - 1) index.push(idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1));
      }
    }
    this.coordA = new Float32Array(count);
    this.coordB = new Float32Array(count);
    const uv = new Float32Array(count * 2);
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N - j; i++) {
        const k = idx(i, j);
        const a = i / N;
        const b = j / N;
        this.coordA[k] = a;
        this.coordB[k] = b;
        uv[2 * k] = a * BOOM_LEN; // tile de textura = 1 m, como el resto del barco
        uv[2 * k + 1] = b * LUFF_MAX_M;
      }
    }
    this.positions = new Float32Array(count * 3);
    this.sailGeo = new THREE.BufferGeometry();
    this.sailGeo.setIndex(index);
    const posAttr = new THREE.BufferAttribute(this.positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    this.sailGeo.setAttribute('position', posAttr);
    this.sailGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geometries.push(this.sailGeo);
    this.sail = new THREE.Mesh(this.sailGeo, m.sail);
    this.sail.frustumCulled = false;
    this.root.add(this.sail);
  }

  /**
   * Actualiza la forma. `c` es el estado de controles del tick (izado, viento aparente, fuerza, viento y rumbo).
   * `renderTimeS` es el reloj de render (s) y solo mueve el gualdrapeo.
   */
  update(c: ShipControlsState, renderTimeS: number): void {
    const hoist = clamp(Number.isFinite(c.hoist) ? c.hoist : 0, 0, 1);
    const raised = hoist > 0;
    this.furled.visible = !raised;
    this.sail.visible = raised;
    const awa = Number.isFinite(c.apparentWindAngleRad) ? c.apparentWindAngleRad : 0;
    // La botavara se va a sotavento: el lado contrario al que viene el viento aparente (+ = estribor, gira a babor).
    this.root.rotation.y = raised ? Math.sign(awa) * Math.min(Math.abs(awa), BOOM_MAX_RAD) : 0;
    if (!raised) return;

    const fill = clamp(c.sailForceN / REF_FORCE_N, 0, 1);
    const twa = trueWindAngleRad(c);
    // Gualdrapeo: en la zona muerta del viento verdadero, o con casi nada de fuerza. Transiciones suaves.
    const flapTwa = 1 - smoothstep(DEAD_ZONE_RAD, DEAD_ZONE_RAD + (SAIL_LOOK.flapTwaBandDeg * Math.PI) / 180, twa);
    const flapFill = 1 - smoothstep(SAIL_LOOK.flapFillStart, SAIL_LOOK.flapFillEnd, fill);
    const flap = Math.max(flapTwa, flapFill);

    const belly = SAIL_LOOK.bellyMaxM * hoist * fill * (1 - flap);
    const twist = SAIL_LOOK.twistM * hoist * fill * (1 - flap);
    const ripple = SAIL_LOOK.flapAmpM * hoist * flap;
    const side = awa < 0 ? 1 : -1; // sotavento en coordenadas locales del pivote
    const h = LUFF_MAX_M * hoist;
    const w = 2 * Math.PI * SAIL_LOOK.flapHz * (Number.isFinite(renderTimeS) ? renderTimeS : 0);
    for (let k = 0; k < this.vertexCount; k++) {
      const a = this.coordA[k]!;
      const b = this.coordB[k]!;
      // Bolsa parabólica en el pujamen y torsión de la cabeza hacia sotavento.
      const bag = 4 * a * b;
      const wave = 0.7 * Math.sin(w + 5 * b + 3 * a) + 0.3 * Math.sin(1.7 * w + 9 * a - 4 * b);
      const dx = side * (belly * bag + twist * b) + ripple * wave;
      this.positions[3 * k] = dx;
      this.positions[3 * k + 1] = h * b;
      this.positions[3 * k + 2] = -BOOM_LEN * a;
    }
    const posAttr = this.sailGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    this.sailGeo.computeVertexNormals();
  }

  /** Libera geometrías propias (los materiales los posee ShipView). */
  dispose(): void {
    for (const g of this.geometries) g.dispose();
  }
}
