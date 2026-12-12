// Ajustes del cliente desde UN esquema (PLAN.md M13.3). El esquema da rangos, valores por defecto y etiquetas;
// de él salen el saneado al leer, la persistencia en localStorage y el panel de pantalla. Solo ajustes, no partidas.
import { TUNING } from '../../shared/tuning';

export const SETTINGS_KEY = 'sink-or-sail.settings';
/** Versión del esquema persistido: si cambia, los ajustes guardados se descartan (valores por defecto). */
export const SETTINGS_VERSION = 1;

export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  sensitivity: number;
  invertY: boolean;
  fovDeg: number;
  rollPct: number;
  shakePct: number;
  volMusicPct: number;
  volSfxPct: number;
  volAmbiencePct: number;
  volUiPct: number;
  quality: Quality;
}

type RangeKey = Exclude<keyof Settings, 'invertY' | 'quality'>;

export type SettingDef =
  | { key: RangeKey; kind: 'range'; label: string; min: number; max: number; step: number; def: number }
  | { key: 'invertY'; kind: 'bool'; label: string; def: boolean }
  | { key: 'quality'; kind: 'choice'; label: string; options: readonly { value: Quality; label: string }[]; def: Quality };

const { ui, camera } = TUNING;
const PCT = { min: ui.pctMin, max: ui.pctMax, step: 5 };

/** Esquema único: orden = orden del panel. */
export const SETTINGS_SCHEMA: readonly SettingDef[] = [
  { key: 'sensitivity', kind: 'range', label: 'Sensibilidad del ratón', min: ui.sensitivityMin, max: ui.sensitivityMax, step: 0.0001, def: camera.mouseLookSensitivity },
  { key: 'invertY', kind: 'bool', label: 'Invertir el eje Y', def: false },
  { key: 'fovDeg', kind: 'range', label: 'Campo de visión (°)', min: ui.fovMinDeg, max: ui.fovMaxDeg, step: 1, def: camera.fovDeg },
  { key: 'rollPct', kind: 'range', label: 'Balanceo de la cámara (%)', ...PCT, def: camera.rollFactor * 100 },
  { key: 'shakePct', kind: 'range', label: 'Sacudida de la cámara (%)', ...PCT, def: 100 },
  { key: 'volMusicPct', kind: 'range', label: 'Volumen de la música (%)', ...PCT, def: 100 },
  { key: 'volSfxPct', kind: 'range', label: 'Volumen de efectos (%)', ...PCT, def: 100 },
  { key: 'volAmbiencePct', kind: 'range', label: 'Volumen del ambiente (%)', ...PCT, def: 100 },
  { key: 'volUiPct', kind: 'range', label: 'Volumen de la interfaz (%)', ...PCT, def: 100 },
  {
    key: 'quality',
    kind: 'choice',
    label: 'Calidad gráfica',
    options: [
      { value: 'low', label: 'Baja' },
      { value: 'medium', label: 'Media' },
      { value: 'high', label: 'Alta' },
    ],
    def: 'high',
  },
];

export function defaultSettings(): Settings {
  const out: Record<string, number | boolean | string> = {};
  for (const d of SETTINGS_SCHEMA) out[d.key] = d.def;
  return out as unknown as Settings;
}

/** Valor numérico saneado: finito y dentro del rango; si no, el valor por defecto. */
function sanitizeRange(v: unknown, d: Extract<SettingDef, { kind: 'range' }>): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return d.def;
  return Math.min(d.max, Math.max(d.min, v));
}

/** Convierte cualquier entrada (p. ej. JSON corrupto) en unos ajustes válidos. Nunca lanza. */
export function sanitizeSettings(raw: unknown): Settings {
  const src = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const out: Record<string, number | boolean | string> = {};
  for (const d of SETTINGS_SCHEMA) {
    const v = src[d.key];
    if (d.kind === 'range') out[d.key] = sanitizeRange(v, d);
    else if (d.kind === 'bool') out[d.key] = typeof v === 'boolean' ? v : d.def;
    else out[d.key] = d.options.some((o) => o.value === v) ? (v as Quality) : d.def;
  }
  return out as unknown as Settings;
}

/** Lee los ajustes guardados. Sin almacenamiento, JSON roto o de otra versión: valores por defecto. */
export function loadSettings(storage: Pick<Storage, 'getItem'> | null): Settings {
  if (!storage) return defaultSettings();
  try {
    const text = storage.getItem(SETTINGS_KEY);
    if (text === null) return defaultSettings();
    const parsed = JSON.parse(text) as { v?: unknown; values?: unknown } | null;
    if (!parsed || parsed.v !== SETTINGS_VERSION) return defaultSettings();
    return sanitizeSettings(parsed.values);
  } catch {
    return defaultSettings();
  }
}

/** Guarda los ajustes. Si el almacenamiento falla (cuota, modo privado), los ajustes siguen vigentes en memoria. */
export function saveSettings(storage: Pick<Storage, 'setItem'> | null, s: Settings): void {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify({ v: SETTINGS_VERSION, values: s }));
  } catch {
    // Sin persistencia: se mantiene el valor en memoria.
  }
}

/** Calidad -> pixel ratio y tamaño del mapa de sombras. Alta cap = min(dpr, tope). */
export function qualityPlan(q: Quality, devicePixelRatio: number): { pixelRatio: number; shadowMapPx: number } {
  const pr =
    q === 'low' ? ui.qualityPixelRatio.low : q === 'medium' ? 1 : Math.min(devicePixelRatio, ui.qualityPixelRatio.highCap);
  return { pixelRatio: pr, shadowMapPx: ui.qualityShadowMapPx[q] };
}

/** Fracción del balanceo de cámara (0 a 1) a partir del porcentaje. */
export function rollFactorOf(s: Settings): number {
  return s.rollPct / 100;
}

/** Panel de ajustes en DOM, generado desde SETTINGS_SCHEMA. Cada cambio se aplica al instante y se guarda. */
export class SettingsPanel {
  readonly el: HTMLDivElement;
  private current: Settings;
  private readonly inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
  private readonly outputs = new Map<string, HTMLSpanElement>();

  constructor(
    parent: HTMLElement,
    initial: Settings,
    private readonly storage: Pick<Storage, 'setItem'> | null,
    private readonly onChange: (s: Settings) => void,
    private readonly onClose: () => void,
  ) {
    this.current = initial;
    this.el = document.createElement('div');
    this.el.className = 'sos-panel sos-ui';
    this.el.dataset.testid = 'settings-panel';
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Ajustes');
    const title = document.createElement('h2');
    title.textContent = 'Ajustes';
    this.el.appendChild(title);
    const form = document.createElement('div');
    form.className = 'sos-form';
    for (const d of SETTINGS_SCHEMA) form.appendChild(this.row(d));
    this.el.appendChild(form);
    const actions = document.createElement('div');
    actions.className = 'sos-actions';
    actions.appendChild(this.button('Restablecer', () => this.set(defaultSettings())));
    actions.appendChild(this.button('Volver', () => this.onClose()));
    this.el.appendChild(actions);
    this.el.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onClose();
      }
    });
    parent.appendChild(this.el);
    this.sync();
  }

  get settings(): Settings {
    return this.current;
  }

  open(): void {
    this.el.hidden = false;
    this.sync();
    (this.el.querySelector('input, select, button') as HTMLElement | null)?.focus();
  }

  close(): void {
    this.el.hidden = true;
  }

  /** Fija valores (saneados) desde código; aplica, guarda y refresca el panel. */
  set(next: Settings): void {
    this.current = sanitizeSettings(next);
    saveSettings(this.storage, this.current);
    this.sync();
    this.onChange(this.current);
  }

  private row(d: SettingDef): HTMLElement {
    const label = document.createElement('label');
    label.className = 'sos-row';
    const text = document.createElement('span');
    text.textContent = d.label;
    label.appendChild(text);
    if (d.kind === 'range') {
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(d.min);
      input.max = String(d.max);
      input.step = String(d.step);
      input.addEventListener('input', () => this.patch(d.key, Number(input.value)));
      const out = document.createElement('span');
      out.className = 'sos-value';
      this.inputs.set(d.key, input);
      this.outputs.set(d.key, out);
      label.append(input, out);
    } else if (d.kind === 'bool') {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.addEventListener('change', () => this.patch(d.key, input.checked));
      this.inputs.set(d.key, input);
      label.appendChild(input);
    } else {
      const select = document.createElement('select');
      for (const o of d.options) {
        const opt = document.createElement('option');
        opt.value = o.value;
        opt.textContent = o.label;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => this.patch(d.key, select.value as Quality));
      this.inputs.set(d.key, select);
      label.appendChild(select);
    }
    return label;
  }

  private patch(key: keyof Settings, value: number | boolean | string): void {
    this.set({ ...this.current, [key]: value } as Settings);
  }

  private sync(): void {
    for (const d of SETTINGS_SCHEMA) {
      const input = this.inputs.get(d.key);
      if (!input) continue;
      const v = this.current[d.key];
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = v as boolean;
      else input.value = String(v);
      const out = this.outputs.get(d.key);
      if (out) out.textContent = String(v);
    }
  }

  private button(text: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sos-button';
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }
}
