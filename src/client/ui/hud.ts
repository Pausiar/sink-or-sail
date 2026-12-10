// HUD mínimo de primera persona (PLAN.md M4.6): punto de mira y texto de interacción ("E: Timón", "E: Ancla"…).
// El texto sale de la misma detección que usa la sim (pickInteractable y ladderInReachFromSea de interaction.ts):
// aquí no se repite ninguna geometría. `interactPrompt` es pura (testeable en Node); `PlayerHud` solo pinta el DOM.
import type { PlayerState, ShipPose } from '../../sim/core/state';
import { worldDirToShip, worldToShip } from '../../sim/player/boarding';
import { ladderInReachFromSea, pickInteractable } from '../../sim/player/interaction';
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

/** Punto de mira y texto de interacción superpuestos. */
export class PlayerHud {
  private readonly root: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private shown: string | null | undefined = undefined;
  private active: boolean | undefined = undefined;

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
  }

  /** Muestra u oculta todo el HUD (punto de mira y texto). */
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
}
