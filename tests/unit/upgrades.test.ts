import { describe, expect, it } from 'vitest';
import { TUNING } from '../../src/shared/tuning';
import { shipStatsFor, baseShipStats, stepInstall, canInstall, INSTALL_S } from '../../src/sim/items/upgrades';
import { rollUpgrade } from '../../src/sim/items/lootTables';
import { RngStreams } from '../../src/sim/core/rng';
import { ITEM_DEFS, type ItemDefId } from '../../src/sim/items/itemDefs';
import { TICK_HZ } from '../../src/sim/core/clock';
import { emptyInputFrame } from '../../src/sim/players/inputFrame';
import type { PlayerState } from '../../src/sim/core/state';

// Instantánea al cargar el módulo: ninguna prueba de este archivo puede cambiarla sin que lo notemos.
const TUNING_AT_LOAD = JSON.stringify(TUNING.upgradeBase);

describe('mejoras (M11.2)', () => {
  it('vela remendada XL: área de vela ×1,15', () => {
    expect(shipStatsFor(['sailPatch']).sailAreaFactor).toBeCloseTo(1.15, 9);
  });
  it('casco reforzado: daño de estructura ×0,75 y umbral +0,8 ms', () => {
    const s = shipStatsFor(['hullReinforced']);
    expect(s.structureDamageFactor).toBeCloseTo(0.75, 9);
    expect(s.thresholdAddMs).toBeCloseTo(0.8, 9);
  });
  it('timón de bronce: giro ×1,3 y radio ×0,8', () => {
    const s = shipStatsFor(['bronzeRudder']);
    expect(s.steerRateFactor).toBeCloseTo(1.3, 9);
    expect(s.turnRadiusFactor).toBeCloseTo(0.8, 9);
  });
  it('cabrestante engrasado: subir ancla 2 s', () => {
    expect(shipStatsFor(['greasedCapstan']).raiseAnchorS).toBe(2);
  });
  it('bomba de achique: 12 L/s', () => {
    expect(shipStatsFor(['bilgePump']).bailLps).toBe(12);
  });
  it('catalejo: marca a 1200 m', () => {
    expect(shipStatsFor(['spyglass']).markRangeM).toBe(1200);
  });
  it('farol de proa: luz 40 m y tiburones ×0,7 de ataque', () => {
    const s = shipStatsFor(['bowLantern']);
    expect(s.lightRangeM).toBe(40);
    expect(s.sharkAttackFactor).toBeCloseTo(0.7, 9);
  });
  it('caja de tablas mágica: +1 tabla cada 90 s, máx. 6', () => {
    const s = shipStatsFor(['magicPlankBox']);
    expect(s.plankEveryS).toBe(90);
    expect(s.maxInBox).toBe(6);
  });
  it('se apilan: dos factores multiplican y los reemplazos dejan el último', () => {
    const s = shipStatsFor(['sailPatch', 'hullReinforced', 'bilgePump']);
    expect(s.sailAreaFactor).toBeCloseTo(1.15, 9);
    expect(s.structureDamageFactor).toBeCloseTo(0.75, 9);
    expect(s.bailLps).toBe(12);
    expect(baseShipStats().bailLps).toBe(TUNING.upgradeBase.bailLps);
  });
  it('nunca muta TUNING: la base queda igual tras aplicar todas las mejoras', () => {
    const all = Object.keys(ITEM_DEFS).filter((id) => ITEM_DEFS[id as ItemDefId].type === 'upgrade') as ItemDefId[];
    shipStatsFor(all);
    stepInstall({ inventory: { slots: [{ defId: 'bilgePump', liters: 0 }], selected: 0 }, station: null, useWork: null } as unknown as PlayerState, { ...emptyInputFrame(), interact: false }, [], true);
    expect(JSON.stringify(TUNING.upgradeBase)).toBe(TUNING_AT_LOAD);
    // Sin mejora no hay bomba (0 L/s); con la mejora, 12 L/s.
    expect(TUNING.upgradeBase.bailLps).toBe(0);
    expect(shipStatsFor([]).bailLps).toBe(0);
    expect(shipStatsFor(['bilgePump']).bailLps).toBe(12);
  });
  it('instalar: E sostenido 2 s sobre el punto de montaje; no se repite', () => {
    const inv = { slots: [{ defId: 'bilgePump', liters: 0 }], selected: 0 };
    const p = { id: 0, inventory: inv, station: null, useWork: null } as unknown as PlayerState;
    const installed: ItemDefId[] = [];
    const f = { ...emptyInputFrame(), interact: true };
    const need = Math.round(INSTALL_S * TICK_HZ);
    let done: ItemDefId | null = null;
    for (let i = 0; i < need - 1; i++) done = stepInstall(p, f, installed, true) ?? done;
    expect(installed).toHaveLength(0);
    done = stepInstall(p, f, installed, true) ?? done;
    expect(done).toBe('bilgePump');
    expect(installed).toEqual(['bilgePump']);
    expect(canInstall(installed, 'bilgePump')).toBe(false);
  });
  it('mejoras de cofre grande: la tirada del cofre se puede instalar y cambia las estadísticas', () => {
    const rng = new RngStreams(11).stream('loot');
    for (let i = 0; i < 20; i++) {
      const up = rollUpgrade(rng, new Set());
      expect(up).not.toBeNull();
      expect(ITEM_DEFS[up as ItemDefId].type).toBe('upgrade');
      expect(canInstall([], up as ItemDefId)).toBe(true);
      expect(JSON.stringify(shipStatsFor([up as ItemDefId]))).not.toBe(JSON.stringify(baseShipStats()));
    }
  });
});
