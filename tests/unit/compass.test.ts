import { describe, expect, it } from 'vitest';
import {
  bearingDeg,
  COMPASS_VIEW,
  computeCompass,
  formatDistance,
  relativeDeg,
  tapeX,
  windFromDeg,
  type CompassInput,
} from '../../src/client/ui/compass';

// Brújula (PLAN.md M5.5): lógica pura. Convención de DebugHud: 0° = +Z (norte), 90° = +X (este).

const base: CompassInput = {
  headingRad: 0,
  viewer: { x: 0, z: 0 },
  port: { x: 0, z: 1000 },
  islands: [],
  windDirRad: 0,
  windSpeedMs: 8,
};

describe('brújula: rumbos y viento (M5.5)', () => {
  it('rumbos cardinales: +Z = 0°, +X = 90°, −Z = 180°, −X = 270°', () => {
    expect(bearingDeg(0, 1)).toBeCloseTo(0, 9);
    expect(bearingDeg(1, 0)).toBeCloseTo(90, 9);
    expect(bearingDeg(0, -1)).toBeCloseTo(180, 9);
    expect(bearingDeg(-1, 0)).toBeCloseTo(270, 9);
  });

  it('el viento se muestra por DONDE VIENE (igual que DebugHud): sopla hacia +X → viene del oeste (270°)', () => {
    expect(windFromDeg(0)).toBeCloseTo(270, 9);
    // Sopla hacia +Z (norte) → viene del sur (180°).
    expect(windFromDeg(Math.PI / 2)).toBeCloseTo(180, 9);
    // Sopla hacia −Z (sur) → viene del norte (0°).
    expect(windFromDeg(-Math.PI / 2)).toBeCloseTo(0, 9);
  });

  it('diferencia firmada a rumbo en (−180, 180]', () => {
    expect(relativeDeg(10, 350)).toBeCloseTo(20, 9);
    expect(relativeDeg(350, 10)).toBeCloseTo(-20, 9);
    expect(relativeDeg(0, 180)).toBeCloseTo(180, 9);
    expect(relativeDeg(90, 0)).toBeCloseTo(90, 9);
  });

  it('cinta: centro en 0,5; borde en ±semiancho; fuera de él se recorta y onScreen = false', () => {
    const h = COMPASS_VIEW.halfSpanDeg;
    expect(tapeX(0)).toEqual({ x: 0.5, onScreen: true });
    expect(tapeX(h).x).toBeCloseTo(1, 12);
    expect(tapeX(-h).x).toBeCloseTo(0, 12);
    expect(tapeX(h + 30)).toEqual({ x: 1, onScreen: false });
    expect(tapeX(-h - 30)).toEqual({ x: 0, onScreen: false });
  });
});

describe('brújula: marcadores (M5.5)', () => {
  it('puerto de frente: rumbo 0, relativo 0, centro de la cinta', () => {
    const s = computeCompass(base);
    expect(s.headingDeg).toBeCloseTo(0, 9);
    expect(s.port.bearingDeg).toBeCloseTo(0, 9);
    expect(s.port.relDeg).toBeCloseTo(0, 9);
    expect(s.port.x).toBeCloseTo(0.5, 9);
    expect(s.port.onScreen).toBe(true);
    expect(s.port.distM).toBeCloseTo(1000, 9);
  });

  it('el rumbo sale de la dirección de la vista (sin, cos): mirando a +X el puerto de +Z queda a la derecha', () => {
    // Vista hacia +X (este): heading 90°. El puerto está al norte, es decir a la izquierda.
    const s = computeCompass({ ...base, headingRad: Math.PI / 2 });
    expect(s.headingDeg).toBeCloseTo(90, 9);
    expect(s.port.relDeg).toBeCloseTo(-90, 9);
    expect(s.port.x).toBeCloseTo(0, 9);
    expect(s.port.onScreen).toBe(true);
  });

  it('el puerto siempre aparece, aunque esté muy lejos y fuera de la cinta (se pega al borde, sin recortar relDeg)', () => {
    const s = computeCompass({ ...base, headingRad: Math.PI, port: { x: 0, z: 4200 } });
    expect(s.port.distM).toBeCloseTo(4200, 9);
    expect(s.port.onScreen).toBe(false);
    expect(s.port.x).toBeGreaterThanOrEqual(0);
    expect(s.port.x).toBeLessThanOrEqual(1);
    expect(Math.abs(s.port.relDeg)).toBeCloseTo(180, 9);
  });

  it('el ángulo del marcador coincide con el rumbo real al puerto (propiedad, ±1e-9°)', () => {
    let seed = 7;
    const rnd = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 200; i++) {
      const viewer = { x: rnd() * 4000 - 2000, z: rnd() * 4000 - 2000 };
      const port = { x: rnd() * 4000 - 2000, z: rnd() * 4000 - 2000 };
      const headingRad = rnd() * 2 * Math.PI;
      const s = computeCompass({ ...base, headingRad, viewer, port });
      const trueBearing = bearingDeg(port.x - viewer.x, port.z - viewer.z);
      // Rumbo absoluto del marcador = rumbo de la vista + relativo.
      const markerBearing = ((s.headingDeg + s.port.relDeg) % 360 + 360) % 360;
      const diff = Math.abs(((markerBearing - trueBearing + 540) % 360) - 180);
      expect(diff).toBeLessThan(1e-9);
    }
  });

  it('islas: solo a ≤ islandRangeM de la orilla (no del centro), ordenadas de cerca a lejos', () => {
    const R = COMPASS_VIEW.islandRangeM;
    // Distancia a la orilla = centro − radio. Isla de radio 40 con centro en z = R + 39 → orilla a R − 1 (entra).
    const islands = [
      { x: 0, z: R + 39, r: 40 },
      { x: 0, z: R + 41, r: 40 }, // orilla a R + 1 → fuera
      { x: 0, z: 50, r: 90 }, // el viewer (origen) está dentro del radio → orilla a 0 m (entra)
    ];
    const s = computeCompass({ ...base, islands });
    expect(s.islands.length).toBe(2);
    expect(s.islands[0]!.distM).toBe(0);
    expect(s.islands[1]!.distM).toBeCloseTo(R - 1, 9);
  });

  it('la isla a 150 m de la orilla aparece con esa distancia', () => {
    const s = computeCompass({ ...base, islands: [{ x: 300, z: 0, r: 50 }] });
    expect(s.islands.length).toBe(1);
    expect(s.islands[0]!.distM).toBeCloseTo(300 - 50, 9);
  });

  it('viento: marcador y velocidad; su posición sigue la misma cinta que el puerto', () => {
    const s = computeCompass({ ...base, windDirRad: 0, windSpeedMs: 8.2 });
    expect(s.wind.fromDeg).toBeCloseTo(270, 9);
    expect(s.wind.speedMs).toBe(8.2);
    expect(s.wind.relDeg).toBeCloseTo(-90, 9);
    expect(s.wind.onScreen).toBe(true);
  });

  it('cardinales: N aparece al frente cuando se mira al norte', () => {
    const s = computeCompass(base);
    const n = s.cardinals.find((c) => c.label === 'N')!;
    expect(n.onScreen).toBe(true);
    expect(n.x).toBeCloseTo(0.5, 9);
    // Al frente (rumbo 0) el sur queda a 180°: fuera de la cinta.
    const south = s.cardinals.find((c) => c.label === 'S')!;
    expect(south.onScreen).toBe(false);
  });

  it('formato de distancia en español', () => {
    expect(formatDistance(320.4)).toBe('320 m');
    expect(formatDistance(4226)).toBe('4,2 km');
  });
});
