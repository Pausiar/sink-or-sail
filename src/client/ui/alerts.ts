// Avisos de tormenta y de kraken (PLAN.md M13.2): texto y un icono, nunca solo color.
// El mapeo estado -> avisos es puro (unitario); la presentación es DOM.

export interface AlertInput {
  readonly storm: boolean;
  /** Aviso del kraken (krakenArriveS activo): todavía no está en el agua. */
  readonly krakenWarn: boolean;
  /** El kraken está en el agua. */
  readonly krakenOn: boolean;
}

export interface AlertItem {
  readonly id: 'storm' | 'kraken';
  readonly text: string;
}

/** Avisos activos, en orden de prioridad. Kraken en el agua sustituye al aviso previo. */
export function alertsOf(input: AlertInput): AlertItem[] {
  const out: AlertItem[] = [];
  if (input.storm) out.push({ id: 'storm', text: 'TORMENTA' });
  if (input.krakenOn) out.push({ id: 'kraken', text: 'KRAKEN EN EL AGUA' });
  else if (input.krakenWarn) out.push({ id: 'kraken', text: 'AVISO: KRAKEN' });
  return out;
}

/** Icono de aviso: triángulo con exclamación (SVG en línea, sin imagen externa). */
export function warnIcon(size: number): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'flex:none;';
  const tri = document.createElementNS(ns, 'path');
  tri.setAttribute('d', 'M12 2 L23 21 L1 21 Z');
  tri.setAttribute('fill', '#ffd23f');
  tri.setAttribute('stroke', '#000');
  tri.setAttribute('stroke-width', '1');
  const bar = document.createElementNS(ns, 'path');
  bar.setAttribute('d', 'M12 9 L12 15 M12 17.5 L12 18.5');
  bar.setAttribute('stroke', '#000');
  bar.setAttribute('stroke-width', '2.2');
  bar.setAttribute('stroke-linecap', 'round');
  svg.append(tri, bar);
  return svg;
}

/** Fila de avisos centrada bajo la brújula. Solo toca el DOM si cambian los avisos. */
export class AlertsHud {
  private readonly root: HTMLDivElement;
  private shownKey = '';

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.dataset.testid = 'hud-alerts';
    this.root.style.cssText =
      'position:fixed;left:50%;top:150px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;' +
      'gap:6px;pointer-events:none;user-select:none;';
    parent.appendChild(this.root);
  }

  set(items: readonly AlertItem[]): void {
    const key = items.map((i) => i.id).join(',');
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.root.replaceChildren();
    for (const item of items) {
      const row = document.createElement('div');
      row.dataset.alert = item.id;
      row.style.cssText =
        'display:flex;align-items:center;gap:8px;padding:6px 14px;font:bold 20px system-ui,sans-serif;color:#fff;' +
        'background:rgba(20,24,34,0.85);border:2px solid #ffd23f;border-radius:4px;white-space:nowrap;';
      const text = document.createElement('span');
      text.textContent = item.text;
      row.append(warnIcon(22), text);
      this.root.appendChild(row);
    }
  }
}
