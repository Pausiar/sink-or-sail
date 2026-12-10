// HUD de primera persona: punto de mira y texto de interacción (PLAN.md M4.6) y estado de la partida (PLAN.md M6.7):
// agua de la bodega, estructura, tablas, brea y objeto en mano; aviso "¡VÍA DE AGUA!"; flecha al agujero abierto
// más cercano desde la bodega; y pantalla de fin (victoria o derrota). El texto sale de la misma detección que usa la
// sim (pickInteractable y ladderInReachFromSea de interaction.ts): aquí no se repite ninguna geometría.
// Lo puro (tonos, rumbo, eventos y textos) no toca el DOM y se prueba en Node; `PlayerHud` y `EndScreen` solo pintan.
import type { GamePhase, GameState, HoleState, PlayerState, ShipPose } from '../../sim/core/state';
import type { DefeatReason } from '../../sim/core/events';
import type { SimEvent } from '../../sim/simulation';
import { floorLevelAt } from '../../sim/items/pickups';
import { itemDef } from '../../sim/items/itemDefs';
import { handItem } from '../../sim/player/inventory';
import { worldDirToShip, worldToShip } from '../../sim/player/boarding';
import { ladderInReachFromSea, pickInteractable } from '../../sim/player/interaction';
import { SHIP_SHAPE } from '../../sim/ship/shipShape';
import { TUNING } from '../../shared/tuning';

/** Texto de interacción para el jugador `me`, o null si E no hace nada en su situación.
 * `others` son los demás jugadores (un puesto solo lo ocupa uno). `ship` hace falta para la escala desde el mar. */
export function interactPrompt(
  me: PlayerState,
  others: readonly PlayerState[],
  ship: ShipPose | null,
): string | null {
  // Subiendo por la escala no hay acción posible.
  if (me.climb !== null) return null;

  if (me.frame === 'world') {
    if (!ship) return null;
    const eye = { x: me.worldPos.x, y: me.worldPos.y + TUNING.player.eyeHeightM, z: me.worldPos.z };
    const dir = lookWorldDir(me.yaw, me.pitch);
    const inReach = ladderInReachFromSea(worldToShip(ship, eye), worldDirToShip(ship, dir));
    return inReach ? 'E: Subir' : null;
  }

  // En cubierta, con puesto ocupado: E lo suelta.
  if (me.station) {
    if (me.station.type === 'helm') return 'E: Soltar timón';
    if (me.station.type === 'capstan') return 'E: Soltar cabrestante';
    return null;
  }

  const it = pickInteractable(me.localPos, me.yaw, me.pitch);
  if (!it) return null;
  // Un puesto ocupado por otro jugador no admite E.
  if (others.some((q) => q.id !== me.id && q.station?.id === it.id)) return null;
  if (it.type === 'helm') return 'E: Timón';
  if (it.type === 'capstan') return 'E: Ancla';
  // La escotilla y la escala de cubierta no tienen acción en M4: no se anuncian.
  return null;
}

/** Vector de mirada del mundo para yaw y pitch (mismo convenio que pickInteractable: yaw 0 mira a +z). */
function lookWorldDir(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const cp = Math.cos(pitch);
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp };
}

// ---------------------------------------------------------------------------------------------------------------
// Lógica pura del estado de partida (PLAN.md M6.7)
// ---------------------------------------------------------------------------------------------------------------

/** Segundos de tiempo de sim que dura el aviso "¡VÍA DE AGUA!" tras abrirse un agujero (PLAN.md M6.7). */
export const LEAK_WARNING_S = 2;

/** Tono de la barra de agua: calma, tobillos (1500 L), cintura (3600 L) y alarma (4800 L), §2.4. */
export type WaterTone = 'calm' | 'ankle' | 'waist' | 'alarm';

/** Tono de aviso según los litros de la bodega. */
export function waterTone(liters: number): WaterTone {
  const F = TUNING.flood;
  if (liters >= F.alarmL) return 'alarm';
  if (liters >= F.waistL) return 'waist';
  if (liters >= F.ankleL) return 'ankle';
  return 'calm';
}

/**
 * Ángulo (rad) de un punto respecto a la mirada: 0 = delante, positivo = a la derecha. `dx` y `dz` van en el marco
 * del barco. Con yaw 0 se mira a +z y la derecha es −x (ver `LocalInput`): derecha = (−cos yaw, sin yaw).
 */
export function relativeBearing(dx: number, dz: number, yaw: number): number {
  const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const right = -dx * Math.cos(yaw) + dz * Math.sin(yaw);
  return Math.atan2(right, forward);
}

/** Agujero abierto más cercano: id de ranura, distancia horizontal (m) y rumbo relativo a la mirada (rad). */
export interface HoleTarget {
  readonly slotId: number;
  readonly distanceM: number;
  readonly bearingRad: number;
}

/**
 * Agujero abierto más cercano a los pies del jugador (distancia horizontal en el marco del barco), o null si no hay
 * ninguno. Las ranuras desconocidas se ignoran.
 */
export function nearestOpenHole(
  holes: readonly HoleState[],
  feet: { readonly x: number; readonly z: number },
  yaw: number,
): HoleTarget | null {
  let best: HoleTarget | null = null;
  for (const h of holes) {
    const slot = SHIP_SHAPE.holeSlots.find((s) => s.id === h.slotId);
    if (!slot) continue;
    const dx = slot.position.x - feet.x;
    const dz = slot.position.z - feet.z;
    const distanceM = Math.hypot(dx, dz);
    if (best === null || distanceM < best.distanceM) {
      best = { slotId: h.slotId, distanceM, bearingRad: relativeBearing(dx, dz, yaw) };
    }
  }
  return best;
}

/** La flecha solo aparece a pie, dentro de la bodega, con algún agujero abierto. */
export function holeArrowVisible(me: PlayerState, holes: readonly HoleState[]): boolean {
  return me.frame === 'deck' && floorLevelAt(me.localPos.y) === SHIP_SHAPE.hold.floorY && holes.length > 0;
}

/**
 * Lo que el HUD recuerda de los eventos de la partida: el aviso de vía de agua (2 s de tiempo de sim desde cada
 * `HoleOpened`) y el motivo de la derrota (`Defeat`). Una instancia por partida.
 */
export class HudEvents {
  private leakUntilS = -Infinity;
  private defeat: DefeatReason | null = null;

  /** Registra los eventos de un tick. `timeS` es el tiempo de sim al que llegan. */
  onEvents(events: readonly SimEvent[], timeS: number): void {
    for (const e of events) {
      if (e.type === 'HoleOpened') this.leakUntilS = timeS + LEAK_WARNING_S;
      else if (e.type === 'Defeat') this.defeat = e.reason;
    }
  }

  /** true mientras dura el aviso de vía de agua. */
  leakActive(timeS: number): boolean {
    return timeS < this.leakUntilS;
  }

  /** Motivo de la derrota según el evento recibido, o null si no ha llegado ninguno. */
  get defeatReason(): DefeatReason | null {
    return this.defeat;
  }
}

/** Cifras del estado del jugador y del barco que muestra el panel de estado. */
export interface StatusView {
  readonly waterL: number;
  /** Fracción del agua frente a la capacidad de hundimiento (0..1), para la barra. */
  readonly waterFrac: number;
  readonly tone: WaterTone;
  readonly structure: number;
  readonly planks: number;
  readonly tar: number;
  /** Texto del objeto en mano. */
  readonly hand: string;
}

/** Datos del panel de estado para el jugador `me` en el estado `st`. */
export function statusView(st: GameState, me: PlayerState): StatusView {
  const item = handItem(me.inventory);
  let hand = 'mano vacía';
  if (item) {
    const label = itemDef(item.defId).label;
    hand = item.defId === 'bucket' ? `${label} (${Math.round(item.liters)} L)` : label;
  }
  const floodL = st.hull.floodL;
  return {
    waterL: Math.round(floodL),
    waterFrac: Math.min(1, Math.max(0, floodL / TUNING.flood.sinkL)),
    tone: waterTone(floodL),
    structure: Math.max(0, Math.round(st.hull.structure)),
    planks: me.inventory.planks,
    tar: me.inventory.tar,
    hand,
  };
}

/** Texto de la pantalla de fin de partida. */
export interface EndView {
  readonly title: string;
  readonly detail: string;
}

/**
 * Texto de la pantalla de fin según la fase y el motivo de la derrota. Sin motivo recibido, se deduce del estado con
 * la misma prioridad que las reglas (M6.5): estructura agotada antes que hundimiento. Null mientras la partida sigue.
 */
export function endView(phase: GamePhase, st: GameState, events: HudEvents): EndView | null {
  if (phase === 'playing') return null;
  if (phase === 'won') return { title: 'VICTORIA', detail: 'Has llegado al puerto.' };
  const reason = events.defeatReason ?? (st.hull.structure <= 0 ? 'structure' : 'sinking');
  return {
    title: 'DERROTA',
    detail: reason === 'structure' ? 'El barco se ha partido en dos.' : 'El barco se ha hundido.',
  };
}

/** Color de la barra de agua por tono. */
const TONE_COLOR: Record<WaterTone, string> = {
  calm: '#4fa3ff',
  ankle: '#e6d04f',
  waist: '#ff9233',
  alarm: '#ff3b3b',
};

/** Número en español (coma decimal) con una cifra. */
function metres(d: number): string {
  return d.toFixed(1).replace('.', ',');
}

// ---------------------------------------------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------------------------------------------

/** Punto de mira, texto de interacción, panel de estado, aviso y flecha superpuestos. */
export class PlayerHud {
  private readonly root: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private readonly water: HTMLDivElement;
  private readonly waterBar: HTMLDivElement;
  private readonly structure: HTMLDivElement;
  private readonly counters: HTMLDivElement;
  private readonly hand: HTMLDivElement;
  private readonly leak: HTMLDivElement;
  private readonly arrow: HTMLDivElement;
  private readonly arrowGlyph: HTMLDivElement;
  private readonly arrowText: HTMLDivElement;
  private shown: string | null | undefined = undefined;
  private active: boolean | undefined = undefined;
  private statusKey = '';
  private leakShown: boolean | undefined = undefined;
  private arrowKey = '';

  constructor(parent: HTMLElement) {
    // Contenedor sin estilo propio: se oculta entero fuera de primera persona.
    this.root = document.createElement('div');
    this.root.style.cssText = 'position:fixed;inset:0;pointer-events:none;';
    parent.appendChild(this.root);

    const crosshair = document.createElement('div');
    crosshair.style.cssText =
      'position:fixed;left:50%;top:50%;width:4px;height:4px;margin:-2px 0 0 -2px;' +
      'background:rgba(255,255,255,0.85);border-radius:50%;box-shadow:0 0 0 1px rgba(0,0,0,0.5);pointer-events:none;';
    this.root.appendChild(crosshair);

    this.prompt = document.createElement('div');
    this.prompt.style.cssText =
      'position:fixed;left:50%;top:calc(50% + 18px);transform:translateX(-50%);padding:4px 10px;' +
      'font:15px system-ui,sans-serif;color:#fff;background:rgba(0,0,0,0.45);border-radius:4px;' +
      'pointer-events:none;user-select:none;white-space:nowrap;display:none;';
    this.root.appendChild(this.prompt);

    // Panel de estado abajo a la derecha (arriba a la izquierda está el depurador y abajo a la izquierda la ayuda):
    // agua (con barra), estructura, contadores y objeto en mano.
    const panel = document.createElement('div');
    panel.style.cssText =
      'position:fixed;right:12px;bottom:12px;min-width:220px;padding:8px 10px;font:14px system-ui,sans-serif;' +
      'color:#fff;background:rgba(0,0,0,0.45);border-radius:4px;pointer-events:none;user-select:none;';
    this.root.appendChild(panel);
    this.water = document.createElement('div');
    this.water.dataset.testid = 'hud-water';
    panel.appendChild(this.water);
    const barBox = document.createElement('div');
    barBox.style.cssText = 'height:8px;margin:4px 0 8px;background:rgba(255,255,255,0.2);border-radius:2px;';
    panel.appendChild(barBox);
    this.waterBar = document.createElement('div');
    this.waterBar.dataset.testid = 'hud-water-bar';
    this.waterBar.style.cssText = 'height:100%;width:0%;border-radius:2px;background:#4fa3ff;';
    barBox.appendChild(this.waterBar);
    this.structure = document.createElement('div');
    this.structure.dataset.testid = 'hud-structure';
    panel.appendChild(this.structure);
    this.counters = document.createElement('div');
    this.counters.dataset.testid = 'hud-counters';
    panel.appendChild(this.counters);
    this.hand = document.createElement('div');
    this.hand.dataset.testid = 'hud-hand';
    panel.appendChild(this.hand);

    // Aviso de vía de agua: centrado arriba, oculto por defecto.
    this.leak = document.createElement('div');
    this.leak.dataset.testid = 'hud-leak';
    this.leak.textContent = '¡VÍA DE AGUA!';
    this.leak.style.cssText =
      'position:fixed;left:50%;top:14%;transform:translateX(-50%);padding:6px 16px;font:bold 26px system-ui,sans-serif;' +
      'color:#fff;background:rgba(180,20,20,0.85);border-radius:4px;pointer-events:none;user-select:none;' +
      'white-space:nowrap;display:none;';
    this.root.appendChild(this.leak);

    // Flecha al agujero abierto más cercano: abajo al centro, girada según el rumbo relativo a la mirada.
    this.arrow = document.createElement('div');
    this.arrow.dataset.testid = 'hud-arrow';
    this.arrow.style.cssText =
      'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);display:none;text-align:center;' +
      'font:14px system-ui,sans-serif;color:#fff;text-shadow:0 0 3px #000;pointer-events:none;user-select:none;';
    this.arrowGlyph = document.createElement('div');
    this.arrowGlyph.style.cssText = 'font-size:34px;line-height:1;';
    this.arrowGlyph.textContent = '▲';
    this.arrowText = document.createElement('div');
    this.arrow.appendChild(this.arrowGlyph);
    this.arrow.appendChild(this.arrowText);
    this.root.appendChild(this.arrow);
  }

  /** Muestra u oculta todo el HUD (punto de mira, texto y panel). */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    this.root.style.display = on ? 'block' : 'none';
  }

  /** Muestra el texto de interacción (o lo oculta con null). Solo toca el DOM si cambia. */
  update(text: string | null): void {
    if (text === this.shown) return;
    this.shown = text;
    this.prompt.textContent = text ?? '';
    this.prompt.style.display = text === null ? 'none' : 'block';
  }

  /** Pinta el panel de estado. Solo toca el DOM si alguna cifra cambia. */
  updateStatus(v: StatusView): void {
    const key = `${v.waterL}|${v.tone}|${v.structure}|${v.planks}|${v.tar}|${v.hand}`;
    if (key === this.statusKey) return;
    this.statusKey = key;
    this.water.textContent = `Agua: ${v.waterL} / ${TUNING.flood.sinkL} L`;
    this.waterBar.style.width = `${(v.waterFrac * 100).toFixed(2)}%`;
    this.waterBar.style.background = TONE_COLOR[v.tone];
    this.structure.textContent = `Estructura: ${v.structure} / ${TUNING.hull.structureMax}`;
    this.counters.textContent = `Tablas: ${v.planks} · Brea: ${v.tar}`;
    this.hand.textContent = `En mano: ${v.hand}`;
  }

  /** Muestra u oculta el aviso "¡VÍA DE AGUA!". */
  setLeak(on: boolean): void {
    if (on === this.leakShown) return;
    this.leakShown = on;
    this.leak.style.display = on ? 'block' : 'none';
  }

  /** Muestra la flecha hacia el agujero (o la oculta con null). Solo toca el DOM si cambia. */
  updateArrow(target: HoleTarget | null): void {
    const key = target === null ? '' : `${target.slotId}|${metres(target.distanceM)}|${target.bearingRad.toFixed(2)}`;
    if (key === this.arrowKey) return;
    this.arrowKey = key;
    if (target === null) {
      this.arrow.style.display = 'none';
      return;
    }
    this.arrow.style.display = 'block';
    this.arrowGlyph.style.transform = `rotate(${target.bearingRad}rad)`;
    this.arrowText.textContent = `Agujero a ${metres(target.distanceM)} m`;
  }
}

/** Pantalla de fin provisional (PLAN.md M6.7): título, motivo y "R: reiniciar". Oculta mientras la partida sigue. */
export class EndScreen {
  private readonly root: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly detail: HTMLDivElement;
  private shownKey: string | null | undefined = undefined;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.dataset.testid = 'end-screen';
    this.root.style.cssText =
      'position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;' +
      'background:rgba(0,0,0,0.6);color:#fff;font:16px system-ui,sans-serif;pointer-events:none;user-select:none;';
    parent.appendChild(this.root);
    this.title = document.createElement('div');
    this.title.dataset.testid = 'end-title';
    this.title.style.cssText = 'font:bold 64px system-ui,sans-serif;letter-spacing:4px;margin-bottom:12px;';
    this.root.appendChild(this.title);
    this.detail = document.createElement('div');
    this.detail.dataset.testid = 'end-detail';
    this.detail.style.cssText = 'margin-bottom:28px;';
    this.root.appendChild(this.detail);
    const hint = document.createElement('div');
    hint.textContent = 'R: reiniciar';
    hint.style.cssText = 'opacity:0.85;';
    this.root.appendChild(hint);
  }

  /** Pinta el texto de fin, o oculta la pantalla con null. Solo toca el DOM si cambia. */
  update(v: EndView | null): void {
    const key = v === null ? null : `${v.title}|${v.detail}`;
    if (key === this.shownKey) return;
    this.shownKey = key;
    if (v === null) {
      this.root.style.display = 'none';
      return;
    }
    this.title.textContent = v.title;
    this.detail.textContent = v.detail;
    this.root.style.display = 'flex';
  }
}
