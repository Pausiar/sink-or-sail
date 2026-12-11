// Golpe cuerpo a cuerpo (PLAN.md §2.7, M8.1): alcance del remo y de la sartén, ventana activa, una vez por swing,
// hasta dos objetivos con el remo, y la entrada de ataque llega por InputFrame (botón primario).
import { beforeEach, describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/sim/players/inputFrame';
import type { PlayerSlot } from '../../src/sim/players/playerSlot';
import type { PlayerState } from '../../src/sim/core/state';
import type { MeleeHitEvent } from '../../src/sim/core/events';
import { MeleeSystem, phaseAt, sampleOffsets, type MeleeTarget } from '../../src/sim/combat/melee';
import { swingTiming, weaponStats, type WeaponStats } from '../../src/sim/combat/weapons';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { TUNING } from '../../src/shared/tuning';
import { DT } from '../../src/sim/core/clock';

const SEED = 3;
const C = TUNING.combat;

/** Jugador de prueba en cubierta, en el origen, mirando a +z (yaw 0), sin nada en la mano. */
function deckPlayer(): PlayerState {
  return {
    id: 0,
    frame: 'deck',
    station: null,
    climb: null,
    work: null,
    localPos: { x: 0, y: SHIP_SHAPE.deckY, z: 0 },
    yaw: 0,
    pitch: 0,
    inventory: { selected: 0, slots: [null], counts: {} },
  } as unknown as PlayerState;
}

/** Un objetivo frontal a `distM` (centro a la altura de la mirada). */
function frontTarget(id: number, distM: number, xM = 0): MeleeTarget {
  return { id, center: { x: xM, y: SHIP_SHAPE.deckY + 1.6, z: distM }, radiusM: C.dummyRadiusM };
}

/** Pulsación de ataque: `primary` sostenido durante `n` ticks. */
function holdPrimary(n: number): PlayerInputFrame[] {
  return Array.from({ length: n }, () => ({ ...emptyInputFrame(), primary: true }));
}

/** Corre un swing completo con `primary` pulsado el primer tick y soltado después. Devuelve los golpes por tick. */
function runSwing(sys: MeleeSystem, p: PlayerState, weapon: WeaponStats, targets: MeleeTarget[]): number[][] {
  const total = swingTiming(weapon.swingS).totalTicks;
  const perTick: number[][] = [];
  for (let k = 0; k < total + 2; k++) {
    const input: PlayerInputFrame = { ...emptyInputFrame(), primary: k === 0 };
    const hits = sys.step(p, input, weapon, targets).map((h) => h.targetId);
    perTick.push(hits);
  }
  return perTick;
}

describe('alcance del golpe (M8.1)', () => {
  it('el remo alcanza un objetivo a 2.0 m y la sartén no', () => {
    const oar = weaponStats('oar');
    const pan = weaponStats('pan');
    const oarHits = runSwing(new MeleeSystem(), deckPlayer(), oar, [frontTarget(1, 2.0)]).flat();
    const panHits = runSwing(new MeleeSystem(), deckPlayer(), pan, [frontTarget(1, 2.0)]).flat();
    expect(oarHits).toEqual([1]);
    expect(panHits).toEqual([]);
  });

  it('la sartén sí alcanza un objetivo a 1.6 m (el borde de su alcance)', () => {
    const pan = weaponStats('pan');
    const hits = runSwing(new MeleeSystem(), deckPlayer(), pan, [frontTarget(1, 1.6)]).flat();
    expect(hits).toEqual([1]);
  });
});

describe('ventana activa (M8.1)', () => {
  it('el golpe solo sale dentro de la ventana activa, en las muestras del barrido', () => {
    const oar = weaponStats('oar');
    const t = swingTiming(oar.swingS);
    const perTick = runSwing(new MeleeSystem(), deckPlayer(), oar, [frontTarget(1, 2.0)]);
    const hitTicks = perTick.flatMap((hits, k) => (hits.length > 0 ? [k] : []));
    expect(hitTicks.length).toBe(1);
    const k = hitTicks[0]!;
    expect(phaseAt(t, k)).toBe('active');
    const a = k - t.windupTicks;
    expect(sampleOffsets(t.activeTicks, C.sweepSamples)).toContain(a);
  });

  it('las fases siguen windup → active → recover → idle con los ticks de swingTiming', () => {
    const oar = weaponStats('oar');
    const t = swingTiming(oar.swingS);
    expect(t.windupTicks).toBe(Math.round(t.totalTicks * C.activeStartFrac));
    expect(t.activeTicks).toBe(Math.round(C.activeS / DT));
    expect(phaseAt(t, 0)).toBe('windup');
    expect(phaseAt(t, t.windupTicks)).toBe('active');
    expect(phaseAt(t, t.windupTicks + t.activeTicks)).toBe('recover');
    expect(phaseAt(t, t.totalTicks)).toBe('idle');
  });

  it('un golpe que empieza fuera de la ventana no acierta antes de ella', () => {
    const sys = new MeleeSystem();
    const p = deckPlayer();
    const oar = weaponStats('oar');
    const t = swingTiming(oar.swingS);
    const target = [frontTarget(1, 2.0)];
    sys.step(p, { ...emptyInputFrame(), primary: true }, oar, target);
    for (let k = 1; k < t.windupTicks; k++) {
      expect(sys.step(p, emptyInputFrame(), oar, target)).toEqual([]);
    }
    expect(sys.phaseOf(p.id)).toBe('active');
  });
});

describe('un golpe por objetivo y swing (M8.1)', () => {
  it('un mismo objetivo no recibe dos golpes en un swing aunque siga dentro del barrido', () => {
    const oar = weaponStats('oar');
    const hits = runSwing(new MeleeSystem(), deckPlayer(), oar, [frontTarget(7, 2.0)]).flat();
    expect(hits.filter((id) => id === 7)).toHaveLength(1);
  });

  it('el remo golpea hasta dos objetivos por swing, el más cercano primero', () => {
    const oar = weaponStats('oar');
    const targets = [frontTarget(1, 2.0, 0.1), frontTarget(2, 2.0, -0.1), frontTarget(3, 2.0, 0)];
    const hits = runSwing(new MeleeSystem(), deckPlayer(), oar, targets).flat();
    expect(hits).toHaveLength(2);
    expect(new Set(hits).size).toBe(2);
  });

  it('mantener el botón no encadena swings: cada pulsación inicia uno', () => {
    const sys = new MeleeSystem();
    const p = deckPlayer();
    const oar = weaponStats('oar');
    const total = swingTiming(oar.swingS).totalTicks;
    const target = [frontTarget(1, 2.0)];
    let hits = 0;
    for (const input of holdPrimary(total * 2)) hits += sys.step(p, input, oar, target).length;
    expect(hits).toBe(1);
    // Soltar y volver a pulsar inicia otro swing.
    sys.step(p, emptyInputFrame(), oar, target);
    const again = sys.step(p, { ...emptyInputFrame(), primary: true }, oar, target);
    expect(sys.phaseOf(p.id)).toBe('windup');
    expect(again).toEqual([]);
  });

  it('una pulsación sin objetivos termina el swing tras su duración', () => {
    const sys = new MeleeSystem();
    const p = deckPlayer();
    const oar = weaponStats('oar');
    const total = swingTiming(oar.swingS).totalTicks;
    const perTick = runSwing(sys, p, oar, []);
    expect(perTick.flat()).toEqual([]);
    expect(sys.phaseOf(p.id)).toBe('idle');
    expect(perTick).toHaveLength(total + 2);
  });
});

describe('muestras del barrido (M8.1)', () => {
  it('reparte las muestras dentro de la ventana, sin repetir ticks', () => {
    const offs = sampleOffsets(7, 5);
    expect(offs[0]).toBe(0);
    expect(offs[offs.length - 1]).toBe(6);
    expect(new Set(offs).size).toBe(offs.length);
  });
});

describe('entrada de ataque por la sim (M8.1)', () => {
  let sim: Simulation;

  beforeEach(async () => {
    sim = await Simulation.create(SEED);
    sim.setWeather(0, 0);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    sim.setWind(0, 0);
    sim.addPlayer({ id: 0, entityId: 100, inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true } satisfies PlayerSlot);
    // Frente al saco (centro en z ≈ -1.0), a 2.0 m, mirando a -z.
    sim.placePlayer(0, { frame: 'deck', feet: { x: C.dummy.x, y: SHIP_SHAPE.deckY, z: 1.0 }, yaw: Math.PI, pitch: 0 });
  });

  function swingWith(defId: 'oar' | 'pan'): MeleeHitEvent[] {
    const p = sim.getState().players[0]!;
    p.inventory.slots[p.inventory.selected] = { defId, liters: 0 };
    const hits: MeleeHitEvent[] = [];
    const total = swingTiming(weaponStats(defId).swingS).totalTicks;
    for (let k = 0; k < total + 2; k++) {
      sim.step(new Map([[0, { ...emptyInputFrame(), primary: k === 0 }]]));
      for (const e of sim.drainEvents()) if (e.type === 'MeleeHit') hits.push(e);
    }
    return hits;
  }

  it('con el remo en la mano, el golpe llega al saco por InputFrame', () => {
    const hits = swingWith('oar');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.targetKind).toBe('dummy');
    expect(hits[0]!.damage).toBe(weaponStats('oar').damage);
  });

  it('con la sartén, el saco a 2.0 m no recibe golpe', () => {
    expect(swingWith('pan')).toEqual([]);
  });
});
