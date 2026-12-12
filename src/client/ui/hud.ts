// HUD de primera persona: punto de mira y texto de interacción (PLAN.md M4.6) y estado de la partida (PLAN.md M6.7):
// agua de la bodega, estructura, tablas, brea y objeto en mano; aviso "¡VÍA DE AGUA!"; flecha al agujero abierto
// más cercano desde la bodega; y pantalla de fin (victoria o derrota). El texto sale de la misma detección que usa la
// sim (pickInteractable y ladderInReachFromSea de interaction.ts): aquí no se repite ninguna geometría.
// Lo puro (tonos, rumbo, eventos y textos) no toca el DOM y se prueba en Node; `PlayerHud` y `EndScreen` solo pintan.
import { warnIcon } from './alerts';
import type { GamePhase, GameState, HoleState, InventoryState, PlayerState, ShipPose } from '../../sim/core/state';
import type { DefeatReason } from '../../sim/core/events';
import type { SimEvent } from '../../sim/simulation';
import { floorLevelAt } from '../../sim/items/pickups';
import { ITEM_IDS, itemDef, type ItemDefId } from '../../sim/items/itemDefs';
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
  installed: readonly ItemDefId[] = [],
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
  // Espejo (M11.3): E abre el selector de cosmético. Bomba (M11.2): solo achica con la mejora instalada.
  if (it.type === 'mirror') return 'E: Espejo';
  if (it.type === 'bilgePump') return installed.includes('bilgePump') ? 'E: Achicar con la bomba' : null;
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

/** Una ranura de la barra de inventario: objeto (o null si está vacía), nombre, cantidad y si es la activa. */
export interface InventorySlotView {
  readonly index: number;
  readonly defId: ItemDefId | null;
  readonly label: string;
  readonly count: number;
  readonly selected: boolean;
}

/** Las ranuras 1–5 del inventario, con la activa marcada (PLAN.md §2.5, M7.5). */
export function inventoryBarView(inv: InventoryState): InventorySlotView[] {
  return inv.slots.map((item, index) => ({
    index,
    defId: item?.defId ?? null,
    label: item ? itemDef(item.defId).label : '',
    count: item?.count ?? 1,
    selected: index === inv.selected,
  }));
}

/** Color de cada icono: un tono propio por definición (reparto uniforme del círculo cromático). */
function iconColor(defId: ItemDefId): string {
  const hue = (ITEM_IDS.indexOf(defId) * 360) / ITEM_IDS.length;
  return `hsl(${hue.toFixed(0)}, 60%, 58%)`;
}

/**
 * Icono de un objeto dibujado con canvas 2D (M7.5): una forma por tipo y un color propio por definición. Sin imágenes:
 * las ranuras se leen por forma y color, y el nombre va debajo.
 */
export function drawItemIcon(ctx: CanvasRenderingContext2D, defId: ItemDefId | null, size: number): void {
  ctx.clearRect(0, 0, size, size);
  if (defId === null) return;
  const def = itemDef(defId);
  const color = iconColor(defId);
  const c = size / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, size / 12);
  ctx.lineCap = 'round';
  switch (def.type) {
    case 'weapon': {
      ctx.beginPath();
      ctx.moveTo(c - size * 0.3, c + size * 0.3);
      ctx.lineTo(c + size * 0.3, c - size * 0.3);
      ctx.stroke();
      break;
    }
    case 'instrument': {
      ctx.beginPath();
      ctx.arc(c, c, size * 0.28, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'consumable': {
      ctx.beginPath();
      ctx.ellipse(c, c, size * 0.3, size * 0.2, -0.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'upgrade': {
      ctx.beginPath();
      ctx.moveTo(c, c - size * 0.3);
      ctx.lineTo(c + size * 0.3, c);
      ctx.lineTo(c, c + size * 0.3);
      ctx.lineTo(c - size * 0.3, c);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'cosmetic': {
      ctx.beginPath();
      ctx.arc(c, c + size * 0.1, size * 0.28, Math.PI, 0);
      ctx.stroke();
      break;
    }
    case 'currency': {
      ctx.beginPath();
      ctx.arc(c, c, size * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    default: {
      ctx.beginPath();
      ctx.moveTo(c - size * 0.3, c - size * 0.25);
      ctx.lineTo(c + size * 0.3, c - size * 0.25);
      ctx.lineTo(c + size * 0.2, c + size * 0.3);
      ctx.lineTo(c - size * 0.2, c + size * 0.3);
      ctx.closePath();
      ctx.fill();
    }
  }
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
  private readonly bar: HTMLDivElement;
  private readonly barSlots: { box: HTMLDivElement; canvas: HTMLCanvasElement; name: HTMLDivElement; count: HTMLDivElement }[] = [];
  private barKey = '';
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
    const leakText = document.createElement('span');
    leakText.textContent = '¡VÍA DE AGUA!';
    this.leak.appendChild(warnIcon(22));
    this.leak.appendChild(leakText);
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

    // Barra de 5 ranuras abajo al centro (M7.5): icono dibujado, nombre y cantidad; la activa, con borde.
    this.bar = document.createElement('div');
    this.bar.dataset.testid = 'hud-inventory';
    this.bar.style.cssText =
      'position:fixed;left:50%;bottom:56px;transform:translateX(-50%);display:flex;gap:6px;pointer-events:none;user-select:none;';
    for (let i = 0; i < TUNING.inventory.slotCount; i++) {
      const box = document.createElement('div');
      box.dataset.testid = `hud-slot-${i + 1}`;
      box.style.cssText =
        'width:84px;padding:4px;box-sizing:border-box;font:12px system-ui,sans-serif;color:#fff;text-align:center;' +
        'background:rgba(0,0,0,0.45);border:2px solid rgba(255,255,255,0.2);border-radius:4px;position:relative;';
      const canvas = document.createElement('canvas');
      canvas.width = 48;
      canvas.height = 48;
      canvas.style.cssText = 'width:48px;height:48px;display:block;margin:0 auto;';
      const name = document.createElement('div');
      name.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;';
      const count = document.createElement('div');
      count.style.cssText = 'position:absolute;top:2px;left:5px;font-weight:bold;text-shadow:0 0 2px #000;';
      count.textContent = String(i + 1);
      box.append(count, canvas, name);
      this.bar.appendChild(box);
      this.barSlots.push({ box, canvas, name, count });
    }
    this.root.appendChild(this.bar);
  }

  /** Pinta la barra de ranuras. Solo redibuja si cambia algo (objeto, cantidad o ranura activa). */
  updateInventory(slots: readonly InventorySlotView[]): void {
    const key = slots.map((s) => `${s.defId ?? '-'}${s.count}${s.selected ? '*' : ''}`).join('|');
    if (key === this.barKey) return;
    this.barKey = key;
    slots.forEach((s, i) => {
      const el = this.barSlots[i];
      if (!el) return;
      el.box.style.borderColor = s.selected ? '#ffe14d' : 'rgba(255,255,255,0.2)';
      el.name.textContent = s.label;
      el.count.textContent = `${i + 1}${s.count > 1 ? ` ×${s.count}` : ''}`;
      const ctx = el.canvas.getContext('2d');
      if (ctx) drawItemIcon(ctx, s.defId, el.canvas.width);
    });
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

/** Indicador de daño (PLAN.md M9.5): viñeta roja breve al recibir un golpe y barra de vida del jugador. */
export class DamageHud {
  private readonly vignette: HTMLDivElement;
  private readonly hpFill: HTMLDivElement;
  private readonly hpText: HTMLDivElement;
  private opacity = 0;

  constructor(parent: HTMLElement) {
    this.vignette = document.createElement('div');
    this.vignette.dataset.testid = 'damage-vignette';
    this.vignette.style.cssText =
      'position:fixed;inset:0;pointer-events:none;opacity:0;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 45%,rgba(200,20,20,0.85) 100%);';
    parent.appendChild(this.vignette);
    const bar = document.createElement('div');
    bar.dataset.testid = 'hp-bar';
    bar.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);width:220px;pointer-events:none;';
    this.hpText = document.createElement('div');
    this.hpText.style.cssText = 'font:12px sans-serif;color:#fff;text-shadow:0 0 2px #000;text-align:center;';
    const track = document.createElement('div');
    track.style.cssText = 'height:8px;background:rgba(0,0,0,0.5);border:1px solid #000;';
    this.hpFill = document.createElement('div');
    this.hpFill.style.cssText = 'height:100%;width:100%;background:#c83232;';
    track.appendChild(this.hpFill);
    bar.append(this.hpText, track);
    parent.appendChild(bar);
  }

  /** Dispara la viñeta (opacidad 1). Se llama en el mismo paso de sim que el evento PlayerHit. */
  flashDamage(): void {
    this.opacity = 1;
    this.vignette.style.opacity = '1';
  }

  /** Decae la viñeta en ~0,4 s con el reloj de render (sin azar). */
  update(dtS: number): void {
    if (this.opacity <= 0) return;
    this.opacity = Math.max(0, this.opacity - dtS * 2.5);
    this.vignette.style.opacity = String(this.opacity);
  }

  /** Opacidad actual de la viñeta (0 a 1), para pruebas. */
  vignetteOpacity(): number {
    return this.opacity;
  }

  setHealth(hp: number, max: number): void {
    const frac = Math.max(0, Math.min(1, hp / max));
    this.hpFill.style.width = `${(frac * 100).toFixed(1)}%`;
    this.hpText.textContent = `${Math.ceil(hp)} / ${max}`;
  }
}

/** Selector de ranura del espejo (PLAN.md M11.3): tres teclas (1 cabeza, 2 cara, 3 manos), E o Esc cierran. */
export class CosmeticSelector {
  private readonly el: HTMLDivElement;
  private open = false;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.setAttribute('data-testid', 'cosmetic-selector');
    this.el.style.cssText =
      'position:fixed;left:50%;bottom:18%;transform:translateX(-50%);font:14px system-ui,sans-serif;color:#fff;' +
      'background:rgba(0,0,0,0.6);padding:8px 14px;border-radius:6px;pointer-events:none;display:none;white-space:nowrap;';
    this.el.textContent = 'Espejo: 1 cabeza · 2 cara · 3 manos (E o Esc cierra)';
    parent.appendChild(this.el);
  }

  /** Abre o cierra el selector. */
  setOpen(on: boolean): void {
    this.open = on;
    this.el.style.display = on ? 'block' : 'none';
  }

  isOpen(): boolean {
    return this.open;
  }
}
