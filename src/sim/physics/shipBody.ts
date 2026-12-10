// Cuerpo rígido dinámico del barco (PLAN.md §1.7, M2.2 y M2.3).
// Origen del cuerpo = quilla en la sección central (mismas coordenadas que SHIP_SHAPE).
// Masa y CoM vienen de TUNING; los colisores tienen densidad 0, así que solo cuenta la masa adicional.
// Cada tick, applyHydrodynamics() resetea fuerzas y aplica boyancia, amortiguación y arrastre (M2.3).

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TUNING } from '../../shared/tuning';
import type { ShipPose } from '../core/state';
import { SHIP_SHAPE, hullHalfWidthAt, keelHeightAt } from '../ship/shipShape';
import { computeHydrodynamics, type Vec3 } from './buoyancy';
import type { PhysicsWorld } from './physicsWorld';
import type { ShipControlForces } from '../ship/shipSystem';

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

/** Opciones de arranque: altura de la quilla (m, mundo) y escora inicial (rad, alrededor del eje de eslora). */
export interface ShipSpawnOptions {
  readonly keelYM?: number;
  readonly rollRad?: number;
}

/** Cuerpo dinámico del barco. */
export class ShipBody {
  readonly body: RAPIER.RigidBody;
  /** Masa adicional de carga (agua en bodega, kg). Se suma a massEmptyKg. */
  private extraMassKg = 0;

  private constructor(body: RAPIER.RigidBody) {
    this.body = body;
  }

  /** Crea el barco con la quilla a `keelYM` (por defecto spawnKeelY) y escora `rollRad`; rumbo +z. */
  static create(physics: PhysicsWorld, options: ShipSpawnOptions = {}): ShipBody {
    const S = TUNING.ship;
    const keelY = options.keelYM ?? S.spawnKeelY;
    const roll = options.rollRad ?? 0;
    const comY = SHIP_SHAPE.deckY - S.comBelowDeckM;
    const m = S.massEmptyKg;
    // Inercia principal: m k^2 por eje (cabeceo x, guiñada y, balanceo z). Marco local identidad.
    const inertia = {
      x: m * S.pitchRadiusM * S.pitchRadiusM,
      y: m * S.yawRadiusM * S.yawRadiusM,
      z: m * S.rollRadiusM * S.rollRadiusM,
    };
    const identity = { x: 0, y: 0, z: 0, w: 1 };
    // Giro de `roll` alrededor del eje z (eslora = z, así que es escora).
    const rotation = { x: 0, y: 0, z: Math.sin(roll / 2), w: Math.cos(roll / 2) };
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, keelY, 0)
      .setRotation(rotation)
      .setLinearDamping(0)
      .setAngularDamping(0)
      .setAdditionalMassProperties(m, { x: 0, y: comY, z: S.comZM }, inertia, identity);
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

  /** Añade carga (kg) en el centro de la bodega: sube la masa y baja el centro de masas (§1.7). */
  setExtraMassKg(kg: number): void {
    if (!(kg >= 0) || !Number.isFinite(kg)) throw new Error(`setExtraMassKg: masa no válida (${kg})`);
    this.extraMassKg = kg;
    const S = TUNING.ship;
    const m0 = S.massEmptyKg;
    const comEmpty = SHIP_SHAPE.deckY - S.comBelowDeckM;
    const holdCenterY = (SHIP_SHAPE.hold.floorY + SHIP_SHAPE.hold.topY) / 2;
    const total = m0 + kg;
    const com = (m0 * comEmpty + kg * holdCenterY) / total;
    const inertia = {
      x: m0 * S.pitchRadiusM * S.pitchRadiusM,
      y: m0 * S.yawRadiusM * S.yawRadiusM,
      z: m0 * S.rollRadiusM * S.rollRadiusM,
    };
    const identity = { x: 0, y: 0, z: 0, w: 1 };
    const comZ = (m0 * S.comZM) / total; // la carga va en z = 0 (centro de la bodega)
    this.body.setAdditionalMassProperties(total, { x: 0, y: com, z: comZ }, inertia, identity, true);
  }

  /** Masa total del cuerpo (kg): masa en vacío más carga. */
  massKg(): number {
    return TUNING.ship.massEmptyKg + this.extraMassKg;
  }

  /**
   * Resetea fuerzas y pares y aplica la hidrodinámica del tick. `waterY(x, z)` da la altura del agua.
   * Debe llamarse una vez por tick, antes de physics.step().
   */
  applyHydrodynamics(waterY: (x: number, z: number) => number): void {
    this.body.resetForces(true);
    this.body.resetTorques(true);
    const t = this.body.translation();
    const r = this.body.rotation();
    const lv = this.body.linvel();
    const av = this.body.angvel();
    const com = this.body.localCom();
    const out = computeHydrodynamics(
      {
        pos: { x: t.x, y: t.y, z: t.z },
        quat: { x: r.x, y: r.y, z: r.z, w: r.w },
        comLocal: { x: com.x, y: com.y, z: com.z },
        linvel: { x: lv.x, y: lv.y, z: lv.z },
        angvel: { x: av.x, y: av.y, z: av.z },
      },
      waterY,
    );
    for (const f of out.forces) {
      this.body.addForceAtPoint(toRapier(f.force), toRapier(f.point), true);
    }
    this.body.addTorque(toRapier(out.torque), true);
  }

  /**
   * Aplica las fuerzas de vela, timón y ancla del tick. Debe llamarse después de applyHydrodynamics
   * (que resetea fuerzas) y antes de physics.step().
   */
  applyControlForces(f: ShipControlForces): void {
    this.body.addForceAtPoint(toRapier(f.sail.force), toRapier(f.sail.point), true);
    this.body.addTorque(toRapier(f.torque), true);
    this.body.addForce({ x: f.anchor.x, y: 0, z: f.anchor.z }, true);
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

function toRapier(v: Vec3): { x: number; y: number; z: number } {
  return { x: v.x, y: v.y, z: v.z };
}
