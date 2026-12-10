import { describe, expect, it } from 'vitest';
import { DT } from '../../src/sim/core/clock';
import { EventBus } from '../../src/sim/core/events';
import {
  anchorToggle,
  computeAnchorForce,
  createAnchorState,
  type AnchorDroppedEvent,
  type AnchorEvent,
  type AnchorState,
} from '../../src/sim/ship/anchor';
import { TUNING } from '../../src/shared/tuning';

/** Empuje de viento de 11 m/s con vela al 100 % (½·ρ·A·v²·Cdrive, Cdrive = 1, PLAN.md §2.3). */
const WIND_11_MS_FORCE_N = 0.5 * 1.225 * 42 * 11 * 11;
/** Arrastre del integrador de prueba: mismo modelo que buoyancy.ts (k_lin·v + k_quad·v|v|, eje longitudinal). */
const DRAG_LIN_NS_PER_M = TUNING.ship.dragLongNsPerM;
const DRAG_QUAD_NS2_PER_M2 = TUNING.ship.dragLongQuad;
const drag = (v: number): number => DRAG_LIN_NS_PER_M * v + DRAG_QUAD_NS2_PER_M2 * v * Math.abs(v);

interface Body {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/** Integrador 2D mínimo: masa 12 t, arrastre (lineal + cuadrático) y fuerza externa constante (viento). */
function step(body: Body, windX: number, anchorF: { x: number; z: number }): void {
  const m = TUNING.anchor.shipMassKg;
  const ax = (windX + anchorF.x - drag(body.vx)) / m;
  const az = (anchorF.z - drag(body.vz)) / m;
  body.vx += ax * DT;
  body.vz += az * DT;
  body.x += body.vx * DT;
  body.z += body.vz * DT;
}

/** Ejecuta el ancla y el barco un tick. Devuelve la fuerza aplicada. */
function tick(
  anchor: AnchorState,
  body: Body,
  windX: number,
  bus?: EventBus<AnchorEvent>,
): { x: number; z: number } {
  const f = computeAnchorForce(anchor, { x: body.x, z: body.z }, { x: body.vx, z: body.vz }, DT, bus);
  step(body, windX, f);
  return f;
}

function speed(body: Body): number {
  return Math.hypot(body.vx, body.vz);
}

describe('ancla: máquina de estados', () => {
  it('up → dropping → down → raising → up siguiendo los tiempos de §2.3', () => {
    const anchor = createAnchorState();
    const bus = new EventBus<AnchorEvent>();
    const body: Body = { x: 0, z: 0, vx: 0, vz: 0 };
    expect(anchor.phase).toBe('up');
    anchorToggle(anchor);
    expect(anchor.phase).toBe('dropping');
    const dropTicks = Math.round(TUNING.anchor.dropTimeS / DT);
    for (let i = 0; i < dropTicks - 1; i++) tick(anchor, body, 0, bus);
    expect(anchor.phase).toBe('dropping');
    tick(anchor, body, 0, bus);
    expect(anchor.phase).toBe('down');
    anchorToggle(anchor);
    expect(anchor.phase).toBe('raising');
    anchorToggle(anchor);
    expect(anchor.phase).toBe('raising');
    const raiseTicks = Math.round(TUNING.anchor.raiseTimeS / DT);
    for (let i = 0; i < raiseTicks; i++) tick(anchor, body, 0, bus);
    expect(anchor.phase).toBe('up');
  });

  it('emite AnchorDropped al tocar fondo con la posición del barco', () => {
    const anchor = createAnchorState();
    const bus = new EventBus<AnchorEvent>();
    const seen: AnchorDroppedEvent[] = [];
    bus.on('AnchorDropped', (e) => {
      if (e.type === 'AnchorDropped') seen.push(e);
    });
    const body: Body = { x: 3, z: -2, vx: 0, vz: 0 };
    anchorToggle(anchor);
    const dropTicks = Math.round(TUNING.anchor.dropTimeS / DT);
    for (let i = 0; i < dropTicks; i++) tick(anchor, body, 0, bus);
    bus.drain();
    expect(seen).toHaveLength(1);
    const [dropped] = seen;
    if (!dropped) return;
    expect(dropped.x).toBeCloseTo(3, 9);
    expect(dropped.z).toBeCloseTo(-2, 9);
    expect(anchor.pointX).toBeCloseTo(3, 9);
    expect(anchor.pointZ).toBeCloseTo(-2, 9);
  });

  it('subir antes de tocar fondo no ejerce fuerza', () => {
    const anchor = createAnchorState();
    const body: Body = { x: 0, z: 0, vx: 5, vz: 0 };
    anchorToggle(anchor);
    tick(anchor, body, 0);
    anchorToggle(anchor);
    for (let i = 0; i < 600; i++) {
      const f = tick(anchor, body, 0);
      expect(f.x).toBe(0);
      expect(f.z).toBe(0);
    }
    expect(anchor.phase).toBe('up');
  });
});

describe('ancla: física', () => {
  it('frena de 5 m/s a < 0,3 m/s en ≤ 3,0 s tras la caída', () => {
    const anchor = createAnchorState();
    const bus = new EventBus<AnchorEvent>();
    const body: Body = { x: 0, z: 0, vx: 5, vz: 0 };
    anchorToggle(anchor);
    while (anchor.phase !== 'down') tick(anchor, body, 0, bus);
    let t = 0;
    let fMax = 0;
    let aMax = 0;
    while (speed(body) >= 0.3 && t < 10) {
      const f = tick(anchor, body, 0, bus);
      fMax = Math.max(fMax, Math.hypot(f.x, f.z));
      aMax = Math.max(aMax, Math.hypot(f.x, f.z) / TUNING.anchor.shipMassKg);
      t += DT;
    }
    // Valores medidos en el test: se imprimen para la memoria de la tarea.
    console.info(
      `[anchor] frenado 5 m/s → <0,3 m/s: ${t.toFixed(2)} s; fuerza máx ${fMax.toFixed(0)} N; accel máx ${aMax.toFixed(2)} m/s²`,
    );
    expect(speed(body)).toBeLessThan(0.3);
    expect(t).toBeLessThanOrEqual(3.0);
  });

  it('con viento de 11 m/s y vela al 100 % el barco no se aleja más de 27 m del punto', () => {
    const anchor = createAnchorState();
    const bus = new EventBus<AnchorEvent>();
    const body: Body = { x: 0, z: 0, vx: 0, vz: 0 };
    anchorToggle(anchor);
    while (anchor.phase !== 'down') tick(anchor, body, WIND_11_MS_FORCE_N, bus);
    let maxDist = 0;
    const holdTicks = 60 * 120;
    for (let i = 0; i < holdTicks; i++) {
      tick(anchor, body, WIND_11_MS_FORCE_N, bus);
      const dist = Math.hypot(body.x - anchor.pointX, body.z - anchor.pointZ);
      maxDist = Math.max(maxDist, dist);
      expect(Number.isFinite(body.x) && Number.isFinite(body.z)).toBe(true);
    }
    console.info(`[anchor] distancia máxima con viento 11 m/s: ${maxDist.toFixed(2)} m`);
    expect(maxDist).toBeLessThanOrEqual(27);
  });

  it('al subir, la fuerza desaparece al llegar a up y el barco vuelve a navegar', () => {
    const anchor = createAnchorState();
    const body: Body = { x: 0, z: 0, vx: 0, vz: 0 };
    anchorToggle(anchor);
    while (anchor.phase !== 'down') tick(anchor, body, WIND_11_MS_FORCE_N);
    for (let i = 0; i < 60 * 30; i++) tick(anchor, body, WIND_11_MS_FORCE_N);
    anchorToggle(anchor);
    const raiseTicks = Math.round(TUNING.anchor.raiseTimeS / DT);
    for (let i = 0; i < raiseTicks; i++) tick(anchor, body, WIND_11_MS_FORCE_N);
    expect(anchor.phase).toBe('up');
    const before = body.x;
    for (let i = 0; i < 60 * 30; i++) {
      const f = tick(anchor, body, WIND_11_MS_FORCE_N);
      expect(f.x).toBe(0);
    }
    expect(body.x - before).toBeGreaterThan(10);
  });

  it('la fuerza del ancla está acotada y no produce NaN aunque el barco llegue muy rápido', () => {
    const anchor = createAnchorState();
    const bus = new EventBus<AnchorEvent>();
    const body: Body = { x: 0, z: 0, vx: 0, vz: 0 };
    anchorToggle(anchor);
    while (anchor.phase !== 'down') tick(anchor, body, 0, bus);
    body.x = TUNING.anchor.ropeLengthM + 500;
    body.vx = 200;
    const f = computeAnchorForce(anchor, { x: body.x, z: body.z }, { x: body.vx, z: body.vz }, DT, bus);
    expect(Math.hypot(f.x, f.z)).toBeLessThanOrEqual(TUNING.anchor.maxForceN + 1e-6);
    expect(Math.hypot(f.x, f.z)).toBeGreaterThan(0);
    expect(f.x).toBeLessThan(0);
    const jolts = bus.drain().filter((e) => e.type === 'ShipJolt');
    expect(jolts).toHaveLength(1);
  });
});
