// Brújula superior (PLAN.md M5.5). Dos partes separadas:
// - computeCompass: lógica pura (sin DOM, testeable en Node). Dado el rumbo de la vista, posiciones y viento,
//   devuelve los marcadores con su ángulo relativo y su posición horizontal en la cinta (0..1).
// - CompassHud: solo pinta el DOM con ese resultado.
// Convención (igual que debugHud.ts): rumbo 0° = +Z (norte), 90° = +X (este), sentido horario.
// El viento se muestra por DONDE VIENE: dirRad es hacia donde sopla, así que viene de dirRad + π.

/** Constantes visuales de la brújula (no son números de juego: no van a tuning.ts, como ISLAND_VIEW). */
export const COMPASS_VIEW = {
  /** Semiancho visible de la cinta (grados a cada lado del rumbo). Fuera de él, los marcadores se pegan al borde. */
  halfSpanDeg: 90,
  /** Distancia máxima desde la orilla de una isla para que aparezca su marcador (m). */
  islandRangeM: 400,
  /** Ancho de la cinta en píxeles. */
  widthPx: 360,
  /** Altura total de la cinta en píxeles. */
  heightPx: 64,
} as const;

const RAD_TO_DEG = 180 / Math.PI;
const CARDINALS = [
  { label: 'N', deg: 0 },
  { label: 'E', deg: 90 },
  { label: 'S', deg: 180 },
  { label: 'O', deg: 270 },
] as const;

/** Módulo en [0, 360). */
function wrap360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** Rumbo de brújula (grados) de un vector horizontal (x, z): 0 = +Z, 90 = +X. Mismo cálculo que DebugHud. */
export function bearingDeg(x: number, z: number): number {
  return wrap360(Math.atan2(x, z) * RAD_TO_DEG);
}

/** Dirección de la que VIENE el viento (grados). dirRad es hacia donde sopla (WindState de la sim). */
export function windFromDeg(dirRad: number): number {
  return bearingDeg(-Math.cos(dirRad), -Math.sin(dirRad));
}

/** Diferencia firmada entre un rumbo y el rumbo de la vista, en (-180, 180]. Negativa = a la izquierda. */
export function relativeDeg(bearing: number, heading: number): number {
  let d = wrap360(bearing - heading);
  if (d > 180) d -= 360;
  return d;
}

/** Posición horizontal en la cinta (0 = borde izquierdo, 1 = derecho) y si cae dentro del semiancho visible. */
export function tapeX(relDeg: number): { x: number; onScreen: boolean } {
  const h = COMPASS_VIEW.halfSpanDeg;
  const clamped = Math.max(-h, Math.min(h, relDeg));
  return { x: 0.5 + clamped / (2 * h), onScreen: Math.abs(relDeg) <= h };
}

/** Entrada de la brújula: rumbo de la vista (dirección horizontal = (sin h, cos h)), posiciones (m) y viento. */
export interface CompassInput {
  headingRad: number;
  viewer: { x: number; z: number };
  port: { x: number; z: number };
  islands: readonly { x: number; z: number; r: number }[];
  /** Distancia a la que se marcan islas (m). Con el catalejo (M11.2) es 1200; por defecto COMPASS_VIEW.islandRangeM. */
  markRangeM?: number;
  /** Hacia donde sopla el viento (rad, sobre (x, z)). */
  windDirRad: number;
  windSpeedMs: number;
}

/** Marcador de un punto del mundo en la cinta. */
export interface CompassMarker {
  /** Rumbo absoluto hacia el punto (grados). */
  bearingDeg: number;
  /** Diferencia con el rumbo de la vista (grados, sin recortar: también fuera de la cinta). */
  relDeg: number;
  /** Distancia (m): al centro del puerto, o a la orilla de la isla. */
  distM: number;
  /** Posición en la cinta, recortada a 0..1. */
  x: number;
  onScreen: boolean;
}

export interface CompassState {
  headingDeg: number;
  cardinals: { label: string; relDeg: number; x: number; onScreen: boolean }[];
  port: CompassMarker;
  /** Islas a ≤ COMPASS_VIEW.islandRangeM de la orilla, de la más cercana a la más lejana. */
  islands: CompassMarker[];
  /** Viento: de dónde viene (grados), velocidad y posición en la cinta. */
  wind: { fromDeg: number; speedMs: number; relDeg: number; x: number; onScreen: boolean };
}

/** Marcador para un punto en (px, pz) a distancia distM (ya calculada por el llamador). */
function markerAt(viewer: { x: number; z: number }, headingDeg: number, px: number, pz: number, distM: number): CompassMarker {
  const bearing = bearingDeg(px - viewer.x, pz - viewer.z);
  const relDeg = relativeDeg(bearing, headingDeg);
  const t = tapeX(relDeg);
  return { bearingDeg: bearing, relDeg, distM, x: t.x, onScreen: t.onScreen };
}

/**
 * Estado de la brújula: cardinales, puerto (siempre), islas a ≤ islandRangeM de la orilla y viento.
 * Pura: no lee la sim ni el DOM. El rumbo sale de la cámara o del jugador (el llamador lo calcula).
 */
export function computeCompass(input: CompassInput): CompassState {
  const headingDeg = bearingDeg(Math.sin(input.headingRad), Math.cos(input.headingRad));
  const { viewer, port } = input;

  const cardinals = CARDINALS.map((c) => {
    const relDeg = relativeDeg(c.deg, headingDeg);
    const t = tapeX(relDeg);
    return { label: c.label, relDeg, x: t.x, onScreen: t.onScreen };
  });

  const portDist = Math.hypot(port.x - viewer.x, port.z - viewer.z);
  const portMarker = markerAt(viewer, headingDeg, port.x, port.z, portDist);

  const islands: CompassMarker[] = [];
  for (const isl of input.islands) {
    const center = Math.hypot(isl.x - viewer.x, isl.z - viewer.z);
    const shoreDist = Math.max(0, center - isl.r);
    if (shoreDist > (input.markRangeM ?? COMPASS_VIEW.islandRangeM)) continue;
    islands.push(markerAt(viewer, headingDeg, isl.x, isl.z, shoreDist));
  }
  islands.sort((a, b) => a.distM - b.distM);

  const fromDeg = windFromDeg(input.windDirRad);
  const windRel = relativeDeg(fromDeg, headingDeg);
  const wt = tapeX(windRel);

  return {
    headingDeg,
    cardinals,
    port: portMarker,
    islands,
    wind: { fromDeg, speedMs: input.windSpeedMs, relDeg: windRel, x: wt.x, onScreen: wt.onScreen },
  };
}

/** Distancia legible en español: "320 m" o "4,2 km". */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

/** Brújula en pantalla: una cinta fija arriba al centro. Solo toca el DOM; la lógica está en computeCompass. */
export class CompassHud {
  private readonly root: HTMLDivElement;
  private readonly heading: HTMLDivElement;
  private readonly cardinalEls: HTMLDivElement[] = [];
  private readonly portEl: HTMLDivElement;
  private readonly windEl: HTMLDivElement;
  private readonly islandEls: HTMLDivElement[] = [];
  private visible: boolean | undefined = undefined;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.dataset.testid = 'compass';
    this.root.style.cssText =
      `position:fixed;left:50%;top:12px;transform:translateX(-50%);width:${COMPASS_VIEW.widthPx}px;` +
      `height:${COMPASS_VIEW.heightPx}px;background:rgba(0,0,0,0.45);border-radius:4px;overflow:hidden;` +
      'font:12px/1 system-ui,sans-serif;color:#fff;pointer-events:none;user-select:none;display:none;';
    parent.appendChild(this.root);

    // Fila 1: rumbo y viento (texto). Fila 2: cardinales. Fila 3: puerto y viento (triángulo). Fila 4: islas (no
    // comparten fila con el puerto: con el catalejo se solapaban).
    this.heading = document.createElement('div');
    this.heading.dataset.testid = 'compass-heading';
    this.heading.style.cssText = 'position:absolute;left:0;right:0;top:4px;text-align:center;font-weight:600;white-space:nowrap;';
    this.root.appendChild(this.heading);

    // Marca central fija: el rumbo de la vista pasa por aquí.
    const notch = document.createElement('div');
    notch.style.cssText =
      'position:absolute;left:50%;top:0;width:1px;height:100%;background:rgba(255,255,255,0.55);pointer-events:none;';
    this.root.appendChild(notch);

    for (let i = 0; i < CARDINALS.length; i++) {
      this.cardinalEls.push(this.label('compass-cardinal', 'color:#fff;font-weight:700;', 18));
    }
    this.portEl = this.label('compass-port', 'color:#ffcf5a;font-weight:700;white-space:nowrap;', 34);
    this.windEl = this.label('compass-wind', 'color:#9fd3ff;font-size:12px;', 33);
    this.windEl.textContent = '▼';
  }

  /** Crea una etiqueta absoluta dentro de la cinta, a la altura `topPx`. */
  private label(testid: string, extraCss: string, topPx: number): HTMLDivElement {
    const el = document.createElement('div');
    el.dataset.testid = testid;
    el.style.cssText = `position:absolute;top:${topPx}px;transform:translateX(-50%);${extraCss}`;
    this.root.appendChild(el);
    return el;
  }

  /** Muestra u oculta la brújula. Solo toca el DOM si cambia. */
  setVisible(on: boolean): void {
    if (on === this.visible) return;
    this.visible = on;
    this.root.style.display = on ? 'block' : 'none';
  }

  /** Pinta el estado. Los atributos data-* dan los valores exactos (los leen las pruebas e2e). */
  update(s: CompassState): void {
    this.root.dataset.headingDeg = s.headingDeg.toFixed(2);
    const windText = `viento desde ${Math.round(s.wind.fromDeg) % 360}° ${s.wind.speedMs.toFixed(1).replace('.', ',')} m/s`;
    this.heading.textContent = `Rumbo ${Math.round(s.headingDeg) % 360}° · ${windText}`;

    s.cardinals.forEach((c, i) => {
      const el = this.cardinalEls[i]!;
      el.textContent = c.label;
      el.style.display = c.onScreen ? 'block' : 'none';
      el.style.left = `${(c.x * 100).toFixed(2)}%`;
    });

    const p = s.port;
    this.portEl.dataset.relDeg = p.relDeg.toFixed(3);
    this.portEl.dataset.bearingDeg = p.bearingDeg.toFixed(3);
    this.portEl.dataset.onScreen = String(p.onScreen);
    this.portEl.dataset.distM = p.distM.toFixed(1);
    const dist = formatDistance(p.distM);
    // Fuera de la cinta el puerto se pega al borde con una flecha hacia donde está.
    this.portEl.textContent = p.onScreen ? `Puerto ${dist}` : p.relDeg < 0 ? `◀ Puerto ${dist}` : `Puerto ${dist} ▶`;
    this.portEl.style.left = `${(p.x * 100).toFixed(2)}%`;

    this.windEl.dataset.fromDeg = s.wind.fromDeg.toFixed(2);
    this.windEl.dataset.relDeg = s.wind.relDeg.toFixed(3);
    this.windEl.dataset.onScreen = String(s.wind.onScreen);
    this.windEl.title = `Viento ${windText}`;
    this.windEl.style.left = `${(s.wind.x * 100).toFixed(2)}%`;

    // Islas: se reutilizan elementos; sobran los que no hacen falta.
    while (this.islandEls.length < s.islands.length) {
      this.islandEls.push(this.label('compass-island', 'color:#c8e6b0;white-space:nowrap;', 48));
    }
    s.islands.forEach((m, i) => {
      const el = this.islandEls[i]!;
      el.dataset.relDeg = m.relDeg.toFixed(3);
      el.dataset.bearingDeg = m.bearingDeg.toFixed(3);
      el.dataset.distM = m.distM.toFixed(1);
      el.dataset.onScreen = String(m.onScreen);
      el.textContent = `isla ${formatDistance(m.distM)}`;
      el.style.left = `${(m.x * 100).toFixed(2)}%`;
      el.style.display = 'block';
    });
    for (let i = s.islands.length; i < this.islandEls.length; i++) this.islandEls[i]!.style.display = 'none';
  }
}
