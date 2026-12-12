import { describe, expect, it } from 'vitest';
import type { GameState, HoleState, PlayerState, ShipPose } from '../../src/sim/core/state';
import { createInitialState } from '../../src/sim/core/state';
import type { SimEvent } from '../../src/sim/simulation';
import {
  endView,
  holeArrowVisible,
  HudEvents,
  interactPrompt,
  LEAK_WARNING_S,
  nearestOpenHole,
  relativeBearing,
  statusView,
  waterTone,
} from '../../src/client/ui/hud';
import { anglesToward, rightVector } from '../../src/client/render/camera';
import { pickInteractable, DECK_INTERACTABLES } from '../../src/sim/player/interaction';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { createInventory } from '../../src/sim/player/inventory';
import { TUNING } from '../../src/shared/tuning';

// Texto de interacción (PLAN.md M4.6): depende de la detección de la sim, no la repite.

const HALF_LEN = SHIP_SHAPE.lengthM / 2;
const I = TUNING.interaction;
const EYE = TUNING.player.eyeHeightM;

function player(over: Partial<PlayerState> = {}): PlayerState {
  return {
    id: 0,
    frame: 'deck',
    station: null,
    interactHeld: false,
    helmSailDir: 0,
    localPos: { x: 0, y: SHIP_SHAPE.deckY, z: 0 },
    yaw: 0,
    pitch: 0,
    vel: { x: 0, y: 0, z: 0 },
    grounded: true,
    worldPos: { x: 0, y: 0, z: 0 },
    worldVel: { x: 0, y: 0, z: 0 },
    climb: null,
    inventory: createInventory(),
    useHeld: false,
    dropHeld: false,
    throwHeld: false,
    work: null,
    health: TUNING.player.healthMax,
    sinceHurtS: 0,
    koS: 0,
    consumeHeld: false,
    drunkS: 0,
    useWork: null,
    noteS: 0,
    equipped: { head: null, face: null, hands: null },
    ...over,
  };
}

const IDENTITY_SHIP: ShipPose = {
  pos: { x: 0, y: 0, z: 0 },
  quat: { x: 0, y: 0, z: 0, w: 1 },
  linvel: { x: 0, y: 0, z: 0 },
  angvel: { x: 0, y: 0, z: 0 },
};

/** Pies y mirada que apuntan con el centro del interactuable `id` (la mirada cae sobre su esfera). */
function aimAt(id: string): Pick<PlayerState, 'localPos' | 'yaw' | 'pitch'> {
  const it = DECK_INTERACTABLES.find((x) => x.id === id)!;
  const feet = it.stand
    ? { x: it.stand.x, y: SHIP_SHAPE.deckY, z: it.stand.z }
    : { x: it.pos.x, y: SHIP_SHAPE.deckY, z: it.pos.z - 1 };
  const eye = { x: feet.x, y: feet.y + EYE, z: feet.z };
  const target = { x: it.pos.x, y: SHIP_SHAPE.deckY + I.focusHeightM, z: it.pos.z };
  const a = anglesToward(eye, target);
  return { localPos: feet, yaw: a.yaw, pitch: a.pitch };
}

describe('texto de interacción en cubierta (M4.6)', () => {
  it('mirando al timón: "E: Timón"; al cabrestante: "E: Ancla"', () => {
    expect(interactPrompt(player(aimAt('helm')), [], IDENTITY_SHIP)).toBe('E: Timón');
    expect(interactPrompt(player(aimAt('capstan')), [], IDENTITY_SHIP)).toBe('E: Ancla');
  });

  it('la escotilla y la escala en cubierta no anuncian acción', () => {
    expect(interactPrompt(player(aimAt('hatch')), [], IDENTITY_SHIP)).toBeNull();
    expect(interactPrompt(player(aimAt('ladder')), [], IDENTITY_SHIP)).toBeNull();
  });

  it('sin mirar a ningún interactuable no hay texto (comprobado contra la sim)', () => {
    const p = player({ yaw: Math.PI / 2, pitch: 0 });
    expect(pickInteractable(p.localPos, p.yaw, p.pitch)).toBeNull();
    expect(interactPrompt(p, [], IDENTITY_SHIP)).toBeNull();
  });

  it('con el timón ocupado por el propio jugador: "E: Soltar timón"; cabrestante: "E: Soltar cabrestante"', () => {
    const helm = player({ ...aimAt('helm'), station: { id: 'helm', type: 'helm' } });
    expect(interactPrompt(helm, [], IDENTITY_SHIP)).toBe('E: Soltar timón');
    const cap = player({ ...aimAt('capstan'), station: { id: 'capstan', type: 'capstan' } });
    expect(interactPrompt(cap, [], IDENTITY_SHIP)).toBe('E: Soltar cabrestante');
  });

  it('si otro jugador ocupa el timón, no hay texto para quien lo mira', () => {
    const me = player({ ...aimAt('helm'), id: 1 });
    const other = player({ id: 0, station: { id: 'helm', type: 'helm' } });
    expect(interactPrompt(me, [other], IDENTITY_SHIP)).toBeNull();
  });

  it('subiendo por la escala no hay texto', () => {
    expect(interactPrompt(player({ ...aimAt('helm'), climb: 0 }), [], IDENTITY_SHIP)).toBeNull();
  });
});

describe('texto de interacción en el mar (M4.6)', () => {
  const ladderCenterY = (SHIP_SHAPE.boardingLadder.bottomY + SHIP_SHAPE.boardingLadder.topY) / 2;

  it('nadando junto a la escala de popa mirándola: "E: Subir"', () => {
    const p = player({
      frame: 'world',
      worldPos: { x: 0, y: ladderCenterY - EYE, z: -HALF_LEN - 1 },
      yaw: 0,
      pitch: 0,
    });
    expect(interactPrompt(p, [], IDENTITY_SHIP)).toBe('E: Subir');
  });

  it('lejos de la escala (más de rangeM) o mirando a otro lado no hay texto', () => {
    const far = player({
      frame: 'world',
      worldPos: { x: 0, y: ladderCenterY - EYE, z: -HALF_LEN - 1 - I.rangeM - 1 },
      yaw: 0,
      pitch: 0,
    });
    expect(interactPrompt(far, [], IDENTITY_SHIP)).toBeNull();
    const away = player({
      frame: 'world',
      worldPos: { x: 0, y: ladderCenterY - EYE, z: -HALF_LEN - 1 },
      yaw: Math.PI,
      pitch: 0,
    });
    expect(interactPrompt(away, [], IDENTITY_SHIP)).toBeNull();
  });

  it('sin barco no hay texto en el mar', () => {
    const p = player({ frame: 'world', worldPos: { x: 0, y: 0, z: 0 } });
    expect(interactPrompt(p, [], null)).toBeNull();
  });
});

// Estado de la partida (PLAN.md M6.7): lógica pura del HUD, sin DOM.

const DECK_Y = SHIP_SHAPE.deckY;
const HOLD_Y = SHIP_SHAPE.hold.floorY;
const FLOOD = TUNING.flood;

function game(): GameState {
  return createInitialState(1);
}

function hole(slotId: number): HoleState {
  return { slotId, size: 'small' };
}

/** Evento de la sim con `seq` (la cola lo asigna al emitir). */
function ev(e: Record<string, unknown>): SimEvent {
  return { seq: 0, ...e } as SimEvent;
}

describe('tono del agua (M6.7, §2.4)', () => {
  it('los umbrales son 1500, 3600 y 4800 L, y el hundimiento a 6000 L', () => {
    expect(FLOOD.ankleL).toBe(1500);
    expect(FLOOD.waistL).toBe(3600);
    expect(FLOOD.alarmL).toBe(4800);
    expect(FLOOD.sinkL).toBe(6000);
  });

  it('cambia de tono justo en cada umbral', () => {
    expect(waterTone(0)).toBe('calm');
    expect(waterTone(1499)).toBe('calm');
    expect(waterTone(1500)).toBe('ankle');
    expect(waterTone(3599)).toBe('ankle');
    expect(waterTone(3600)).toBe('waist');
    expect(waterTone(4799)).toBe('waist');
    expect(waterTone(4800)).toBe('alarm');
    expect(waterTone(6000)).toBe('alarm');
  });
});

describe('rumbo relativo a la mirada (M6.7)', () => {
  it('con yaw 0 (se mira a +z): delante 0, derecha +π/2 (es −x), izquierda −π/2, detrás ±π', () => {
    expect(relativeBearing(0, 5, 0)).toBeCloseTo(0, 9);
    expect(relativeBearing(-5, 0, 0)).toBeCloseTo(Math.PI / 2, 9);
    expect(relativeBearing(5, 0, 0)).toBeCloseTo(-Math.PI / 2, 9);
    expect(Math.abs(relativeBearing(0, -5, 0))).toBeCloseTo(Math.PI, 9);
  });

  it('sigue al yaw: mirando a +x (yaw π/2), lo que está en +x queda delante y la derecha es +z', () => {
    expect(relativeBearing(5, 0, Math.PI / 2)).toBeCloseTo(0, 9);
    expect(relativeBearing(0, 5, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 9);
  });

  it('la derecha coincide con rightVector de la cámara para cualquier yaw', () => {
    for (const yaw of [0, 0.7, -2.1, 3.0]) {
      const r = rightVector(yaw);
      expect(relativeBearing(r.x, r.z, yaw)).toBeCloseTo(Math.PI / 2, 9);
    }
  });
});

describe('agujero abierto más cercano y flecha (M6.7)', () => {
  // Dos ranuras reales de la forma del barco (no números fijos): a = la primera, b = la cuarta. Sus posiciones salen de
  // SHIP_SHAPE, así que si el layout cambia el test sigue midiendo lo mismo.
  const a = SHIP_SHAPE.holeSlots[0]!;
  const b = SHIP_SHAPE.holeSlots[3]!;
  const OFFSET_M = 0.5;

  it('sin agujeros no hay objetivo', () => {
    expect(nearestOpenHole([], { x: 0, z: 0 }, 0)).toBeNull();
  });

  it('elige el más cercano en horizontal y da su distancia y rumbo', () => {
    // Pies a OFFSET_M por delante del agujero b (en −z), mirando a +z: b queda delante y a más lejos que b.
    const feet = { x: b.position.x, z: b.position.z - OFFSET_M };
    const farFromA = Math.hypot(a.position.x - feet.x, a.position.z - feet.z);
    expect(farFromA).toBeGreaterThan(OFFSET_M);
    const t = nearestOpenHole([hole(a.id), hole(b.id)], feet, 0)!;
    expect(t.slotId).toBe(b.id);
    expect(t.distanceM).toBeCloseTo(OFFSET_M, 9);
    expect(t.bearingRad).toBeCloseTo(0, 9);
  });

  it('ignora ranuras que no existen en la forma del barco', () => {
    expect(nearestOpenHole([hole(9999)], { x: 0, z: 0 }, 0)).toBeNull();
  });

  it('la flecha solo aparece a pie, dentro de la bodega y con algún agujero abierto', () => {
    const holes = [hole(a.id)];
    expect(holeArrowVisible(player({ localPos: { x: 0, y: HOLD_Y, z: 0 } }), holes)).toBe(true);
    expect(holeArrowVisible(player({ localPos: { x: 0, y: DECK_Y, z: 0 } }), holes)).toBe(false);
    expect(holeArrowVisible(player({ localPos: { x: 0, y: HOLD_Y, z: 0 } }), [])).toBe(false);
    expect(holeArrowVisible(player({ frame: 'world', localPos: { x: 0, y: HOLD_Y, z: 0 } }), holes)).toBe(false);
  });
});

describe('eventos de la partida (M6.7)', () => {
  it('HoleOpened enciende el aviso durante LEAK_WARNING_S de tiempo de sim', () => {
    expect(LEAK_WARNING_S).toBe(2);
    const h = new HudEvents();
    expect(h.leakActive(10)).toBe(false);
    h.onEvents([ev({ type: 'HoleOpened', slotId: 1, size: 'small', belowWaterline: true })], 10);
    expect(h.leakActive(10)).toBe(true);
    expect(h.leakActive(11.99)).toBe(true);
    expect(h.leakActive(12)).toBe(false);
  });

  it('un choque o un cambio de estructura no encienden el aviso', () => {
    const h = new HudEvents();
    h.onEvents([ev({ type: 'StructureChanged', structure: 90, delta: -10 })], 5);
    h.onEvents([ev({ type: 'ShipContact', objectHandle: 1, colliderKind: 'rock', forceN: 1, relVelNormal: -1, point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 } })], 5);
    expect(h.leakActive(5)).toBe(false);
  });

  it('Defeat guarda el motivo; sin evento no hay motivo', () => {
    const h = new HudEvents();
    expect(h.defeatReason).toBeNull();
    h.onEvents([ev({ type: 'Defeat', reason: 'sinking' })], 3);
    expect(h.defeatReason).toBe('sinking');
  });
});

describe('panel de estado (M6.7)', () => {
  it('agua en litros enteros y fracción de hundimiento acotada a 0..1', () => {
    const st = game();
    st.hull.floodL = 1234.6;
    const v = statusView(st, player());
    expect(v.waterL).toBe(1235);
    expect(v.tone).toBe('calm');
    expect(v.waterFrac).toBeCloseTo(1234.6 / FLOOD.sinkL, 9);
    st.hull.floodL = 9000;
    expect(statusView(st, player()).waterFrac).toBe(1);
  });

  it('la mano muestra vacía, el cubo con sus litros o el objeto sin litros', () => {
    const p = player();
    expect(statusView(game(), p).hand).toBe('mano vacía');
    p.inventory.slots[0] = { defId: 'bucket', liters: 12.4 };
    expect(statusView(game(), p).hand).toBe('Cubo (12 L)');
    p.inventory.slots[0] = { defId: 'oar', liters: 0 };
    expect(statusView(game(), p).hand).toBe('Remo');
  });

  it('tablas y brea salen del inventario del jugador; la estructura nunca es negativa', () => {
    const p = player();
    p.inventory.planks = 4;
    p.inventory.tar = 2;
    const st = game();
    st.hull.structure = -3;
    const v = statusView(st, p);
    expect(v.planks).toBe(4);
    expect(v.tar).toBe(2);
    expect(v.structure).toBe(0);
  });
});

describe('pantalla de fin (M6.7)', () => {
  it('con la partida en curso no hay texto de fin', () => {
    expect(endView('playing', game(), new HudEvents())).toBeNull();
  });

  it('victoria', () => {
    expect(endView('won', game(), new HudEvents())?.title).toBe('VICTORIA');
  });

  it('derrota: el motivo del evento Defeat decide el texto', () => {
    const byStructure = new HudEvents();
    byStructure.onEvents([ev({ type: 'Defeat', reason: 'structure' })], 1);
    expect(endView('lost', game(), byStructure)?.detail).toBe('El barco se ha partido en dos.');
    const bySinking = new HudEvents();
    bySinking.onEvents([ev({ type: 'Defeat', reason: 'sinking' })], 1);
    expect(endView('lost', game(), bySinking)?.detail).toBe('El barco se ha hundido.');
  });

  it('sin evento, el motivo sale del casco con la prioridad de las reglas (estructura antes que hundimiento)', () => {
    const broken = game();
    broken.hull.structure = 0;
    broken.hull.sinking = true;
    expect(endView('lost', broken, new HudEvents())?.title).toBe('DERROTA');
    expect(endView('lost', broken, new HudEvents())?.detail).toBe('El barco se ha partido en dos.');
    const flooded = game();
    flooded.hull.sinking = true;
    expect(endView('lost', flooded, new HudEvents())?.detail).toBe('El barco se ha hundido.');
  });
});
