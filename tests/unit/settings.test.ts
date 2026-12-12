import { describe, expect, it } from 'vitest';
import { TUNING } from '../../src/shared/tuning';
import {
  SETTINGS_KEY,
  SETTINGS_SCHEMA,
  SETTINGS_VERSION,
  defaultSettings,
  loadSettings,
  qualityPlan,
  rollFactorOf,
  sanitizeSettings,
  saveSettings,
} from '../../src/client/ui/settings';

/** Almacenamiento en memoria con la misma forma que Storage (lo que usan load/save). */
function memoryStorage(initial: Record<string, string> = {}): Storage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: () => null,
    get length() {
      return data.size;
    },
  } as unknown as Storage & { data: Map<string, string> };
}

describe('esquema de ajustes', () => {
  it('los valores por defecto de los ajustes existentes no cambian', () => {
    const d = defaultSettings();
    expect(d.sensitivity).toBe(0.0022);
    expect(d.fovDeg).toBe(75);
    expect(rollFactorOf(d)).toBe(TUNING.camera.rollFactor);
    expect(d.shakePct).toBe(100);
    expect(d.invertY).toBe(false);
  });

  it('cada rango contiene su valor por defecto y tiene claves únicas', () => {
    const keys = SETTINGS_SCHEMA.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const d of SETTINGS_SCHEMA) {
      if (d.kind !== 'range') continue;
      expect(d.def).toBeGreaterThanOrEqual(d.min);
      expect(d.def).toBeLessThanOrEqual(d.max);
      expect(d.step).toBeGreaterThan(0);
    }
  });
});

describe('saneado', () => {
  it('recorta valores fuera de rango y descarta tipos incorrectos', () => {
    const s = sanitizeSettings({ sensitivity: 1, fovDeg: 200, rollPct: -5, shakePct: 'mucho', invertY: 'si', quality: 'ultra' });
    expect(s.sensitivity).toBe(TUNING.ui.sensitivityMax);
    expect(s.fovDeg).toBe(TUNING.ui.fovMaxDeg);
    expect(s.rollPct).toBe(TUNING.ui.pctMin);
    expect(s.shakePct).toBe(100);
    expect(s.invertY).toBe(false);
    expect(s.quality).toBe('high');
  });

  it('NaN y entradas no objeto vuelven a los valores por defecto', () => {
    expect(sanitizeSettings({ fovDeg: Number.NaN }).fovDeg).toBe(75);
    expect(sanitizeSettings(null)).toEqual(defaultSettings());
    expect(sanitizeSettings('texto')).toEqual(defaultSettings());
  });

  it('las claves desconocidas no pasan al resultado', () => {
    const s = sanitizeSettings({ fovDeg: 80, extra: 1 }) as unknown as Record<string, unknown>;
    expect(s.extra).toBeUndefined();
    expect(Object.keys(s).sort()).toEqual(SETTINGS_SCHEMA.map((d) => d.key).sort());
  });
});

describe('persistencia', () => {
  it('sin almacenamiento o con JSON roto devuelve los valores por defecto', () => {
    expect(loadSettings(null)).toEqual(defaultSettings());
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: '{no es json' }))).toEqual(defaultSettings());
  });

  it('una versión distinta del esquema descarta lo guardado', () => {
    const old = JSON.stringify({ v: SETTINGS_VERSION + 1, values: { fovDeg: 90 } });
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: old })).fovDeg).toBe(75);
  });

  it('ida y vuelta: lo guardado se lee saneado', () => {
    const st = memoryStorage();
    saveSettings(st, { ...defaultSettings(), fovDeg: 90, invertY: true, quality: 'low' });
    const back = loadSettings(st);
    expect(back.fovDeg).toBe(90);
    expect(back.invertY).toBe(true);
    expect(back.quality).toBe('low');
  });

  it('un almacenamiento que lanza no rompe el juego', () => {
    const broken = {
      getItem: () => {
        throw new Error('denegado');
      },
      setItem: () => {
        throw new Error('cuota');
      },
    };
    expect(loadSettings(broken as unknown as Storage)).toEqual(defaultSettings());
    expect(() => saveSettings(broken as unknown as Storage, defaultSettings())).not.toThrow();
  });
});

describe('calidad', () => {
  it('pixel ratio y sombras por nivel; Alta limita el dpr', () => {
    expect(qualityPlan('low', 2)).toEqual({ pixelRatio: 0.75, shadowMapPx: 1024 });
    expect(qualityPlan('medium', 2)).toEqual({ pixelRatio: 1, shadowMapPx: 2048 });
    expect(qualityPlan('high', 2).pixelRatio).toBe(1.5);
    expect(qualityPlan('high', 1).pixelRatio).toBe(1);
  });
});
