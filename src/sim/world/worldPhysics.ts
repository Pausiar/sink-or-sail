// Colisores fijos del mundo por semilla (PLAN.md M5.3): rocas (esferas), muelle y escollera del puerto
// (cuboides) y las islas (heightfield de islands.ts). Se crean desde el WorldSpec al crear la Simulation.
// También traduce los contactos del casco con estos colisores a `ShipContactData` (sin daño: lo hará M6).

import * as RAPIER from '@dimforge/rapier3d-compat';
import { TUNING } from '../../shared/tuning';
import type { ContactKind, ShipContactData } from '../core/events';
import type { PhysicsWorld } from '../physics/physicsWorld';
import { buildIslandField, createIslandCollider } from './islands';
import type { WorldSpec } from './worldGen';

const WP = TUNING.worldPhysics;
const CONTACT_EVENTS = RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS;

/** Colisores fijos del mundo y registro de los colisores del barco para los eventos de contacto. */
export class WorldColliders {
  /** Tipo de objeto de cada colisor fijo, por handle. */
  private readonly kinds = new Map<number, ContactKind>();
  /** Handles de los colisores del barco (se registran con `registerShip`). */
  private readonly shipHandles = new Set<number>();

  /** Crea rocas, islas, muelle y escollera del mundo `spec` en el mundo físico. */
  constructor(
    private readonly physics: PhysicsWorld,
    spec: WorldSpec,
  ) {
    const world = physics.world;
    const centerY = WP.rockCenterYM;
    const rocks = spec.rockGroups.flatMap((g) => g.rocks).concat(spec.reef);
    for (const rock of rocks) {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(rock.x, centerY, rock.z));
      const c = world.createCollider(RAPIER.ColliderDesc.ball(rock.r).setActiveEvents(CONTACT_EVENTS), body);
      this.kinds.set(c.handle, 'rock');
    }
    for (const island of spec.islands) {
      const c = createIslandCollider(world, buildIslandField(island));
      c.setActiveEvents(CONTACT_EVENTS);
      this.kinds.set(c.handle, 'island');
    }
    const dock = WP.dock;
    const dockBody = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(spec.port.x, (dock.topYM + dock.bottomYM) / 2, spec.port.z),
    );
    const dockDesc = RAPIER.ColliderDesc.cuboid(
      dock.halfLengthM,
      (dock.topYM - dock.bottomYM) / 2,
      dock.halfWidthM,
    ).setActiveEvents(CONTACT_EVENTS);
    this.kinds.set(world.createCollider(dockDesc, dockBody).handle, 'dock');

    const bw = WP.breakwater;
    const bwBody = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(
        spec.port.x + bw.offsetXM,
        (bw.topYM + bw.bottomYM) / 2,
        spec.port.z,
      ),
    );
    const bwDesc = RAPIER.ColliderDesc.cuboid(
      bw.halfThicknessM,
      (bw.topYM - bw.bottomYM) / 2,
      bw.halfLengthM,
    ).setActiveEvents(CONTACT_EVENTS);
    this.kinds.set(world.createCollider(bwDesc, bwBody).handle, 'breakwater');
  }

  /** Activa los eventos de fuerza de contacto en todos los colisores del barco y los registra. */
  registerShip(ship: RAPIER.RigidBody): void {
    for (let i = 0; i < ship.numColliders(); i++) {
      const c = ship.collider(i);
      c.setActiveEvents(CONTACT_EVENTS);
      this.shipHandles.add(c.handle);
    }
  }

  /**
   * Contactos del barco con colisores fijos en el último paso físico. `pre` es el movimiento del barco ANTES
   * de ese paso (`shipMotion`), para que `relVelNormal` sea la velocidad de impacto y no la ya resuelta.
   * Los pares barco-barco o sin tipo conocido se ignoran. `normal` apunta hacia el barco (fuerza sobre él).
   */
  collectShipContacts(pre: ShipMotion): ShipContactData[] {
    const out: ShipContactData[] = [];
    const world = this.physics.world;
    for (const f of this.physics.drainContactForces()) {
      const first = this.shipHandles.has(f.handle1);
      const second = this.shipHandles.has(f.handle2);
      if (first === second) continue;
      const otherHandle = first ? f.handle2 : f.handle1;
      const kind = this.kinds.get(otherHandle);
      if (kind === undefined) continue;
      // Rapier da la dirección sobre el colisor 2 (desde el 1 hacia el 2): si el barco es el 1, se invierte.
      const sign = first ? -1 : 1;
      const normal = { x: sign * f.dir.x, y: sign * f.dir.y, z: sign * f.dir.z };
      const point = contactPoint(world, f.handle1, f.handle2) ?? pre.com;
      const v = velocityAtPointOf(pre, point);
      out.push({
        objectHandle: otherHandle,
        colliderKind: kind,
        point: { x: point.x, y: point.y, z: point.z },
        normal,
        forceN: f.forceN,
        relVelNormal: v.x * normal.x + v.y * normal.y + v.z * normal.z,
      });
    }
    return out;
  }
}

/** Movimiento del barco en un instante: velocidades lineal y angular y centro de masas, en mundo. */
export interface ShipMotion {
  readonly lin: Vec3;
  readonly ang: Vec3;
  readonly com: Vec3;
}

type Vec3 = { readonly x: number; readonly y: number; readonly z: number };

/** Lee el movimiento actual del cuerpo del barco (antes de un paso físico). */
export function shipMotion(body: RAPIER.RigidBody): ShipMotion {
  const lin = body.linvel();
  const ang = body.angvel();
  const com = body.worldCom();
  return {
    lin: { x: lin.x, y: lin.y, z: lin.z },
    ang: { x: ang.x, y: ang.y, z: ang.z },
    com: { x: com.x, y: com.y, z: com.z },
  };
}

/** Velocidad de un punto sólido del barco según el movimiento `m`: v + ω × (p − c). */
function velocityAtPointOf(m: ShipMotion, p: Vec3): Vec3 {
  const rx = p.x - m.com.x;
  const ry = p.y - m.com.y;
  const rz = p.z - m.com.z;
  const w = m.ang;
  return {
    x: m.lin.x + (w.y * rz - w.z * ry),
    y: m.lin.y + (w.z * rx - w.x * rz),
    z: m.lin.z + (w.x * ry - w.y * rx),
  };
}

/** Punto medio de los puntos de contacto solver del par (mundo), o null si no hay ninguno. */
function contactPoint(
  world: RAPIER.World,
  h1: number,
  h2: number,
): { x: number; y: number; z: number } | null {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let n = 0;
  world.contactPair(world.getCollider(h1), world.getCollider(h2), (manifold) => {
    for (let i = 0; i < manifold.numContacts(); i++) {
      const p = manifold.solverContactPoint(i);
      if (!p) continue;
      sx += p.x;
      sy += p.y;
      sz += p.z;
      n++;
    }
  });
  if (n === 0) return null;
  return { x: sx / n, y: sy / n, z: sz / n };
}
