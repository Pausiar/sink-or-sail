import { describe, expect, it } from 'vitest';
import type { PlayerState, ShipPose } from '../../src/sim/core/state';
import { interactPrompt } from '../../src/client/ui/hud';
import { anglesToward } from '../../src/client/render/camera';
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
