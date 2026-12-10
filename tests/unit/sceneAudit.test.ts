import { describe, expect, it } from 'vitest';
import { initRapier, PhysicsWorld } from '../../src/sim/physics/physicsWorld';
import { buildIslandField } from '../../src/sim/world/islands';
import { generateWorld } from '../../src/sim/world/worldGen';
import { WorldColliders } from '../../src/sim/world/worldPhysics';
import { auditSeed, checkIslandCollider, CHECK_IDS, PLANTABLE } from '../../scripts/scene-audit';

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
});
