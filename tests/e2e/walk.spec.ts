import { expect, test, type Page } from 'playwright/test';
import { TUNING } from '../../src/shared/tuning';
import { pause, state, step, waitReady } from './helpers/game';

// Primera persona (M4.3) con eventos reales de teclado y ratón. El avance de la sim es con __game.step
// (no depende de fps), salvo la medida de jitter, que se hace en vivo, frame a frame.

/** Pico de la segunda diferencia de la cámara (m). Con el defecto «pose del barco sin interpolar» da ~2,6e-4 m (ver NOTES.md). */
const JITTER_MAX_M = 1e-4;

type Quat = { x: number; y: number; z: number; w: number };
type Vec = { x: number; y: number; z: number };

/** Rota v por el cuaternión q (fórmula v' = q v q*). */
function rotate(q: Quat, v: Vec): Vec {
  const { x: qx, y: qy, z: qz, w: qw } = q;
  // t = 2 · (q.xyz × v); v' = v + w·t + q.xyz × t
  const tx = 2 * (qy * v.z - qz * v.y);
  const ty = 2 * (qz * v.x - qx * v.z);
  const tz = 2 * (qx * v.y - qy * v.x);
  return {
    x: v.x + qw * tx + (qy * tz - qz * ty),
    y: v.y + qw * ty + (qz * tx - qx * tz),
    z: v.z + qw * tz + (qx * ty - qy * tx),
  };
}

/** Inversa de rotate para cuaterniones unitarios: conjugado. */
function unrotate(q: Quat, v: Vec): Vec {
  return rotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, v);
}

function dot(a: Vec, b: Vec): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function len(a: Vec): number {
  return Math.hypot(a.x, a.y, a.z);
}

/** Pose de cámara y casco de un frame, leída del hook de render. */
interface RenderPose {
  frame: number;
  camera: { pos: [number, number, number]; quat: [number, number, number, number] };
  ship: { pos: [number, number, number]; quat: [number, number, number, number] };
}

function asQuat(a: [number, number, number, number]): Quat {
  return { x: a[0], y: a[1], z: a[2], w: a[3] };
}

function asVec(a: [number, number, number]): Vec {
  return { x: a[0], y: a[1], z: a[2] };
}

/** Posición de la cámara en el marco local del barco, desde una pose de render. */
function cameraInShipFrame(p: RenderPose): Vec {
  const ship = asQuat(p.ship.quat);
  const rel = { x: p.camera.pos[0] - p.ship.pos[0], y: p.camera.pos[1] - p.ship.pos[1], z: p.camera.pos[2] - p.ship.pos[2] };
  return unrotate(ship, rel);
}

/** Recibe el ratón de la página: `movementX` de cada evento de ratón mientras hay bloqueo. */
async function recordMouse(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __mouseX: number[]; __mouseY: number[] };
    w.__mouseX = [];
    w.__mouseY = [];
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement) {
        w.__mouseX.push(e.movementX);
        w.__mouseY.push(e.movementY);
      }
    });
  });
}

test.describe('primera persona (M4.3)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitReady(page);
    await pause(page);
  });

  test('W con teclado real mueve al jugador más de 3 m en 1 s de sim, hacia donde mira la cámara', async ({ page }) => {
    const before = (await state(page)).players[0]!.localPos;
    await page.keyboard.down('KeyW');
    await step(page, 60); // 60 ticks = 1 s de sim con la tecla pulsada
    await page.keyboard.up('KeyW');
    const after = (await state(page)).players[0]!.localPos;
    const moved = { x: after.x - before.x, y: after.y - before.y, z: after.z - before.z };
    const dist = Math.hypot(moved.x, moved.z);
    console.log(`andar: ${dist.toFixed(3)} m en 1 s de sim`);
    expect(dist, `desplazamiento ${dist.toFixed(3)} m en 1 s (objetivo > 3 m)`).toBeGreaterThan(3);

    // La marcha va hacia donde se mira: con el rumbo del barco, el paso de W cae en la dirección de la cámara.
    const pose = await page.evaluate(() => window.__game!.renderPose());
    const s = await state(page);
    const cam = asQuat(pose.camera.quat);
    const forwardWorld = rotate(cam, { x: 0, y: 0, z: -1 });
    const stepWorld = rotate(asQuat([s.ship!.quat.x, s.ship!.quat.y, s.ship!.quat.z, s.ship!.quat.w]), moved);
    const cos = dot(stepWorld, forwardWorld) / (len(stepWorld) * len(forwardWorld));
    console.log(`andar: coseno paso-mirada ${cos.toFixed(5)}`);
    expect(cos, `coseno entre el paso y la mirada ${cos.toFixed(4)} (objetivo > 0,99)`).toBeGreaterThan(0.99);
  });

  test('D lleva al jugador a la derecha de la cámara', async ({ page }) => {
    const before = (await state(page)).players[0]!.localPos;
    await page.keyboard.down('KeyD');
    await step(page, 30);
    await page.keyboard.up('KeyD');
    const s = await state(page);
    const after = s.players[0]!.localPos;
    const moved = { x: after.x - before.x, y: 0, z: after.z - before.z };
    expect(len(moved), 'D mueve al jugador').toBeGreaterThan(1);
    const pose = await page.evaluate(() => window.__game!.renderPose());
    const right = rotate(asQuat(pose.camera.quat), { x: 1, y: 0, z: 0 });
    const stepWorld = rotate(asQuat([s.ship!.quat.x, s.ship!.quat.y, s.ship!.quat.z, s.ship!.quat.w]), moved);
    const cos = dot(stepWorld, right) / (len(stepWorld) * len(right));
    expect(cos, `coseno entre el paso con D y la derecha de la cámara ${cos.toFixed(4)}`).toBeGreaterThan(0.99);
  });

  test('el ratón: cada movementX de la página llega a la sim, sin pérdidas (tolerancia 1e-6)', async ({ page }) => {
    // Bloqueo del puntero: click real sobre el canvas.
    const box = await page.locator('canvas#game').boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.waitForFunction(() => document.pointerLockElement !== null, undefined, { timeout: 5_000 });
    await recordMouse(page);

    const yaw0 = (await state(page)).players[0]!.yaw;
    const sens = TUNING.camera.mouseLookSensitivity;
    // Movimientos reales entre dos ticks (la sim está pausada, así que nada se consume hasta el step).
    for (const dx of [14, -3, 22, 7]) {
      await page.mouse.move(box!.x + box!.width / 2 + dx, box!.y + box!.height / 2);
    }
    await step(page, 1);
    const recorded = await page.evaluate(() => (window as unknown as { __mouseX: number[] }).__mouseX);
    expect(recorded.length, 'eventos de ratón recibidos').toBeGreaterThan(0);
    const sumX = recorded.reduce((a, b) => a + b, 0);
    const yaw1 = (await state(page)).players[0]!.yaw;
    // Yaw: mover a la derecha gira a la derecha, así que el yaw baja sum·sens.
    const dyaw = yaw1 - yaw0;
    console.log(`ratón: ${recorded.length} eventos, Σ movementX ${sumX}, Δyaw ${dyaw.toExponential(6)}, error ${Math.abs(dyaw - -sumX * sens).toExponential(3)}`);
    expect(Math.abs(dyaw - -sumX * sens), `Δyaw ${dyaw} vs -Σ·sens ${-sumX * sens}`).toBeLessThan(1e-6);
  });

  test('jitter de cámara con el barco navegando (viento 8 m/s) y el jugador quieto en cubierta', async ({ page }) => {
    await page.evaluate(() => {
      window.__game?.debugDirectControl(true);
      window.__game?.setWind(0, 8);
    });
    for (let i = 0; i < 4; i++) await page.keyboard.press('KeyR');
    // Vela al 100 % y 3600 ticks (60 s de sim) para llegar a régimen antes de medir.
    await step(page, 3600);
    const playerBefore = (await state(page)).players[0]!.localPos;
    await page.evaluate(() => window.__game?.resume());

    // Muestreo en vivo: un registro por frame de rAF distinto.
    const samples = await page.evaluate(
      async (wanted: number) => {
        const g = window.__game!;
        const out: unknown[] = [];
        let lastFrame = -1;
        const start = performance.now();
        await new Promise<void>((resolve) => {
          const tick = (): void => {
            const p = g.renderPose();
            if (p.frame !== lastFrame) {
              lastFrame = p.frame;
              out.push(p);
            }
            if (out.length >= wanted || performance.now() - start > 25_000) resolve();
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        return out;
      },
      240,
    );
    await page.evaluate(() => window.__game?.pause());
    const playerAfter = (await state(page)).players[0]!.localPos;
    const playerMovedM = len({
      x: playerAfter.x - playerBefore.x,
      y: playerAfter.y - playerBefore.y,
      z: playerAfter.z - playerBefore.z,
    });

    const poses = samples as RenderPose[];
    expect(poses.length, 'frames muestreados').toBeGreaterThan(30);
    const cam = poses.map(cameraInShipFrame);
    let maxD2 = 0;
    for (let k = 1; k + 1 < cam.length; k++) {
      const a = cam[k - 1]!;
      const b = cam[k]!;
      const c = cam[k + 1]!;
      const d2 = { x: c.x - 2 * b.x + a.x, y: c.y - 2 * b.y + a.y, z: c.z - 2 * b.z + a.z };
      maxD2 = Math.max(maxD2, len(d2));
    }
    const s = await state(page);
    const speed = s.controls?.speedMs ?? 0;
    console.log(
      `jitter: segunda diferencia pico ${maxD2.toExponential(3)} m sobre ${poses.length} frames; ` +
        `velocidad del barco ${speed.toFixed(2)} m/s; desplazamiento del jugador ${playerMovedM.toFixed(4)} m`,
    );
    expect(speed, `el barco navega (${speed.toFixed(2)} m/s)`).toBeGreaterThan(2);
    expect(playerMovedM, `el jugador queda quieto (${playerMovedM.toFixed(4)} m)`).toBeLessThan(0.05);
    expect(maxD2, `pico de segunda diferencia ${maxD2} m (objetivo ≤ 1e-4 m)`).toBeLessThanOrEqual(JITTER_MAX_M);
  });
});
