// Daño, empuje, aturdimiento y desgaste de las armas (PLAN.md §2.7, M8.2), más restos y saco (M8.3).
import { describe, expect, it } from 'vitest';
import { applyDamage, registerWeaponHit, type Damageable } from '../../src/sim/combat/damage';
import { weaponStats } from '../../src/sim/combat/weapons';
import { spawnDebris, stepDebris } from '../../src/sim/combat/debris';
import { createDummy, kickDummy, stepDummy } from '../../src/sim/items/dummy';
import { RngStreams, type Rng } from '../../src/sim/core/rng';
import type { DebrisState, ItemInstance } from '../../src/sim/core/state';
import { DT } from '../../src/sim/core/clock';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';

const C = TUNING.combat;
const DIR = { x: 1, z: 0 };

/** Stream 'combat' de una semilla, como el de la sim. */
const combatRng = (seed = 1): Rng => new RngStreams(seed).stream('combat');

/** Objetivo de prueba con vida finita. */
function target(health: number, stunnable = false): Damageable {
  return { health, stunnable };
}

/** Un contador de llamadas a `next` para comprobar que no se usa aleatoriedad. */
function countingRng(): { rng: Rng; calls: () => number } {
  const base = combatRng(9);
  let n = 0;
  const rng = { ...base, next: () => { n += 1; return base.next(); } } as unknown as Rng;
  return { rng, calls: () => n };
}

describe('daño y empuje (M8.2)', () => {
  it('resta el daño del arma a la vida y el objetivo sin vida muere una vez', () => {
    const t = target(20);
    const r = applyDamage(t, weaponStats('oar'), DIR, combatRng());
    expect(r.damage).toBe(14);
    expect(t.health).toBe(6);
    expect(r.dead).toBe(false);
    const r2 = applyDamage(t, weaponStats('oar'), DIR, combatRng());
    expect(r2.dead).toBe(true);
    expect(t.health).toBe(0);
    const r3 = applyDamage(t, weaponStats('oar'), DIR, combatRng());
    expect(r3.dead).toBe(false);
    expect(r3.damage).toBe(0);
  });

  it('la vida infinita del saco no se agota y el daño sale como el del arma', () => {
    const d = createDummy(1);
    const r = applyDamage(d, weaponStats('guitar'), DIR, combatRng());
    expect(r.damage).toBe(weaponStats('guitar').damage);
    expect(d.health).toBe(Infinity);
    expect(r.dead).toBe(false);
  });

  it('el empuje es la dirección del golpe por pushMs', () => {
    const w = weaponStats('guitar');
    const r = applyDamage(target(50), w, { x: 0, z: -1 }, combatRng());
    expect(r.impulse.x).toBeCloseTo(0);
    expect(r.impulse.z).toBeCloseTo(-w.pushMs);
  });

  it('un objetivo no aturdible no consume aleatoriedad', () => {
    const { rng, calls } = countingRng();
    applyDamage(target(50, false), weaponStats('pan'), DIR, rng);
    expect(calls()).toBe(0);
    // Control: el mismo contador sí cuenta cuando el objetivo es aturdible.
    applyDamage(target(50, true), weaponStats('pan'), DIR, rng);
    expect(calls()).toBeGreaterThan(0);
  });
});

describe('aturdimiento (M8.2)', () => {
  it('la sartén aturde con su probabilidad, con el stream combat (frecuencia ~0.4 en 2000 golpes)', () => {
    const rng = combatRng(42);
    const pan = weaponStats('pan');
    let stuns = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) {
      if (applyDamage(target(1e9, true), pan, DIR, rng).stunned) stuns += 1;
    }
    expect(stuns / N).toBeGreaterThan(pan.stunChance - 0.05);
    expect(stuns / N).toBeLessThan(pan.stunChance + 0.05);
  });

  it('el mismo stream y la misma secuencia dan el mismo resultado', () => {
    const run = (): boolean[] => {
      const rng = combatRng(7);
      return Array.from({ length: 50 }, () => applyDamage(target(1e9, true), weaponStats('pan'), DIR, rng).stunned);
    };
    expect(run()).toEqual(run());
  });

  it('un objetivo muerto no se aturde', () => {
    const r = applyDamage(target(3, true), weaponStats('pan'), DIR, combatRng(1));
    expect(r.dead).toBe(true);
    expect(r.stunned).toBe(false);
  });
});

describe('desgaste de la guitarra (M8.2)', () => {
  const guitar = weaponStats('guitar');
  const guitarItem: ItemInstance = { defId: 'guitar', liters: 0 };

  it('la guitarra se rompe al sexto golpe y queda el mástil', () => {
    let item = guitarItem;
    for (let i = 1; i <= 5; i++) {
      const w = registerWeaponHit(item, guitar);
      expect(w.broke).toBe(false);
      expect(w.item.defId).toBe('guitar');
      item = w.item;
    }
    const last = registerWeaponHit(item, guitar);
    expect(last.broke).toBe(true);
    expect(last.item.defId).toBe('guitarNeck');
  });

  it('el remo no se rompe nunca', () => {
    const oar = weaponStats('oar');
    let item: ItemInstance = { defId: 'oar', liters: 0 };
    for (let i = 0; i < 50; i++) {
      const w = registerWeaponHit(item, oar);
      expect(w.broke).toBe(false);
      item = w.item;
    }
    expect(item.defId).toBe('oar');
    expect(item.hits).toBe(50);
  });
});

describe('restos de los golpes (M8.3)', () => {
  it('100 golpes no dejan nunca más de 40 restos, y lo alcanzan', () => {
    const rng = combatRng(5);
    const list: DebrisState[] = [];
    let nextId = 1;
    const origin = { x: 0, y: SHIP_SHAPE.deckY + 1, z: 0 };
    for (let i = 0; i < 100; i++) {
      spawnDebris(list, rng, origin, 'deck', () => nextId++);
      expect(list.length).toBeLessThanOrEqual(C.debrisMax);
    }
    expect(list.length).toBe(C.debrisMax);
  });

  it('los restos más viejos salen primero del pool', () => {
    const rng = combatRng(5);
    const list: DebrisState[] = [];
    let nextId = 1;
    for (let i = 0; i < 60; i++) spawnDebris(list, rng, { x: 0, y: 0, z: 0 }, 'deck', () => nextId++);
    expect(list.some((d) => d.id === 1)).toBe(false);
    expect(list[list.length - 1]!.id).toBe(nextId - 1);
  });

  it('cada golpe suelta entre debrisPerHit.min y max restos', () => {
    const rng = combatRng(3);
    for (let i = 0; i < 30; i++) {
      const list: DebrisState[] = [];
      let nextId = 1;
      spawnDebris(list, rng, { x: 0, y: 0, z: 0 }, 'deck', () => nextId++);
      expect(list.length).toBeGreaterThanOrEqual(C.debrisPerHit.min);
      expect(list.length).toBeLessThanOrEqual(C.debrisPerHit.max);
    }
  });

  it('un resto expira a debrisLifeS y se queda quieto en el suelo', () => {
    const rng = combatRng(3);
    const list: DebrisState[] = [];
    let nextId = 1;
    spawnDebris(list, rng, { x: 0, y: SHIP_SHAPE.deckY + 0.5, z: 0 }, 'deck', () => nextId++);
    const floor = (): number => SHIP_SHAPE.deckY;
    const steps = Math.round(C.debrisLifeS / DT);
    for (let i = 0; i < steps / 2; i++) stepDebris(list, floor, DT);
    expect(list.length).toBeGreaterThan(0);
    for (let i = 0; i < steps / 2 + 2; i++) stepDebris(list, floor, DT);
    expect(list).toHaveLength(0);
  });

  it('un resto que toca el suelo no lo atraviesa', () => {
    const list: DebrisState[] = [{ id: 1, kind: 'bone', frame: 'deck', pos: { x: 0, y: 0.5, z: 0 }, vel: { x: 0, y: -5, z: 0 }, ageS: 0 }];
    for (let i = 0; i < 120; i++) stepDebris(list, () => 0, DT);
    expect(list[0]!.pos.y).toBeGreaterThanOrEqual(0);
  });
});

describe('saco de práctica (M8.3)', () => {
  it('se balancea con el golpe y vuelve, sin pasar de maxSwayM', () => {
    const d = createDummy(1);
    kickDummy(d, { x: 50, z: 0 });
    let maxR = 0;
    for (let i = 0; i < 600; i++) {
      stepDummy(d, DT);
      maxR = Math.max(maxR, Math.hypot(d.x, d.z));
    }
    expect(maxR).toBeLessThanOrEqual(TUNING.combat.dummy.maxSwayM + 1e-9);
    expect(maxR).toBeGreaterThan(0);
    for (let i = 0; i < 3000; i++) stepDummy(d, DT);
    expect(Math.hypot(d.x, d.z)).toBeLessThan(0.05);
  });
});
