// Cuerpo rígido dinámico del barco (PLAN.md §1.7, M2.2).
// Origen del cuerpo = quilla en la sección central (mismas coordenadas que SHIP_SHAPE).
// Masa y CoM vienen de masa en vacío y centro de masa en TUNING; sin amortiguación
// (la dan boyancia y arrastre en M2.3). Colisores de densidad 0: solo cuenta la masa adicional.

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TUNING } from '../../shared/tuning';
import type { ShipPose } from '../core/state';
import { SHIP_SHAPE, hullHalfWidthAt, keelHeightAt } from '../ship/shipShape';
import type { PhysicsWorld } from './physicsWorld';

/** Número de tramos longitudinales, cada uno con un colisor convexo (proa, centro, popa). */
const HULL_SLABS = 3;
/** Muestras por tramo en altura y en eslora para generar los puntos de cada envolvente convexa (estructural). */
const SAMPLES_Y = 8;
const SAMPLES_Z = 6;

/** Puntos (x, y, z) del casco en el tramo [zFrom, zTo], en formato plano para Rapier. */
function slabPoints(zFrom: number, zTo: number): Float32Array {
  const pts: number[] = [];
  for (let j = 0; j <= SAMPLES_Z; j++) {
    const z = zFrom + (j * (zTo - zFrom)) / SAMPLES_Z;
    const yMin = keelHeightAt(z);
    const yMax = SHIP_SHAPE.deckY;
    for (let k = 0; k <= SAMPLES_Y; k++) {
      const y = yMin + (k * (yMax - yMin)) / SAMPLES_Y;
      const w = hullHalfWidthAt(y, z);
      pts.push(w, y, z, -w, y, z);
    }
  }
  return new Float32Array(pts);
}

/** Cuerpo dinámico del barco. */
export class ShipBody {
  readonly body: RAPIER.RigidBody;

  private constructor(body: RAPIER.RigidBody) {
    this.body = body;
  }

  /** Crea el barco en reposo, con la quilla a `spawnKeelY` y rumbo +z. */
  static create(physics: PhysicsWorld): ShipBody {
    const S = TUNING.ship;
    const comY = SHIP_SHAPE.deckY - S.comBelowDeckM;
    const m = S.massEmptyKg;
    // Inercia principal: m k^2 por eje (cabeceo x, guiñada y, balanceo z). Marco local identidad.
    const inertia = {
      x: m * S.pitchRadiusM * S.pitchRadiusM,
      y: m * S.yawRadiusM * S.yawRadiusM,
      z: m * S.rollRadiusM * S.rollRadiusM,
    };
    const identity = { x: 0, y: 0, z: 0, w: 1 };
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, S.spawnKeelY, 0)
      .setRotation(identity)
      .setLinearDamping(0)
      .setAngularDamping(0)
      .setAdditionalMassProperties(m, { x: 0, y: comY, z: 0 }, inertia, identity);
    const body = physics.world.createRigidBody(bodyDesc);

    const halfLen = S.lengthM / 2;
    const slabLen = S.lengthM / HULL_SLABS;
    for (let i = 0; i < HULL_SLABS; i++) {
      const zFrom = -halfLen + i * slabLen;
      const hull = RAPIER.ColliderDesc.convexHull(slabPoints(zFrom, zFrom + slabLen));
      if (!hull) throw new Error(`ShipBody: envolvente convexa degenerada en el tramo ${i}`);
      // Densidad 0: la masa es la adicional del cuerpo (evita sumar masa de colisores).
      physics.world.createCollider(hull.setDensity(0), body);
    }
    return new ShipBody(body);
  }

  /** Pose y velocidades actuales (en coordenadas del mundo). */
  pose(): ShipPose {
    const t = this.body.translation();
    const r = this.body.rotation();
    const lv = this.body.linvel();
    const av = this.body.angvel();
    return {
      pos: { x: t.x, y: t.y, z: t.z },
      quat: { x: r.x, y: r.y, z: r.z, w: r.w },
      linvel: { x: lv.x, y: lv.y, z: lv.z },
      angvel: { x: av.x, y: av.y, z: av.z },
    };
  }
}
