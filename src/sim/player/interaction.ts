// Interacción y puestos (PLAN.md M4.4). Módulo puro: sin DOM ni azar.
// Interactuables fijos en cubierta (timón, cabrestante, escala de abordaje y escotilla). Se detectan con un rayo
// desde los ojos del jugador, con alcance TUNING.interaction.rangeM. Un puesto (timón o cabrestante) lo ocupa un
// solo jugador: mientras lo ocupa, su movimiento se redirige al barco y el jugador queda fijo en el puesto.
// Escala y escotilla se detectan pero no ocupan nada hasta M4.5.

import { TUNING } from '../../shared/tuning';
import type { PlayerId } from '../../shared/types';
import type { PlayerState, StationType } from '../core/state';
import type { Vec3 } from '../physics/buoyancy';
import { DECK_LAYOUT } from '../physics/deckWorld';
import { SHIP_SHAPE } from '../ship/shipShape';
import { emptyInputFrame, type PlayerInputFrame } from '../players/inputFrame';

const I = TUNING.interaction;
const P = TUNING.player;
const HALF_LEN = SHIP_SHAPE.lengthM / 2;
/** Umbral de la palanca de vela: por encima de él, W/S cuenta como pulsación de vela. */
const SAIL_KEY_THRESHOLD = 0.5;

/** Tipo de interactuable: un puesto, la escala o escotilla, o la caja de tablas de la bodega (M6.3). */
export type InteractableType = StationType | 'plankChest' | 'upgradeMount' | 'bilgePump' | 'mirror';

/** Interactuable del barco. Posición en planta (m, coordenadas locales del barco). */
export interface Interactable {
  readonly id: string;
  readonly type: InteractableType;
  readonly pos: { readonly x: number; readonly z: number };
  /** Radio de la zona del objeto para el rayo (m). */
  readonly radiusM: number;
  /** Punto donde se planta el jugador al ocupar el puesto. Solo los puestos lo tienen. */
  readonly stand?: { readonly x: number; readonly z: number };
  /** Altura del centro (m). Por defecto, el punto de mira sobre la cubierta. La caja está en la bodega. */
  readonly centerY?: number;
}

/**
 * Convenio de signos del timón: steerDelta > 0 gira la rueda a babor (par de guiñada positivo, el rumbo disminuye);
 * steerDelta < 0 la gira a estribor (la derecha vista desde el puesto, la que sigue D). Medido en
 * tests/unit/interaction.test.ts (D − A > 0 en rumbo).
 */

/** Órdenes que un puesto añade al barco en este tick. */
export interface StationOrders {
  readonly steerDelta: number;
  readonly sailDelta: number;
  readonly anchorToggle: boolean;
}

const CAPSTAN = SHIP_SHAPE.capstan.base;
const HELM = SHIP_SHAPE.rudder;

/**
 * Interactuables del barco, derivados de la forma del barco (sin números sueltos):
 * timón a popa con el jugador plantado a proa del poste; cabrestante a proa con el jugador a popa de él;
 * escala de abordaje en el hueco de la barandilla de popa; escotilla sobre la escalera de la bodega;
 * caja de tablas en la bodega (M6.3).
 */
export const DECK_INTERACTABLES: readonly Interactable[] = [
  {
    id: 'helm',
    type: 'helm',
    pos: { x: HELM.x, z: HELM.z },
    radiusM: I.helmRadiusM,
    stand: { x: HELM.x, z: HELM.z + I.standOffsetM },
  },
  {
    // Punto de montaje de mejoras (M11.2): E con la mejora en la mano, unos 2 s.
    id: 'upgradeMount',
    type: 'upgradeMount',
    pos: { x: -1.2, z: -5.0 },
    radiusM: I.capstanRadiusM,
  },
  {
    id: 'capstan',
    type: 'capstan',
    pos: { x: CAPSTAN.x, z: CAPSTAN.z },
    radiusM: I.capstanRadiusM,
    stand: { x: CAPSTAN.x, z: CAPSTAN.z - I.standOffsetM },
  },
  { id: 'ladder', type: 'ladder', pos: { x: 0, z: -HALF_LEN }, radiusM: I.ladderRadiusM },
  {
    id: 'hatch',
    type: 'hatch',
    pos: { x: 0, z: (DECK_LAYOUT.hatchZFromM + DECK_LAYOUT.hatchZToM) / 2 },
    radiusM: I.hatchRadiusM,
  },
  {
    // Espejo de la bodega (M11.3): E con el cosmético en la mano lo equipa en el espejo.
    id: 'mirror',
    type: 'mirror',
    pos: { x: SHIP_SHAPE.mirror.center.x, z: SHIP_SHAPE.mirror.center.z + I.plankChestRadiusM },
    radiusM: I.plankChestRadiusM,
    centerY: SHIP_SHAPE.mirror.center.y,
  },
  {
    // Bomba de achique (M11.2): en la bodega, al otro lado de la caja de tablas. Solo achica con la mejora instalada.
    id: 'bilgePump',
    type: 'bilgePump',
    pos: { x: -SHIP_SHAPE.plankBox.center.x, z: SHIP_SHAPE.plankBox.center.z },
    radiusM: I.plankChestRadiusM,
    centerY: SHIP_SHAPE.plankBox.center.y,
  },
  {
    id: 'plankChest',
    type: 'plankChest',
    pos: { x: SHIP_SHAPE.plankBox.center.x, z: SHIP_SHAPE.plankBox.center.z },
    radiusM: I.plankChestRadiusM,
    centerY: SHIP_SHAPE.plankBox.center.y,
  },
];

/** Tipos que ocupan un puesto en M4.4. */
const OCCUPIABLE: ReadonlySet<InteractableType> = new Set<InteractableType>(['helm', 'capstan']);

/** Intersección de un rayo unitario (origen o, dirección d) con una esfera (centro c, radio r). Null si no corta. */
export function raySphereT(o: Vec3, d: Vec3, c: Vec3, r: number): number | null {
  const ox = o.x - c.x;
  const oy = o.y - c.y;
  const oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  if (cc <= 0) return 0; // el origen ya está dentro de la esfera
  const disc = b * b - cc;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : null;
}

/**
 * Interactuable más cercano que corta el rayo de la mirada del jugador (yaw y pitch, alcance rangeM).
 * Los ojos están a P.eyeHeightM sobre los pies. Null si no hay ninguno a alcance.
 */
export function pickInteractable(feet: Vec3, yaw: number, pitch: number): Interactable | null {
  const cp = Math.cos(pitch);
  const dir: Vec3 = { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp };
  const eye: Vec3 = { x: feet.x, y: feet.y + P.eyeHeightM, z: feet.z };
  let best: Interactable | null = null;
  let bestT = Infinity;
  for (const it of DECK_INTERACTABLES) {
    const center: Vec3 = { x: it.pos.x, y: it.centerY ?? SHIP_SHAPE.deckY + I.focusHeightM, z: it.pos.z };
    const t = raySphereT(eye, dir, center, it.radiusM);
    if (t !== null && t <= I.rangeM && t < bestT) {
      best = it;
      bestT = t;
    }
  }
  return best;
}

/** Centro de la escala de abordaje para el rayo desde el mar: su punto medio sobre el casco (m, local). */
const LADDER_SEA_CENTER: Vec3 = {
  x: 0,
  y: (SHIP_SHAPE.boardingLadder.bottomY + SHIP_SHAPE.boardingLadder.topY) / 2,
  z: -HALF_LEN,
};

/**
 * true si el rayo (origen y dirección en coordenadas locales del barco, dirección unitaria) alcanza la escala de
 * abordaje a menos de rangeM. Lo usa el jugador en el mar, que mira desde el agua (M4.5).
 */
export function ladderInReachFromSea(origin: Vec3, dir: Vec3): boolean {
  const ladder = byId('ladder');
  if (!ladder) throw new Error('ladderInReachFromSea: no hay escala de abordaje');
  const t = raySphereT(origin, dir, LADDER_SEA_CENTER, ladder.radiusM);
  return t !== null && t <= I.rangeM;
}

/** Distancia horizontal (m) de los pies del jugador al centro del interactuable. */
function horizontalDistance(feet: Vec3, it: Interactable): number {
  return Math.hypot(feet.x - it.pos.x, feet.z - it.pos.z);
}

/** Interactuable por id (de la lista fija). */
function byId(id: string): Interactable | undefined {
  return DECK_INTERACTABLES.find((it) => it.id === id);
}

/** Ids de los puestos ocupados por otros jugadores (un puesto solo lo ocupa un jugador). */
function occupiedBy(players: readonly PlayerState[], id: string, except: PlayerId): boolean {
  return players.some((q) => q.id !== except && q.station?.id === id);
}

/** Dirección de vela pedida por W/S: -1, 0 o 1. */
function sailKeyDir(moveZ: number): number {
  if (moveZ > SAIL_KEY_THRESHOLD) return 1;
  if (moveZ < -SAIL_KEY_THRESHOLD) return -1;
  return 0;
}

/**
 * Avanza los puestos un tick (M4.4). Muta `station`, la posición fija y los campos de pulsación de cada jugador.
 * Devuelve las órdenes que los puestos dan al barco este tick: el timón toma A/D (steerDelta) y W/S por flanco
 * (sailDelta, un paso de izado por pulsación); el cabrestante, al ocuparlo, alterna el ancla.
 * Orden de los jugadores: el de `players`, así que el resultado es determinista.
 */
export function stepStations(
  players: readonly PlayerState[],
  inputs: ReadonlyMap<PlayerId, PlayerInputFrame>,
): StationOrders[] {
  const orders: StationOrders[] = [];
  for (const p of players) {
    // En el mar (M4.5) el jugador no ocupa puestos: su E lo gestiona playerSystem (escala de abordaje).
    if (p.frame !== 'deck') continue;
    const f = inputs.get(p.id) ?? emptyInputFrame();
    const pressed = f.interact && !p.interactHeld;
    p.interactHeld = f.interact;
    const dir = sailKeyDir(f.moveZ);
    const sailEdge = dir !== 0 && dir !== p.helmSailDir ? dir : 0;
    p.helmSailDir = dir;

    if (p.station) {
      const it = byId(p.station.id);
      const away = it !== undefined && horizontalDistance(p.localPos, it) > I.releaseRadiusM;
      if (pressed || away) {
        p.station = null;
        continue;
      }
      if (p.station.type === 'helm') {
        orders.push({ steerDelta: Math.max(-1, Math.min(1, f.moveX)), sailDelta: sailEdge, anchorToggle: false });
      }
      continue;
    }

    if (!pressed) continue;
    const it = pickInteractable(p.localPos, p.yaw, p.pitch);
    if (!it || !OCCUPIABLE.has(it.type) || !it.stand) continue;
    if (occupiedBy(players, it.id, p.id)) continue;
    const type = it.type as StationType;
    p.station = { id: it.id, type };
    p.localPos = { x: it.stand.x, y: SHIP_SHAPE.deckY, z: it.stand.z };
    if (type === 'capstan') orders.push({ steerDelta: 0, sailDelta: 0, anchorToggle: true });
  }
  return orders;
}
