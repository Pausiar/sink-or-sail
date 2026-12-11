// Restos de los golpes (astillas, huesos; PLAN.md §2.7, M8.3). Un pool acotado: más de `debrisMax` piezas expulsan a
// las más viejas. Cada resto vive `debrisLifeS` segundos, cae por la gravedad y se queda quieto al tocar el suelo.
// La aleatoriedad (cuántos, qué tipo, hacia dónde) sale del stream 'combat' que recibe por parámetro.
import { TUNING } from '../../shared/tuning';
import { DT } from '../core/clock';
import type { Rng } from '../core/rng';
import type { DebrisState, PlayerFrame } from '../core/state';

type Vec3 = { x: number; y: number; z: number };

/**
 * Suelta restos en `origin` (marco `frame`) por un golpe: entre `debrisPerHit.min` y `.max` piezas, cada una con una
 * velocidad aleatoria de hasta `debrisSpeedMs`. `nextId` da ids libres. Si el pool se llena, sale por la más antigua.
 */
export function spawnDebris(
  list: DebrisState[],
  rng: Rng,
  origin: Vec3,
  frame: PlayerFrame,
  nextId: () => number,
): void {
  const C = TUNING.combat;
  const n = rng.int(C.debrisPerHit.min, C.debrisPerHit.max);
  for (let i = 0; i < n; i++) {
    const kind = rng.pick(['splinter', 'bone'] as const);
    const a = rng.range(0, 2 * Math.PI);
    const sp = rng.range(0, C.debrisSpeedMs);
    const up = rng.range(0.5, 1.5) * C.debrisSpeedMs * 0.5;
    list.push({
      id: nextId(),
      kind,
      frame,
      pos: { ...origin },
      vel: { x: Math.sin(a) * sp, y: up, z: Math.cos(a) * sp },
      ageS: 0,
    });
  }
  while (list.length > C.debrisMax) list.shift();
}

/**
 * Suelta los huesos de un enemigo muerto (`bones` piezas, M9.3): un resto de tipo hueso cada una, con velocidad
 * aleatoria. Mismo pool y mismo límite que los restos de los golpes.
 */
export function spawnBones(list: DebrisState[], rng: Rng, origin: Vec3, frame: PlayerFrame, nextId: () => number, bones: number): void {
  const C = TUNING.combat;
  for (let i = 0; i < bones; i++) {
    const a = rng.range(0, 2 * Math.PI);
    const sp = rng.range(0, C.debrisSpeedMs);
    const up = rng.range(0.5, 1.5) * C.debrisSpeedMs * 0.5;
    list.push({ id: nextId(), kind: 'bone', frame, pos: { ...origin }, vel: { x: Math.sin(a) * sp, y: up, z: Math.cos(a) * sp }, ageS: 0 });
  }
  while (list.length > C.debrisMax) list.shift();
}

/**
 * Avanza los restos un paso `dt`: envejecen, caen por la gravedad y se quedan en `floorY` al tocarlo. Quita los que
 * cumplen `debrisLifeS`. Muta la lista en sitio.
 */
export function stepDebris(list: DebrisState[], floorOf: (frame: PlayerFrame) => number, dt: number = DT): void {
  const C = TUNING.combat;
  const g = TUNING.gravityY;
  for (let i = list.length - 1; i >= 0; i--) {
    const d = list[i];
    if (!d) continue;
    d.ageS += dt;
    if (d.ageS >= C.debrisLifeS) {
      list.splice(i, 1);
      continue;
    }
    const floorY = floorOf(d.frame);
    if (d.pos.y <= floorY && d.vel.y <= 0) {
      d.pos.y = floorY;
      d.vel = { x: 0, y: 0, z: 0 };
      continue;
    }
    d.vel.y += g * dt;
    d.pos.x += d.vel.x * dt;
    d.pos.y += d.vel.y * dt;
    d.pos.z += d.vel.z * dt;
  }
}
