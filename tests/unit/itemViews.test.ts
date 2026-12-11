// Vistas de objetos y resaltado (PLAN.md M7.5). Geometría y lógica de vista; el aspecto se mira en la captura.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ITEM_IDS, type ItemDefId } from '../../src/sim/items/itemDefs';
import { itemGeometry, itemMesh, chestView, ItemViews, aimTarget, CHEST_LID_OPEN_RAD } from '../../src/client/render/views/itemViews';
import { inventoryBarView } from '../../src/client/ui/hud';
import { createInventory } from '../../src/sim/player/inventory';
import { Simulation } from '../../src/sim/simulation';
import { emptyInputFrame } from '../../src/sim/players/inputFrame';
import { TUNING } from '../../src/shared/tuning';

describe('modelos de objetos (M7.5)', () => {
  it('cada definición de itemDefs tiene un modelo con geometría no vacía', () => {
    for (const id of ITEM_IDS) {
      const g = itemGeometry(id);
      expect(g.attributes.position!.count, `modelo de ${id}`).toBeGreaterThan(0);
      expect(g.attributes.color, `colores de ${id}`).toBeDefined();
    }
  });

  it('el modelo está centrado en el origen (el centro del objeto es el de la sim)', () => {
    for (const id of ITEM_IDS) {
      const g = itemGeometry(id);
      g.computeBoundingBox();
      const c = g.boundingBox!.getCenter(new THREE.Vector3());
      expect(c.length(), `centro de ${id}`).toBeLessThan(1e-6);
    }
  });

  it('un objeto es una sola malla que comparte geometría con su modelo (una llamada de dibujo)', () => {
    const a = itemMesh('oar');
    const b = itemMesh('oar');
    expect(a.geometry).toBe(b.geometry);
    expect(a.children.length).toBe(0);
  });

  it('la tapa del cofre se abre girando su pivote y vuelve cerrada', () => {
    const cv = chestView('chestLarge');
    expect(cv.lid.rotation.x).toBe(0);
    cv.setOpen(true);
    expect(cv.lid.rotation.x).toBeCloseTo(-CHEST_LID_OPEN_RAD, 9);
    cv.setOpen(false);
    expect(cv.lid.rotation.x).toBe(0);
  });
});

describe('vista del mundo y resaltado (M7.5)', () => {
  it('la estantería tiene un objeto por definición (sin los puños) y dos cofres', async () => {
    const views = new ItemViews();
    const info = views.spawnShowcase();
    expect(info.count).toBe(ITEM_IDS.length - 1 + 2);
    expect(views.spawnShowcase().count).toBe(info.count);
    expect(views.showcaseIds()).not.toContain('fists');
  });

  it('resaltar cambia el material de la pieza a brillo amarillo y quitarlo lo restaura', async () => {
    const views = new ItemViews();
    views.spawnShowcase();
    const holder = views.showcaseGroup.children.find((c) => c.userData.itemId === 'oar')!;
    const mesh = holder.children.find((c) => c instanceof THREE.Mesh) as THREE.Mesh;
    const base = mesh.material;
    views.highlightShowcase(0);
    const lit = mesh.material as THREE.MeshStandardMaterial;
    expect(lit).not.toBe(base);
    expect(lit.emissive.getHex()).toBe(0xffe14d);
    views.highlightShowcase(null);
    expect(mesh.material).toBe(base);
    expect(() => views.highlightShowcase(999)).toThrow();
  });

  it('lo que E cogería: nada en la mano del mar sin objetos al alcance', async () => {
    const sim = await Simulation.create(3);
    sim.setWeather(0, 0);
    sim.spawnShip({ keelYM: -TUNING.ship.draftM });
    sim.addPlayer({ id: 0, entityId: 100, inputSource: { sample: () => emptyInputFrame() }, cosmetics: [], isLocal: true });
    const st = sim.getState();
    const me = st.players[0]!;
    expect(aimTarget(st, me)).toBeNull();
  });
});

describe('barra de inventario (M7.5)', () => {
  it('muestra las ranuras 1–5 con su objeto, cantidad y la activa marcada', () => {
    const inv = createInventory();
    inv.slots[1] = { defId: 'oar', liters: 0 };
    inv.slots[3] = { defId: 'planks2', liters: 0, count: 2 };
    inv.selected = 1;
    const bar = inventoryBarView(inv);
    expect(bar.length).toBe(TUNING.inventory.slotCount);
    expect(bar[1]).toMatchObject({ defId: 'oar', label: 'Remo', selected: true });
    expect(bar[0]).toMatchObject({ defId: null, label: '', selected: false });
    expect(bar[3]).toMatchObject({ defId: 'planks2', count: 2 });
    expect(bar.filter((s) => s.selected).length).toBe(1);
  });

  it('cada objeto del catálogo tiene nombre para la barra', () => {
    for (const id of ITEM_IDS as ItemDefId[]) {
      const inv = createInventory();
      inv.slots[0] = { defId: id, liters: 0 };
      expect(inventoryBarView(inv)[0]!.label.length, id).toBeGreaterThan(0);
    }
  });
});
