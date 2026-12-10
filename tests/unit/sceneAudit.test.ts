import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { initRapier, PhysicsWorld } from '../../src/sim/physics/physicsWorld';
import { buildIslandField } from '../../src/sim/world/islands';
import { generateWorld } from '../../src/sim/world/worldGen';
import { WorldColliders } from '../../src/sim/world/worldPhysics';
import { deformUnitGeometry } from '../../src/client/render/views/islandView';
import { allRocks, RocksView } from '../../src/client/render/views/rockView';
import { auditSeed, checkIslandCollider, checkRocks, CHECK_IDS, PLANTABLE } from '../../scripts/scene-audit';

// Auditoría de escena (PLAN.md M5.6): las comprobaciones del script sobre la semilla 1 y defectos plantados.
describe('auditoría de escena (M5.6)', () => {
  it('la semilla 1 no tiene defectos en ninguna comprobación', async () => {
    const r = await auditSeed(1);
    expect(r.defects).toEqual([]);
    for (const c of CHECK_IDS) expect(r.counts[c], c).toBe(0);
    expect(r.palms).toBeGreaterThan(0);
    expect(r.rocks).toBeGreaterThan(0);
    expect(r.maxColliderErrM).toBeLessThanOrEqual(0.05);
  }, 60_000);

  it.each(PLANTABLE)('el defecto plantado %s hace que la auditoría falle', async (plant) => {
    const r = await auditSeed(1, plant);
    expect(r.defects.length, plant).toBeGreaterThan(0);
  }, 60_000);

  it('una palmera plantada a +2 m se detecta y el mensaje nombra la isla y la palmera', async () => {
    const r = await auditSeed(1, 'palm-float');
    const flota = r.defects.filter((d) => d.check === 'flota');
    expect(flota.length).toBeGreaterThan(0);
    expect(flota[0]!.message).toMatch(/^isla \d+ \((small|medium|large)\): palmera \d+ en .* flota: base/);
  }, 60_000);

  it('un colisor desalineado 0,2 m con la altura de la vegetación se detecta; el correcto no', async () => {
    await initRapier();
    const spec = generateWorld(1);
    const physics = new PhysicsWorld();
    new WorldColliders(physics, spec);
    physics.step();
    const isl = spec.islands[0]!;
    const field = buildIslandField(isl);
    // Puntos repartidos sobre el cuadrado de la isla (la altura de la vista es sampleIslandHeight de `field`).
    const probes = Array.from({ length: 50 }, (_, k) => ({
      x: field.x + ((k % 10) - 4.5) * (field.r / 5),
      z: field.z + (Math.floor(k / 10) - 2) * (field.r / 3),
      label: `muestra ${k}`,
    }));
    expect(checkIslandCollider(physics.world, isl, field, probes).findings).toEqual([]);
    const shifted = { ...field, heights: field.heights.map((h) => h + 0.2) };
    const bad = checkIslandCollider(physics.world, isl, shifted, probes);
    expect(bad.findings.length).toBeGreaterThan(0);
    expect(bad.findings[0]!.message).toMatch(/^isla \d+ \(/);
    physics.dispose();
  }, 60_000);

  it('la forma visual de las rocas cabe en el colisor (radio ≤ r, cima ≥ 0,9 r); los defectos plantados se detectan', async () => {
    await initRapier();
    const spec = generateWorld(1);
    const physics = new PhysicsWorld();
    new WorldColliders(physics, spec);
    physics.step();
    const rocks = allRocks(spec);
    // Vista de prueba con una sola geometría para todas las rocas (instancias en su sitio, escala r).
    const fakeView = (geo: THREE.BufferGeometry): RocksView => {
      const group = new THREE.Group();
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), rocks.length);
      const m = new THREE.Matrix4();
      rocks.forEach((r, i) => mesh.setMatrixAt(i, m.makeScale(r.r, r.r, r.r).setPosition(r.x, 0, r.z)));
      group.add(mesh);
      return { group } as unknown as RocksView;
    };
    const real = new RocksView(spec);
    expect(checkRocks(physics.world, rocks, real).findings).toEqual([]);

    // Deformación hacia fuera (+22 %): la silueta sale de la esfera del colisor.
    const outward = new THREE.IcosahedronGeometry(1, 2);
    deformUnitGeometry(outward, 101, 0.22, 1.6);
    const out = checkRocks(physics.world, rocks, fakeView(outward)).findings;
    expect(out.length).toBeGreaterThan(0);
    expect(out[0]!.message).toMatch(/radio visual .* supera el colisor/);

    // Aplastada (heightScale 0,7): la cima queda a 0,7 r, por debajo de 0,9 r.
    const squat = new THREE.IcosahedronGeometry(1, 2);
    squat.scale(1, 0.7, 1);
    const low = checkRocks(physics.world, rocks, fakeView(squat)).findings;
    expect(low.length).toBeGreaterThan(0);
    expect(low[0]!.message).toMatch(/cima visual .* por debajo de 0\.9 r/);
    physics.dispose();
  }, 60_000);
});
