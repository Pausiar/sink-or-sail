// Efectos de golpe del cliente (PLAN.md M8.4): animación del brazo con las fases de swingTiming, seguimiento del swing,
// texto cómico determinista y sacudida por trauma. Sin DOM: la capa de texto es un callback.
import { describe, expect, it } from 'vitest';
import { swingBlend } from '../../src/client/render/views/playerHandsView';
import { comicRoll, HitFx, SwingTracker } from '../../src/client/render/fx/hitFx';
import { TraumaShake } from '../../src/client/render/camera';
import { swingTiming } from '../../src/sim/combat/weapons';
import { TUNING } from '../../src/shared/tuning';
import * as THREE from 'three';

const oar = swingTiming(0.9);

describe('animación del golpe (M8.4)', () => {
  it('empieza en reposo, se arma en windup, da +1 en el último tick activo y vuelve a 0', () => {
    expect(swingBlend(oar, 0)).toBeCloseTo(0, 1);
    expect(swingBlend(oar, oar.windupTicks)).toBeCloseTo(-1, 6);
    expect(swingBlend(oar, oar.windupTicks + oar.activeTicks - 1)).toBeCloseTo(1, 6);
    expect(swingBlend(oar, oar.totalTicks)).toBe(0);
  });

  it('la fase activa es más rápida que la recuperación (mismo cambio de −1 a +1 en menos ticks)', () => {
    const mid = oar.windupTicks + Math.floor(oar.activeTicks / 2);
    const activeStep = swingBlend(oar, mid + 1) - swingBlend(oar, mid);
    const recoverStep = swingBlend(oar, oar.windupTicks + oar.activeTicks + 1) - swingBlend(oar, oar.windupTicks + oar.activeTicks);
    expect(Math.abs(activeStep)).toBeGreaterThan(Math.abs(recoverStep));
  });

  it('el windup es ease-in: avanza poco al principio', () => {
    const first = Math.abs(swingBlend(oar, 1) - swingBlend(oar, 0));
    const last = Math.abs(swingBlend(oar, oar.windupTicks) - swingBlend(oar, oar.windupTicks - 1));
    expect(last).toBeGreaterThan(first);
  });
});

describe('seguimiento del swing (M8.4)', () => {
  it('termina tras totalTicks y dice si hubo golpe', () => {
    const t = new SwingTracker();
    t.begin(oar);
    let r = null;
    for (let i = 0; i < oar.totalTicks; i++) {
      if (i === oar.windupTicks) t.markHit();
      r = t.advance();
      if (i < oar.totalTicks - 1) expect(r).toBeNull();
    }
    expect(r).toBe('hit');
    expect(t.view()).toBeNull();
  });

  it('un swing sin golpe termina en miss', () => {
    const t = new SwingTracker();
    t.begin(oar);
    let r = null;
    for (let i = 0; i < oar.totalTicks; i++) r = t.advance();
    expect(r).toBe('miss');
  });
});

describe('texto cómico (M8.4)', () => {
  it('es determinista y sale en cerca del 20 % de los golpes', () => {
    const N = 5000;
    let hits = 0;
    for (let s = 0; s < N; s++) {
      expect(comicRoll(s)).toBe(comicRoll(s));
      if (comicRoll(s) < TUNING.combat.comicChance) hits += 1;
    }
    expect(hits / N).toBeGreaterThan(0.17);
    expect(hits / N).toBeLessThan(0.23);
  });
});

describe('efectos de golpe (M8.4)', () => {
  it('un golpe suma trauma, pausa la pose y dispara el texto con el seq', () => {
    const shake = new TraumaShake();
    const texts: string[] = [];
    const fx = new HitFx(shake, { showText: (x) => texts.push(x) });
    const ctx = { tick: 7, swingK: 4, frame: 'deck' as const, toWorld: (p: { x: number; y: number; z: number }) => new THREE.Vector3(p.x, p.y, p.z) };
    // Busca un seq que dé texto cómico para comprobarlo.
    let seq = 0;
    while (comicRoll(seq) >= TUNING.combat.comicChance) seq += 1;
    fx.onStep([{ type: 'MeleeHit', seq, point: { x: 0, y: 0, z: 2 } }], ctx);
    expect(fx.hits).toBe(1);
    expect(shake.level).toBeCloseTo(TUNING.combat.traumaPerHit);
    expect(fx.displayK(9)).toBe(4);
    expect(texts).toEqual(['¡CLONK!']);
    expect(fx.log[0]).toEqual({ kind: 'hit', tick: 7, seq, comic: true });
    // Tras la pausa visual la pose vuelve a seguir al swing.
    fx.update(TUNING.combat.hitstopS + 0.001, 0);
    expect(fx.displayK(9)).toBe(9);
  });

  it('el trauma decae a 1,5/s y no baja de 0', () => {
    const shake = new TraumaShake();
    shake.add(0.25);
    shake.update(0.1);
    expect(shake.level).toBeCloseTo(0.25 - 0.15);
    shake.update(10);
    expect(shake.level).toBe(0);
  });

  it('un fallo inclina la cámara hasta 4° y luego vuelve', () => {
    const fx = new HitFx(new TraumaShake());
    fx.onMiss(3);
    const maxRoll = Math.max(...Array.from({ length: 30 }, () => fx.update(0.01, 0).roll));
    expect(maxRoll).toBeGreaterThan(0.9 * (4 * Math.PI) / 180);
    expect(maxRoll).toBeLessThanOrEqual((4 * Math.PI) / 180 + 1e-9);
    for (let i = 0; i < 100; i++) fx.update(0.01, 0);
    expect(fx.update(0.01, 0).roll).toBe(0);
    expect(fx.misses).toBe(1);
  });
});
