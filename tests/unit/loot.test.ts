import { describe, expect, it } from 'vitest';
import { Rng, RngStreams } from '../../src/sim/core/rng';
import { ITEM_DEFS, ITEM_IDS, itemDef, type ItemDefId } from '../../src/sim/items/itemDefs';
import {
  CHEST_SMALL_UPGRADE_CHANCE,
  CHEST_TABLE,
  GROUP_MEMBERS,
  LOOSE_TABLE,
  rollEntry,
  rollLoot,
  type LootEntry,
} from '../../src/sim/items/lootTables';

// Tablas de botín y definiciones de objetos (PLAN.md M7.1, §2.7 y §2.8).

const DRAWS = 100_000;
/** Tolerancia de frecuencia: ±1 punto porcentual absoluto (acceptance M7.1). */
const TOL = 0.01;

describe('Rng.weighted (M7.1)', () => {
  it('es determinista con la misma semilla y nunca elige un peso 0', () => {
    const entries = [
      { w: 0, v: 'nunca' },
      { w: 3, v: 'a' },
      { w: 1, v: 'b' },
    ];
    const r1 = new Rng(42);
    const r2 = new Rng(42);
    const s1: string[] = [];
    const s2: string[] = [];
    for (let i = 0; i < 1000; i++) {
      s1.push(r1.weighted(entries));
      s2.push(r2.weighted(entries));
    }
    expect(s1).toEqual(s2);
    expect(s1).not.toContain('nunca');
  });
});

describe('definiciones de objetos (M7.1)', () => {
  it('cada objeto tiene nombre en español, tipo, apilable y alto positivo', () => {
    const types = new Set(['weapon', 'consumable', 'upgrade', 'instrument', 'cosmetic', 'currency', 'tool']);
    for (const id of ITEM_IDS) {
      const d = itemDef(id);
      expect(d.label.length).toBeGreaterThan(0);
      expect(types.has(d.type)).toBe(true);
      expect(typeof d.stackable).toBe('boolean');
      expect(d.heightM).toBeGreaterThan(0);
    }
  });

  it('incluye todos los objetos de §2.7 y §2.8 (armas, instrumentos, consumibles, mejoras, cosméticos)', () => {
    const esperados: ItemDefId[] = [
      'oar', 'pan', 'guitar', 'ladle', 'swordfish', 'handAnchor', 'guitarNeck', 'fists',
      'bagpipe', 'drum', 'accordion', 'trumpet', 'ukulele',
      'planks2', 'planks3', 'tar', 'carpenterKit', 'banana', 'rum', 'doubloons',
      'sailPatch', 'hullReinforced', 'bronzeRudder', 'greasedCapstan', 'bilgePump', 'spyglass', 'bowLantern', 'magicPlankBox',
      'tricorn', 'redScarf', 'woolHat', 'chickenHat', 'eyePatch', 'fakeBeard', 'kitchenGloves', 'stripedSleeves', 'rubberHook',
    ];
    for (const id of esperados) expect(ITEM_DEFS[id].id).toBe(id);
    // Las 6 armas de §2.7 (sin puños ni mástil) y los 6 instrumentos de §2.8 de los grupos.
    expect(GROUP_MEMBERS.weapon).toHaveLength(6);
    expect(GROUP_MEMBERS.instrument).toHaveLength(6);
    expect(GROUP_MEMBERS.cosmetic).toHaveLength(9);
    expect(GROUP_MEMBERS.upgrade).toHaveLength(8);
  });

  it('los números de §2.7 están en su sitio (remo, sartén, ancla de mano, plátano, ron, kit)', () => {
    expect(itemDef('oar').data).toMatchObject({ damage: 14, swingS: 0.9, reachM: 2.3, pushMs: 6 });
    expect(itemDef('pan').data).toMatchObject({ damage: 12, stunS: 1.5, stunChance: 0.4 });
    expect(itemDef('handAnchor').data).toMatchObject({ damage: 26, carrySpeedFactor: 0.75 });
    expect(itemDef('banana').data.healHp).toBe(25);
    expect(itemDef('rum').data).toMatchObject({ healHp: 40, drunkS: 10 });
    expect(itemDef('carpenterKit').data).toMatchObject({ structure: 25, benchS: 4 });
    expect(itemDef('bagpipe').data.noiseRadiusM).toBe(60);
  });

  it('las tablas referencian solo objetos y grupos válidos, y suman lo de §2.8', () => {
    const total = (t: readonly LootEntry[]): number => t.reduce((s, e) => s + e.w, 0);
    expect(total(LOOSE_TABLE)).toBe(106);
    expect(total(CHEST_TABLE)).toBe(100);
    for (const e of [...LOOSE_TABLE, ...CHEST_TABLE]) {
      if (e.v === 'weapon' || e.v === 'instrument' || e.v === 'cosmetic' || e.v === 'upgrade') continue;
      expect(ITEM_IDS).toContain(e.v);
    }
  });
});

/**
 * Pesos de la tabla suelta según §2.8, escritos aquí a mano (no leídos de la tabla, para que la prueba no sea
 * circular). Los instrumentos suman 6 y se reparten uniformemente entre los seis.
 */
const SPEC_LOOSE_WEIGHTS: Readonly<Record<string, number>> = {
  planks2: 30,
  planks3: 12,
  tar: 14,
  carpenterKit: 6,
  banana: 14,
  rum: 6,
  doubloons: 18,
};
const SPEC_INSTRUMENT_WEIGHT = 6;

/** Probabilidad según §2.8 (independiente de LOOSE_TABLE). */
function specFrequencies(): Map<ItemDefId, number> {
  const total = Object.values(SPEC_LOOSE_WEIGHTS).reduce((s, w) => s + w, 0) + SPEC_INSTRUMENT_WEIGHT;
  const out = new Map<ItemDefId, number>();
  for (const [id, w] of Object.entries(SPEC_LOOSE_WEIGHTS)) out.set(id as ItemDefId, w / total);
  for (const id of GROUP_MEMBERS.instrument) {
    out.set(id, (out.get(id) ?? 0) + SPEC_INSTRUMENT_WEIGHT / total / GROUP_MEMBERS.instrument.length);
  }
  return out;
}

describe('tabla suelta (M7.1)', () => {
  it('100 000 tiradas: cada frecuencia está a ±1 % (absoluto) de su peso según §2.8', () => {
    const rng = new RngStreams(7).stream('loot');
    const counts = new Map<ItemDefId, number>();
    for (let i = 0; i < DRAWS; i++) {
      const r = rollEntry(rng, LOOSE_TABLE);
      expect(r).not.toBeNull();
      counts.set(r!.defId, (counts.get(r!.defId) ?? 0) + 1);
    }
    const expected = specFrequencies();
    expect(expected.size).toBe(13);
    let maxDev = 0;
    for (const [id, p] of expected) {
      const observed = (counts.get(id) ?? 0) / DRAWS;
      maxDev = Math.max(maxDev, Math.abs(observed - p));
      expect(Math.abs(observed - p), `frecuencia de ${id}`).toBeLessThanOrEqual(TOL);
    }
    // Ningún id fuera de la tabla suelta.
    for (const id of counts.keys()) expect(expected.has(id), `id inesperado ${id}`).toBe(true);
    expect(maxDev).toBeLessThanOrEqual(TOL);
  });
});

describe('cofres (M7.1)', () => {
  it('el cofre grande siempre contiene exactamente una mejora, nunca una que el jugador ya tiene', () => {
    const rng = new RngStreams(11).stream('loot');
    const pick = new Rng(99);
    const upgrades = GROUP_MEMBERS.upgrade;
    for (let i = 0; i < 2000; i++) {
      // Mejoras ya obtenidas: un subconjunto al azar (0 a 7 de las 8).
      const owned = new Set(upgrades.filter(() => pick.chance(0.5)).slice(0, 7));
      const loot = rollLoot(rng, 'chestLarge', owned);
      const ups = loot.filter((r) => (upgrades as readonly string[]).includes(r.defId));
      expect(ups).toHaveLength(1);
      expect(owned.has(ups[0]!.defId)).toBe(false);
      expect(loot.filter((r) => r.defId === 'doubloons')).toHaveLength(1);
      const d = loot.find((r) => r.defId === 'doubloons')!;
      expect(d.count).toBeGreaterThanOrEqual(20);
      expect(d.count).toBeLessThanOrEqual(40);
    }
  });

  it('el cofre grande con una sola mejora posible siempre da esa', () => {
    const rng = new RngStreams(5).stream('loot');
    const owned = new Set(GROUP_MEMBERS.upgrade.slice(1));
    for (let i = 0; i < 200; i++) {
      const up = rollLoot(rng, 'chestLarge', owned).find((r) => r.defId === GROUP_MEMBERS.upgrade[0]);
      expect(up).toBeDefined();
    }
  });

  it('el cofre pequeño tiene 2 tiradas de la tabla de cofres y mejora con 35 %', () => {
    const rng = new RngStreams(3).stream('loot');
    const N = 20_000;
    let withUpgrade = 0;
    for (let i = 0; i < N; i++) {
      const loot = rollLoot(rng, 'chestSmall');
      const ups = loot.filter((r) => (GROUP_MEMBERS.upgrade as readonly string[]).includes(r.defId));
      withUpgrade += ups.length;
      // Dos tiradas de la tabla (sin mejora) más, quizá, una mejora.
      expect(loot.length === 2 || loot.length === 3).toBe(true);
    }
    expect(Math.abs(withUpgrade / N - CHEST_SMALL_UPGRADE_CHANCE)).toBeLessThanOrEqual(TOL);
  });
});
