/**
 * Capturas de referencia de un hito: `npm run capture -- --milestone M1`.
 * Construye con VITE_TEST=1, sirve `vite preview` en un puerto libre y guarda
 * captures/<hito>/<look>-<camera>.png (1280x720). Sale con código 1 si algo falla o si una
 * captura es de un solo color. El servidor se para siempre al terminar.
 * `--milestone M3` (M3.6, vela) usa escenas de viento e izado en vez de la malla look × cámara:
 * captures/M3/{beam-reach,head-to-wind,reefed,deck}.png. `--milestone M5` (M5.4) usa la semilla 1:
 * captures/M5/{start,island-medium,port,aerial,rock-near}.png. `--milestone M6` (M6.6) usa la semilla 1 y los hooks de
 * prueba para abrir agujeros y fijar el agua: captures/M6/{hole-outside,hole-inside,flood-40,patched}.png.
 * `--milestone M8` (M8.4): captures/M8/swing-{windup,impact,recover}.png, golpe del remo contra el saco.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { CHROMIUM_ARGS, chromiumExecutable } from '../tests/e2e/helpers/launch';
import * as THREE from 'three';
import { allRocks } from '../src/client/render/views/rockView';
import { SHIP_SHAPE } from '../src/sim/ship/shipShape';
import { generateWorld, type IslandSpec } from '../src/sim/world/worldGen';
import { TUNING } from '../src/shared/tuning';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOOKS = ['clear', 'overcast', 'storm', 'dusk'] as const;
const CAMERAS = ['ocean-low', 'ocean-high'] as const;
const SHOT_WIDTH = 1280;
const SHOT_HEIGHT = 720;
const STEP_TICKS = 30;
const READY_TIMEOUT_MS = 30_000;
const SERVER_TIMEOUT_MS = 30_000;
/** Escenas de objetos (M7.5): distancia de la cámara a la estantería (m), pieza resaltada y ranuras de la barra. */
const SHOWCASE_DIST_M = 6.5;
const SHOWCASE_HIGHLIGHT = 15; // la brea (negra): el brillo amarillo se ve sobre ella
const INVENTORY_ITEMS = ['oar', 'banana', 'rum', 'planks2', 'tar'] as const;
/** Escenas de la vela (M3.6). Viento de 8 m/s, como la polar de §2.3. */
const SAIL_WIND_MS = 8;
const SAIL_TICKS = 240;
/** Pulsaciones de R desde vela arriada: cada una sube un 25 % (TUNING.sail.hoistStep). */
interface SailScene {
  readonly name: string;
  /** Hacia donde sopla el viento (rad, sobre (x, z)). El barco mira a +z; estribor es +x. */
  readonly windDirRad: number;
  readonly raisePresses: number;
  readonly camera: 'ship-side' | 'ship-deck';
}
const SAIL_SCENES: readonly SailScene[] = [
  // Viento de través desde estribor (sopla hacia -x), vela al 100 %.
  { name: 'beam-reach', windDirRad: Math.PI, raisePresses: 4, camera: 'ship-side' },
  // Viento de proa (sopla hacia -z, viene de +z), vela al 100 %: gualdrapea.
  { name: 'head-to-wind', windDirRad: -Math.PI / 2, raisePresses: 4, camera: 'ship-side' },
  // Vela izada a la mitad: el 40 % pedido no es alcanzable con pasos de 25 %.
  { name: 'reefed', windDirRad: Math.PI, raisePresses: 2, camera: 'ship-side' },
  // Cubierta, desde popa, con la vela al 100 %.
  { name: 'deck', windDirRad: Math.PI, raisePresses: 4, camera: 'ship-deck' },
];

/** Escenas a pie (M4.6): cada una carga la página de nuevo; el jugador local se coloca en una pose (placePlayer). */
const HELM_TILLER_TICKS = 40;
const SWIM_TICKS = 20;
const HOLD_FLOOR_Y_M = SHIP_SHAPE.hold.floorY;
/** Mirada hacia babor del barco (−x): el casco queda delante del jugador que nada en estribor. */
const YAW_TOWARD_HULL = -Math.PI / 2;

/** Escenas del mundo (M5.4): semilla fija para que las capturas sean reproducibles. */
const WORLD_SEED = 1;
/** Distancia (m) de la cámara al borde de la isla mediana y altura de la cámara sobre ella (m). */
const ISLAND_SHOT_DIST_M = 150;
const ISLAND_SHOT_HEIGHT_M = 40;
/** Altura (m) de la cámara aérea: con el campo de 75° abarca el disco de 3000 m. */
const AERIAL_HEIGHT_M = 4600;

/** Lee `--milestone <id>` (p. ej. M1) de los argumentos. */
function parseMilestone(argv: readonly string[]): string {
  const i = argv.indexOf('--milestone');
  const value = i >= 0 ? argv[i + 1] : undefined;
  if (!value || !/^M\d+$/.test(value)) {
    throw new Error('uso: npm run capture -- --milestone M1');
  }
  return value;
}

/** Puerto TCP libre elegido por el sistema. */
function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.on('error', rej);
    srv.listen(0, () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        rej(new Error('no se pudo reservar un puerto'));
        return;
      }
      const port = addr.port;
      srv.close(() => res(port));
    });
  });
}

/** Espera a que el servidor responda 200 en la URL dada. */
async function waitHttp(url: string): Promise<void> {
  const deadline = Date.now() + SERVER_TIMEOUT_MS;
  for (;;) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // Todavía no escucha.
    }
    if (Date.now() > deadline) throw new Error(`vite preview no respondió en ${SERVER_TIMEOUT_MS} ms`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** true si todos los píxeles de la captura tienen el mismo color. */
async function isSingleColor(probe: Page, file: string): Promise<boolean> {
  const b64 = readFileSync(file).toString('base64');
  return probe.evaluate(async (data) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('sin contexto 2d');
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 4; i < px.length; i += 4) {
      if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) return false;
    }
    return true;
  }, b64);
}

/** Registra errores de página y de consola en `failures`. */
function watchPage(page: Page, failures: string[]): void {
  page.on('pageerror', (e) => failures.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') failures.push(`console.error: ${m.text()}`);
  });
}

/** Malla look × cámara de los hitos M1 y M2. */
async function captureLookGrid(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
  const probe = await browser.newPage();
  watchPage(page, failures);

  await page.goto(baseUrl);
  await page.waitForFunction(() => window.__game?.ready === true, undefined, {
    timeout: READY_TIMEOUT_MS,
    polling: 100,
  });

  for (const look of LOOKS) {
    for (const camera of CAMERAS) {
      const name = `${look}-${camera}`;
      await page.evaluate(
        ([l, c, n]) => {
          const g = window.__game;
          if (!g) throw new Error('window.__game no existe');
          g.pause();
          g.look(l);
          g.camera(c);
          g.step(n);
        },
        [look, camera, STEP_TICKS] as const,
      );
      const file = resolve(outDir, `${name}.png`);
      await page.screenshot({ path: file });
      const single = await isSingleColor(probe, file);
      console.log(`${name}: ${file}${single ? ' (UN SOLO COLOR)' : ''}`);
      if (single) failures.push(`captura de un solo color: ${name}`);
    }
  }
  await page.close();
  await probe.close();
}

/** Escenas de la vela (M3.6). Cada escena carga la página de nuevo: vela arriada y sin viento previo. */
async function captureSailScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  for (const scene of SAIL_SCENES) {
    const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
    watchPage(page, failures);
    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, {
      timeout: READY_TIMEOUT_MS,
      polling: 100,
    });
    await page.evaluate(
      ([dir, speed, camera]) => {
        const g = window.__game;
        if (!g) throw new Error('window.__game no existe');
        g.pause();
        g.setWind(dir, speed);
        g.camera(camera);
        // Las escenas de vela izan con R sin puesto: necesitan el modo de depuración (PLAN.md M4.4).
        g.debugDirectControl(true);
      },
      [scene.windDirRad, SAIL_WIND_MS, scene.camera] as const,
    );
    // Las teclas de izado se consumen una por tick de sim; el step siguiente las aplica todas.
    for (let i = 0; i < scene.raisePresses; i++) await page.keyboard.press('KeyR');
    await page.evaluate((n) => window.__game?.step(n), SAIL_TICKS);
    const file = resolve(outDir, `${scene.name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    console.log(`${scene.name}: ${file}${single ? ' (UN SOLO COLOR)' : ''}`);
    if (single) failures.push(`captura de un solo color: ${scene.name}`);
    await page.close();
  }
  await probe.close();
}

/** Escenas de manos y mira (M4.6): captures/M4/{deck,helm,hold,swim}.png. Entrada real (teclas) donde se puede. */
async function captureHandScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  const shot = async (name: string, page: Page): Promise<void> => {
    const file = resolve(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    console.log(`${name}: ${file}${single ? ' (UN SOLO COLOR)' : ''}`);
    if (single) failures.push(`captura de un solo color: ${name}`);
  };
  const open = async (): Promise<Page> => {
    const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
    watchPage(page, failures);
    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, {
      timeout: READY_TIMEOUT_MS,
      polling: 100,
    });
    await page.evaluate(() => window.__game?.pause());
    return page;
  };
  const place = async (page: Page, pose: Parameters<NonNullable<Window['__game']>['placePlayer']>[0]): Promise<void> => {
    await page.evaluate((p) => window.__game?.placePlayer(p), pose);
  };
  const deckY = SHIP_SHAPE.deckY;

  // Cubierta: en el spawn, mirando a proa, con la vela izada al 100 %.
  {
    const page = await open();
    await page.evaluate(
      ([dir, speed]) => {
        window.__game?.setWind(dir, speed);
        window.__game?.debugDirectControl(true);
      },
      [Math.PI, 8] as const,
    );
    for (let i = 0; i < 4; i++) await page.keyboard.press('KeyR');
    await page.evaluate((n) => window.__game?.step(n), 240);
    await page.evaluate(() => window.__game?.debugDirectControl(false));
    await shot('deck', page);
    await page.close();
  }

  // Timón: plantado frente a la caña, mirando a popa, E para ocuparlo y D para girar la rueda.
  {
    const page = await open();
    const helm = SHIP_SHAPE.rudder;
    await place(page, {
      frame: 'deck',
      feet: { x: 0, y: deckY, z: helm.z + TUNING.interaction.standOffsetM },
      yaw: Math.PI,
      // Mirando a la caña: las manos van a unos 40 ° bajo el eje de la vista, así que la cámara baja unos 35 °.
      pitch: -0.6,
    });
    await page.keyboard.press('KeyE');
    await page.evaluate((n) => window.__game?.step(n), 2);
    await page.keyboard.down('KeyD');
    await page.evaluate((n) => window.__game?.step(n), HELM_TILLER_TICKS);
    await page.keyboard.up('KeyD');
    await page.evaluate((n) => window.__game?.step(n), 2);
    await shot('helm', page);
    await page.close();
  }

  // Bodega: en el suelo, a proa de la escalera, mirando a popa hacia ella.
  {
    const page = await open();
    // Más a proa que la escalera (sube hacia popa), mirando a popa hacia ella.
    await place(page, { frame: 'deck', feet: { x: 0, y: HOLD_FLOOR_Y_M, z: 1.0 }, yaw: Math.PI, pitch: 0.05 });
    await page.evaluate((n) => window.__game?.step(n), 2);
    await shot('hold', page);
    await page.close();
  }

  // Nado: en el agua junto al costado de estribor, mirando al casco, brazadas en curso.
  {
    const page = await open();
    await place(page, {
      frame: 'world',
      feet: { x: 4.0, y: -1.0, z: 0 },
      yaw: YAW_TOWARD_HULL,
      pitch: -0.05,
    });
    await page.keyboard.down('KeyW');
    await page.evaluate((n) => window.__game?.step(n), SWIM_TICKS);
    await page.keyboard.up('KeyW');
    await page.evaluate((n) => window.__game?.step(n), 2);
    await shot('swim', page);
    await page.close();
  }
  await probe.close();
}

/**
 * Escenas del mundo (M5.4, roca de cerca en M5.6): captures/M5/{start,island-medium,port,aerial,rock-near}.png.
 * Semilla fija por ?seed=.
 * Coordenadas de la sim (la vista no se desplaza). Imprime las llamadas de dibujo y el tiempo de render (perf()).
 */
async function captureWorldScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const world = generateWorld(WORLD_SEED);
  const probe = await browser.newPage();
  const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
  watchPage(page, failures);
  await page.goto(`${baseUrl}?seed=${WORLD_SEED}`);
  await page.waitForFunction(() => window.__game?.ready === true, undefined, {
    timeout: READY_TIMEOUT_MS,
    polling: 100,
  });
  const shot = async (name: string): Promise<void> => {
    const file = resolve(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    const perf = await page.evaluate(() => window.__game?.perf());
    console.log(`${name}: ${file}${single ? ' (UN SOLO COLOR)' : ''} drawCalls=${perf?.drawCalls ?? 'n/a'} renderMs=${perf?.renderMs.toFixed(2) ?? 'n/a'}`);
    if (single) failures.push(`captura de un solo color: ${name}`);
  };
  const look = async (pos: [number, number, number], target: [number, number, number], noFog: boolean): Promise<void> => {
    await page.evaluate(
      ([p, t, f, n]) => {
        const g = window.__game;
        if (!g) throw new Error('window.__game no existe');
        g.pause();
        g.lookFrom({ x: p[0], y: p[1], z: p[2] }, { x: t[0], y: t[1], z: t[2] }, f);
        g.step(n);
      },
      [pos, target, noFog, STEP_TICKS] as const,
    );
  };

  // Salida: el barco está en world.start con la proa al puerto. Cámara a popa, elevada, mirando al puerto.
  const toPortX = world.port.x - world.start.x;
  const toPortZ = world.port.z - world.start.z;
  const toPortLen = Math.hypot(toPortX, toPortZ);
  const dirX = toPortX / toPortLen;
  const dirZ = toPortZ / toPortLen;
  await look(
    [world.start.x - dirX * 30, 12, world.start.z - dirZ * 30],
    [world.start.x + dirX * 1000, 0, world.start.z + dirZ * 1000],
    false,
  );
  await shot('start');

  // Isla mediana más cercana a la salida: cámara a ISLAND_SHOT_DIST_M del borde, en la dirección de la salida.
  const medium = world.islands
    .filter((i: IslandSpec) => i.size === 'medium')
    .sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
  if (!medium) throw new Error('la semilla no tiene isla mediana');
  const cx = medium.x;
  const cz = medium.z;
  const dsx = world.start.x - cx;
  const dsz = world.start.z - cz;
  const ux = dsx / Math.hypot(dsx, dsz);
  const uz = dsz / Math.hypot(dsx, dsz);
  const d = medium.r + ISLAND_SHOT_DIST_M;
  await look([cx + ux * d, ISLAND_SHOT_HEIGHT_M, cz + uz * d], [cx, 4, cz], false);
  await shot('island-medium');

  // Puerto: desde el mar, al sur del muelle, con el muelle, las casetas y el faro (extremo de la escollera) a la vista.
  const px = world.port.x;
  const pz = world.port.z;
  await look([px - 14, 12, pz - 70], [px + 22, 4, pz - 15], false);
  await shot('port');

  // Aérea: disco de 3000 m centrado en el origen de la sim, sin niebla para ver las 14 islas.
  await look([0, AERIAL_HEIGHT_M, 0], [0, 0, 0], true);
  await shot('aerial');

  // Roca más cercana a la salida: cámara a 30 m de su centro, 2 m sobre el mar, sin niebla (forma frente al colisor).
  const rock = allRocks(world).sort(
    (a, b) => Math.hypot(a.x - world.start.x, a.z - world.start.z) - Math.hypot(b.x - world.start.x, b.z - world.start.z),
  )[0];
  if (!rock) throw new Error('la semilla no tiene rocas');
  const rdx = world.start.x - rock.x;
  const rdz = world.start.z - rock.z;
  const rLen = Math.hypot(rdx, rdz);
  await look([rock.x + (rdx / rLen) * 30, 2, rock.z + (rdz / rLen) * 30], [rock.x, 0.5 * rock.r, rock.z], true);
  await shot('rock-near');

  await page.close();
  await probe.close();
}

/**
 * Golpe contra el saco (M8.4): captures/M8/{swing-windup,swing-active,swing-impact,swing-recover}.png. Remo en la mano,
 * de pie frente al saco a 2,0 m. Los pasos son de un tick de sim; el impacto es el tick en que `fx().hits` sube.
 */
async function captureCombatScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
  watchPage(page, failures);
  await page.goto(baseUrl);
  await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: READY_TIMEOUT_MS, polling: 100 });
  await page.evaluate(
    (deckY: number) => {
      const g = window.__game;
      if (!g) throw new Error('window.__game no existe');
      g.pause();
      g.giveItems(['oar']);
      g.placePlayer({ frame: 'deck', feet: { x: -1.3, y: deckY, z: 1.0 }, yaw: Math.PI, pitch: 0 });
      g.step(2);
      g.events();
    },
    SHIP_SHAPE.deckY,
  );
  const shot = async (name: string): Promise<void> => {
    const file = resolve(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    const calls = await page.evaluate(() => window.__game?.perf().drawCalls ?? -1);
    console.log(`${name}: ${file} (draw calls ${calls})${single ? ' (UN SOLO COLOR)' : ''}`);
    if (single) failures.push(`captura de un solo color: ${name}`);
  };
  // Pulsación de un tick (flanco) y windup: el remo va hacia atrás. Después, un tick cada vez hasta el impacto (que es
  // el primer tick de la ventana activa: su muestra del barrido cae al inicio de la ventana).
  await page.evaluate(() => {
    window.__game?.primary(true);
    window.__game?.step(1);
    window.__game?.primary(false);
  });
  const windupTicks = Math.round(0.9 * 60 * 0.45);
  await page.evaluate((n: number) => window.__game?.step(n), windupTicks - 3);
  await shot('swing-windup');
  let hit = false;
  for (let i = 0; i < 40 && !hit; i++) {
    const before = await page.evaluate(() => window.__game?.fx().hits ?? 0);
    await page.evaluate(() => window.__game?.step(1));
    const after = await page.evaluate(() => window.__game?.fx().hits ?? 0);
    if (after > before) {
      hit = true;
      await shot('swing-impact');
    }
  }
  if (!hit) failures.push('el golpe no acertó al saco en la captura');
  await page.evaluate(() => window.__game?.step(12));
  await shot('swing-recover');
  await page.close();
  await probe.close();
}

/** Escenas de objetos (M7.5): captures/M7/{showcase,inventory}.png. Estantería de muestra y barra de ranuras. */
async function captureItemScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  const open = async (): Promise<Page> => {
    const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
    watchPage(page, failures);
    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: READY_TIMEOUT_MS, polling: 100 });
    return page;
  };
  const shot = async (page: Page, name: string): Promise<void> => {
    const file = resolve(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    console.log(`${name}: ${file}${single ? ' (UN SOLO COLOR)' : ''}`);
    if (single) failures.push(`captura de un solo color: ${name}`);
  };

  // Estantería con todos los objetos, sin niebla, y una pieza resaltada (contorno).
  const showcase = await open();
  const info = await showcase.evaluate(
    ([n, dist]) => {
      const g = window.__game;
      if (!g) throw new Error('window.__game no existe');
      g.pause();
      const r = g.spawnShowcase();
      g.highlightShowcase(n);
      const c = r.center;
      g.lookFrom({ x: c.x, y: c.y + 0.5, z: c.z - dist }, { x: c.x, y: c.y, z: c.z }, true);
      g.step(30);
      return r;
    },
    [SHOWCASE_HIGHLIGHT, SHOWCASE_DIST_M] as const,
  );
  console.log(`showcase: ${info.count} piezas`);
  if (info.count < 2) failures.push(`estantería con ${info.count} piezas`);
  await shot(showcase, 'showcase');
  await showcase.close();

  // Barra de ranuras en primera persona, con cinco objetos de tipos distintos.
  const hud = await open();
  await hud.evaluate(
    (ids) => {
      const g = window.__game;
      if (!g) throw new Error('window.__game no existe');
      g.pause();
      g.giveItems(ids);
      g.step(30);
    },
    [...INVENTORY_ITEMS] as string[],
  );
  await shot(hud, 'inventory');
  await hud.close();
  await probe.close();
}

/** Escenas de casco (M6.6): semilla 1, barco en la salida. Agujeros, parche y agua con los hooks de prueba. */
const HULL_SEED = 1;
/** Frames de rAF a esperar tras preparar la escena: los chorros y la espuma se integran con el reloj de render. */
const HULL_SETTLE_FRAMES = 25;
/** Escena de casco: estado a preparar con los hooks y cámara en coordenadas locales del barco (m; x = babor/estribor, y = arriba, z = proa). */
interface HullScene {
  readonly name: string;
  readonly url: string;
  readonly holes: readonly { slotId: number; size: 'small' | 'medium' | 'large' }[];
  readonly floodL?: number;
  readonly patched?: readonly number[];
  readonly eyeLocal: readonly [number, number, number];
  readonly targetLocal: readonly [number, number, number];
}
interface ShipSnap {
  readonly pos: { x: number; y: number; z: number };
  readonly quat: { x: number; y: number; z: number; w: number };
}

/** Pasa un punto de coordenadas locales del barco a mundo, con la pose del último tick de la sim. */
function localToWorld(pose: ShipSnap, l: readonly [number, number, number]): { x: number; y: number; z: number } {
  const q = new THREE.Quaternion(pose.quat.x, pose.quat.y, pose.quat.z, pose.quat.w);
  const v = new THREE.Vector3(l[0], l[1], l[2]).applyQuaternion(q);
  return { x: v.x + pose.pos.x, y: v.y + pose.pos.y, z: v.z + pose.pos.z };
}

/**
 * Escenas de casco (M6.6): captures/M6/{hole-outside,hole-inside,flood-40,patched}.png.
 * Cada escena recarga la página (estado limpio), prepara la sim con los hooks, espera frames para que
 * los chorros se llenen y coloca la cámara con la pose real del barco.
 */
async function captureHullScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  const scenes: readonly HullScene[] = [
    {
      // Agujero mediano por fuera (ranura 9, sobre la flotación) y chorro de espuma en el costado (ranura 3, bajo ella).
      name: 'hole-outside',
      url: `${baseUrl}?seed=${HULL_SEED}`,
      holes: [
        { slotId: 9, size: 'medium' },
        { slotId: 3, size: 'medium' },
      ],
      eyeLocal: [-6.4, 2.4, -3.4],
      targetLocal: [-1.6, 1.7, -1.2],
    },
    {
      // Desde la bodega, con el chorro de la ranura bajo la flotación (3) entrando por el casco.
      name: 'hole-inside',
      url: `${baseUrl}?seed=${HULL_SEED}`,
      holes: [
        { slotId: 3, size: 'medium' },
        { slotId: 4, size: 'medium' },
      ],
      // Entre el banco (z 2,5) y la escalera de la escotilla (z -2): la línea de visión queda libre.
      eyeLocal: [0.9, 2.1, 1.1],
      targetLocal: [-0.2, 1.3, -0.8],
    },
    {
      // Bodega con 2400 L (40 %) y el barco escorado 10 grados: el agua debe seguir la escora.
      name: 'flood-40',
      url: `${baseUrl}?seed=${HULL_SEED}&roll=10`,
      holes: [],
      floodL: 2400,
      eyeLocal: [1.2, 2.4, -2.6],
      targetLocal: [-0.4, 1.6, 0.4],
    },
    {
      // Agujero mediano por fuera con sus dos tablas en cruz.
      name: 'patched',
      url: `${baseUrl}?seed=${HULL_SEED}`,
      holes: [{ slotId: 9, size: 'medium' }],
      patched: [9],
      eyeLocal: [-5.2, 2.6, -2.6],
      targetLocal: [-2.0, 2.2, -1.4],
    },
  ];

  for (const scene of scenes) {
    const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
    watchPage(page, failures);
    await page.goto(scene.url);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: READY_TIMEOUT_MS, polling: 100 });
    await page.evaluate(
      (sc) => {
        const g = window.__game;
        if (!g) throw new Error('window.__game no existe');
        g.pause();
        g.openHoles(sc.holes);
        if (sc.floodL !== undefined) g.setFloodL(sc.floodL);
        if (sc.patched) g.setPatched(sc.patched);
        g.step(sc.steps);
      },
      { holes: scene.holes, floodL: scene.floodL, patched: scene.patched, steps: STEP_TICKS },
    );
    // Espera de frames reales: los chorros y la espuma se integran con el reloj de render, no con los ticks.
    const target = (await page.evaluate(() => window.__game?.perf().frames ?? 0)) + HULL_SETTLE_FRAMES;
    await page.waitForFunction((t) => (window.__game?.perf().frames ?? 0) >= t, target, { timeout: READY_TIMEOUT_MS, polling: 100 });
    const pose = await page.evaluate(() => (window.__game?.state() as { ship: ShipSnap | null } | undefined)?.ship ?? null);
    if (!pose) throw new Error(`captureHullScenes: sin pose del barco en ${scene.name}`);
    const eye = localToWorld(pose, scene.eyeLocal);
    const tgt = localToWorld(pose, scene.targetLocal);
    await page.evaluate(
      ([e, t]) => {
        const g = window.__game;
        if (!g) throw new Error('window.__game no existe');
        g.lookFrom(e, t, false);
        g.step(1);
      },
      [eye, tgt] as const,
    );
    const file = resolve(outDir, `${scene.name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    const perf = await page.evaluate(() => window.__game?.perf());
    // Escora del casco (ángulo de la quilla respecto a la vertical) para comparar con el agua de la bodega.
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(pose.quat.x, pose.quat.y, pose.quat.z, pose.quat.w));
    const tiltDeg = (Math.acos(Math.min(1, Math.max(-1, up.y))) * 180) / Math.PI;
    console.log(`${scene.name}: ${file}${single ? ' (UN SOLO COLOR)' : ''} drawCalls=${perf?.drawCalls ?? 'n/a'} renderMs=${perf?.renderMs.toFixed(2) ?? 'n/a'} inclinacion=${tiltDeg.toFixed(1)}deg`);
    if (single) failures.push(`captura de un solo color: ${scene.name}`);
    await page.close();
  }
  await probe.close();
}

/**
 * Espejo y cosméticos (PLAN.md M11.3), semilla 1: captures/M11/{mirror-1,mirror-2,mirror-3,hands-sleeves}.png. El jugador
 * está en la bodega frente al espejo con el selector abierto (E real); cada cosmético va con su ranura (1 cabeza,
 * 2 cara, 3 manos). hands-sleeves mira hacia el casco con mangas a rayas, sin espejo.
 */
async function captureMirrorScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  const { SHIP_SHAPE } = await import('../src/sim/ship/shipShape');
  const combos: { name: string; yaw: number; items: { id: string; slot: number }[] }[] = [
    { name: 'mirror-1', yaw: Math.PI, items: [{ id: 'chickenHat', slot: 0 }] },
    {
      name: 'mirror-2',
      yaw: Math.PI,
      items: [
        { id: 'tricorn', slot: 0 },
        { id: 'eyePatch', slot: 1 },
      ],
    },
    {
      name: 'mirror-3',
      yaw: Math.PI,
      items: [
        { id: 'woolHat', slot: 0 },
        { id: 'fakeBeard', slot: 1 },
        { id: 'kitchenGloves', slot: 2 },
      ],
    },
    { name: 'hands-sleeves', yaw: 0, items: [{ id: 'stripedSleeves', slot: 2 }] },
  ];
  for (const c of combos) {
    const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
    watchPage(page, failures);
    await page.goto(`${baseUrl}?seed=1`);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: READY_TIMEOUT_MS, polling: 100 });
    await page.evaluate(() => window.__game?.pause());
    await page.evaluate(
      ([y, yaw]: readonly [number, number]) => {
        const g = window.__game!;
        g.placePlayer({ frame: 'deck', feet: { x: 0, y, z: -3.8 }, yaw, pitch: 0 });
        g.step(2);
        g.events();
      },
      [SHIP_SHAPE.hold.floorY, c.yaw] as const,
    );
    // Selector abierto con E de nivel durante un paso (el espejo lo abre solo si el jugador está delante).
    if (c.name !== 'hands-sleeves') {
      await page.keyboard.down('KeyE');
      await page.evaluate(() => window.__game?.step(1));
      await page.keyboard.up('KeyE');
    }
    for (const it of c.items) {
      await page.evaluate((id: string) => window.__game?.giveItems([id]), it.id);
      if (c.name !== 'hands-sleeves') {
        await page.evaluate((slot: number) => {
          window.__game?.cosmeticSlot(slot);
          window.__game?.step(2);
        }, it.slot);
      }
    }
    await page.evaluate(() => window.__game?.step(2));
    const file = resolve(outDir, `${c.name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    const calls = await page.evaluate(() => window.__game?.perf().drawCalls ?? -1);
    const mirror = await page.evaluate(() => window.__game?.mirrorState());
    console.log(`${c.name}: ${file} (draw calls ${calls}) espejo ${JSON.stringify(mirror)}${single ? ' (UN SOLO COLOR)' : ''}`);
    if (single) failures.push(`captura de un solo color: ${c.name}`);
    await page.close();
  }
  await probe.close();
}

/**
 * Farol de proa en tormenta (con y sin farol, mismo instante) y catalejo en la brújula (con y sin catalejo).
 * captures/M11/{storm-lantern-off,storm-lantern-on,compass-no-spyglass,compass-spyglass}.png.
 */
async function captureLanternAndSpyglass(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  const { SHIP_SHAPE } = await import('../src/sim/ship/shipShape');
  const world = generateWorld(1);
  const countMarks = (page: Page) =>
    page.evaluate(
      () => [...document.querySelectorAll('[data-testid="compass-island"]')].filter((e) => (e as HTMLElement).style.display !== 'none').length,
    );
  const openGame = async (): Promise<Page> => {
    const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
    watchPage(page, failures);
    await page.goto(`${baseUrl}?seed=1`);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: READY_TIMEOUT_MS, polling: 100 });
    await page.evaluate(() => window.__game?.pause());
    return page;
  };
  const shotOf = async (page: Page, name: string): Promise<void> => {
    const file = resolve(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    console.log(`${name}: ${file}${single ? ' (UN SOLO COLOR)' : ''}`);
    if (single) failures.push(`captura de un solo color: ${name}`);
  };

  // Farol: cubierta a proa, mirando al mar (pitch hacia abajo), en tormenta (445-600 s).
  for (const lantern of [false, true]) {
    const page = await openGame();
    await page.evaluate(
      ([deckY, z]: readonly [number, number]) => {
        const g = window.__game!;
        g.setTime(500);
        g.placePlayer({ frame: 'deck', feet: { x: 0, y: deckY, z }, yaw: 0, pitch: -0.35 });
        g.step(2);
      },
      [SHIP_SHAPE.deckY, TUNING.ship.lengthM / 2 - 1.5] as const,
    );
    if (lantern) {
      await page.evaluate(() => {
        window.__game!.installUpgrade('bowLantern');
        window.__game!.step(2);
      });
    }
    await shotOf(page, lantern ? 'storm-lantern-on' : 'storm-lantern-off');
    await page.close();
  }

  // Catalejo: marcas de islas en la brújula, sin y con el catalejo instalado (mismo barco, mismo instante).
  const page = await openGame();
  await page.evaluate(() => window.__game?.step(2));
  const before = await countMarks(page);
  await shotOf(page, 'compass-no-spyglass');
  await page.evaluate(() => {
    window.__game!.installUpgrade('spyglass');
    window.__game!.step(2);
  });
  const after = await countMarks(page);
  await shotOf(page, 'compass-spyglass');
  console.log(`compass marcas de isla: sin catalejo ${before}, con catalejo ${after} (islas en el mundo: ${world.islands.length})`);
  if (after <= before) failures.push(`el catalejo no añade marcas en la brújula (${before} -> ${after})`);
  await page.close();
  await probe.close();
}

/** Escenas de audio grabadas en captures/M12 (30 s cada una). */
const AUDIO_RECORDINGS: ReadonlyArray<{ name: string; seed: number; holes: boolean; setTimeS: number }> = [
  // Tormenta y kraken con 12 agujeros (misma escena que la medida de -1 dBFS).
  { name: 'ambiente.webm', seed: 2, holes: false, setTimeS: 800 },
  { name: 'sfx.webm', seed: 2, holes: true, setTimeS: 800 },
  // Calma: sin tormenta ni kraken (semilla 1, antes de la tormenta).
  { name: 'musica-calma.webm', seed: 1, holes: false, setTimeS: 100 },
  // Capa 3: kraken presente, sin tormenta (semilla 1).
  { name: 'musica-kraken.webm', seed: 1, holes: false, setTimeS: 745 },
];

/**
 * Grabaciones de 30 s del máster para escucha humana en captures/M12.
 * Pendiente de escucha humana: esto no dice que suene bien. Se guardan también las medidas del audio.
 */
async function captureAudioRecordings(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const holes = Array.from({ length: 12 }, (_, i) => ({ slotId: i, size: (['small', 'medium', 'large'] as const)[i % 3]! }));
  for (const rec of AUDIO_RECORDINGS) {
    const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
    watchPage(page, failures);
    await page.goto(`${baseUrl}?seed=${rec.seed}`);
    await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: READY_TIMEOUT_MS, polling: 100 });
    await page.locator('#game').click();
    await page.waitForFunction(() => window.__game?.audio()?.state === 'running', undefined, { timeout: 10_000, polling: 100 });
    await page.evaluate(
      ({ holes, withHoles, t }) => {
        if (withHoles) window.__game!.openHoles(holes);
        window.__game!.setTime(t);
      },
      { holes, withHoles: rec.holes, t: rec.setTimeS },
    );
    await page.waitForTimeout(1000);
    const b64 = await page.evaluate(() => window.__game!.audioRecord(30));
    const file = resolve(outDir, rec.name);
    writeFileSync(file, Buffer.from(b64, 'base64'));
    const stats = await page.evaluate(() => window.__game!.audio());
    console.log(`audio: ${file} (30 s, master ${JSON.stringify(stats?.peak.master)} pico lineal, nodos ${stats?.liveNodes}, voces ${stats?.voices})`);
    await page.close();
  }
  console.log('audio: PENDIENTE DE ESCUCHA HUMANA. No se ha evaluado si suenan bien.');
}

async function main(): Promise<void> {
  const milestone = parseMilestone(process.argv.slice(2));
  const outDir = resolve(ROOT, 'captures', milestone);

  const build = spawnSync('npm', ['run', 'build'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, VITE_TEST: '1' },
  });
  if (build.status !== 0) throw new Error('la construcción falló');

  const port = await freePort();
  const viteBin = resolve(ROOT, 'node_modules/vite/bin/vite.js');
  const server: ChildProcess = spawn(
    process.execPath,
    [viteBin, 'preview', '--port', String(port), '--strictPort'],
    { cwd: ROOT, stdio: 'ignore' },
  );
  const failures: string[] = [];
  const browser = await chromium
    .launch({ executablePath: chromiumExecutable(), args: CHROMIUM_ARGS, headless: true })
    .catch((err: unknown) => {
      server.kill();
      throw err;
    });
  try {
    const baseUrl = `http://localhost:${port}/`;
    await waitHttp(baseUrl);
    mkdirSync(outDir, { recursive: true });
    if (milestone === 'M3') {
      await captureSailScenes(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M4') {
      await captureHandScenes(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M5') {
      await captureWorldScenes(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M6') {
      await captureHullScenes(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M7') {
      await captureItemScenes(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M8') {
      await captureCombatScenes(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M9') {
      await captureEnemyScenes(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M10') {
      await captureThreatScenes(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M11') {
      await captureMirrorScenes(browser, baseUrl, outDir, failures);
      await captureLanternAndSpyglass(browser, baseUrl, outDir, failures);
    } else if (milestone === 'M12') {
      await captureAudioRecordings(browser, baseUrl, outDir, failures);
    } else {
      await captureLookGrid(browser, baseUrl, outDir, failures);
    }
  } finally {
    await browser.close();
    server.kill();
  }

  if (failures.length > 0) {
    console.error('\ncapture: fallos:');
    for (const f of failures) console.error('  ' + f);
    process.exitCode = 1;
  } else {
    console.log(`\ncapture: capturas en ${outDir}`);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

/** Escenas de enemigos (PLAN.md M9.5): captures/M9/{skeleton-windup,snake-lunge-before,snake-lunge,bones}.png. */
async function captureEnemyScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
  watchPage(page, failures);
  await page.goto(baseUrl);
  await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: READY_TIMEOUT_MS, polling: 100 });
  const seed = await page.evaluate(() => window.__game?.seed ?? 0);
  const { generateWorld } = await import('../src/sim/world/worldGen');
  const { buildIslandField, sampleIslandHeight } = await import('../src/sim/world/islands');
  const world = generateWorld(seed);
  // Isla más cercana al inicio; el jugador pisa su suelo en el centro, mirando a +z.
  const isl = world.islands.reduce((a, b) => (Math.hypot(a.x - world.start.x, a.z - world.start.z) <= Math.hypot(b.x - world.start.x, b.z - world.start.z) ? a : b));
  const groundY = sampleIslandHeight(buildIslandField(isl), isl.x, isl.z);
  await page.evaluate(
    ([x, y, z]: readonly [number, number, number]) => {
      const g = window.__game;
      if (!g) throw new Error('window.__game no existe');
      g.pause();
      g.giveItems(['oar']);
      g.placePlayer({ frame: 'world', feet: { x, y, z }, yaw: 0, pitch: -0.5 });
      g.step(2);
      g.events();
    },
    [isl.x, groundY, isl.z] as const,
  );
  const shot = async (name: string): Promise<void> => {
    const file = resolve(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    const calls = await page.evaluate(() => window.__game?.perf().drawCalls ?? -1);
    console.log(`${name}: ${file} (draw calls ${calls})${single ? ' (UN SOLO COLOR)' : ''}`);
    if (single) failures.push(`captura de un solo color: ${name}`);
  };
  type EnemySnap = { id: number; kind: string; phase: string; lungeS: number; pos: { x: number; y: number; z: number } };
  const enemyOf = (id: number) =>
    page.evaluate((eid: number) => {
      const st = window.__game?.state() as { enemies?: EnemySnap[] } | undefined;
      return st?.enemies?.find((e) => e.id === eid) ?? null;
    }, id) as Promise<EnemySnap | null>;
  // Remo en mano y golpes hasta que la sim marca muerto al enemigo (limpia la escena para la siguiente).
  const swingUntilDead = async (id: number): Promise<void> => {
    await page.evaluate(() => window.__game?.giveItems(['oar']));
    for (let i = 0; i < 40; i++) {
      if ((await enemyOf(id))?.phase === 'dead') break;
      await page.evaluate(() => {
        window.__game?.primary(true);
        window.__game?.step(1);
        window.__game?.primary(false);
        window.__game?.step(60);
      });
    }
    await page.evaluate(() => window.__game?.step(120));
  };
  // Cámara de inspección lateral (sin niebla): ve el cuerpo entero del enemigo a unos 3,5 m.
  const sideCam = (c: { x: number; y: number; z: number }, dist: number, lift: number) =>
    page.evaluate(
      ([cx, cy, cz, d, l]: readonly [number, number, number, number, number]) =>
        window.__game?.lookFrom({ x: cx + d, y: cy + l, z: cz - d }, { x: cx, y: cy + 0.7, z: cz }, true),
      [c.x, c.y, c.z, dist, lift] as const,
    );

  // Huesos: esqueleto a 1,7 m, remo hasta que la sim lo marca muerto; después, cámara sobre los restos.
  // Sin otros enemigos cerca (el orden de escenas lo garantiza) y con el remo en la mano.
  await page.evaluate(() => window.__game!.giveItems(['oar']));
  const sk2 = await page.evaluate(() => window.__game!.spawnEnemy('skeleton', 1.7));
  let dead = false;
  // Tick a tick: la captura se toma en el tick de la muerte, con los huesos aún junto al cuerpo.
  for (let i = 0; i < 40 && !dead; i++) {
    await page.evaluate(() => {
      window.__game?.primary(true);
      window.__game?.step(1);
      window.__game?.primary(false);
    });
    for (let t = 0; t < 60 && !dead; t++) {
      await page.evaluate(() => window.__game?.step(1));
      dead = (await enemyOf(sk2))?.phase === 'dead';
    }
  }
  if (!dead) failures.push('bones: el esqueleto no murió con el remo');
  const debris = await page.evaluate(() => {
    const st = window.__game?.state() as { debris?: { pos: { x: number; y: number; z: number }; frame: string }[] } | undefined;
    return (st?.debris ?? []).filter((d) => d.frame === 'world').map((d) => d.pos);
  });
  if (debris.length === 0) failures.push('bones: no hay restos en el mundo');
  const center = debris.length > 0
    ? { x: debris.reduce((a, d) => a + d.x, 0) / debris.length, y: debris.reduce((a, d) => a + d.y, 0) / debris.length, z: debris.reduce((a, d) => a + d.z, 0) / debris.length }
    : (await enemyOf(sk2))?.pos ?? { x: isl.x, y: groundY, z: isl.z };
  void center;
  // Unos 20 ticks (0,33 s) después de la muerte: los huesos ya salieron del cuerpo y se ven en el suelo.
  await page.evaluate(() => window.__game?.step(20));
  const dead2 = await enemyOf(sk2);
  await sideCam(dead2?.pos ?? center, 2.6, 1.0);
  console.log(`bones: restos en el mundo ${debris.length}, muerte en (${dead2?.pos.x.toFixed(2)}, ${dead2?.pos.y.toFixed(2)}, ${dead2?.pos.z.toFixed(2)})`);
  await shot('bones');
  // Esqueleto a 3 m: se acerca, y se captura en mitad del aviso, con el cuerpo entero en cuadro.
  const sk = await page.evaluate(() => window.__game!.spawnEnemy('skeleton', 3.0));
  for (let i = 0; i < 300; i++) {
    if ((await enemyOf(sk))?.phase === 'windup') break;
    await page.evaluate(() => window.__game?.step(1));
  }
  await page.evaluate(() => window.__game?.step(28));
  const skNow = await enemyOf(sk);
  if (skNow) await sideCam(skNow.pos, 3.5, 1.2);
  await shot('skeleton-windup');
  await swingUntilDead(sk);

  // Serpiente a 2 m: un fotograma antes del salto (atacando, sin estirarse) y otro durante el salto.
  const sn = await page.evaluate(() => window.__game!.spawnEnemy('serpent', 2.0));
  for (let i = 0; i < 400; i++) {
    const e = await enemyOf(sn);
    if (e?.phase === 'attack' && e.lungeS === 0) break;
    await page.evaluate(() => window.__game?.step(1));
  }
  const snBefore = await enemyOf(sn);
  if (snBefore) await sideCam(snBefore.pos, 2.4, 0.1);
  await shot('snake-lunge-before');
  for (let i = 0; i < 400; i++) {
    if (((await enemyOf(sn))?.lungeS ?? 0) > 0) break;
    await page.evaluate(() => window.__game?.step(1));
  }
  await page.evaluate(() => window.__game?.step(6));
  const snDuring = await enemyOf(sn);
  if (snDuring) await sideCam(snDuring.pos, 2.4, 0.1);
  await shot('snake-lunge');
  await swingUntilDead(sn);

  await page.close();
  await probe.close();
}

/**
 * Amenazas del mar (PLAN.md M10.4), semilla 1: tiburón desde 269 s, kraken llega a 740 s (aviso desde 720 s),
 * tormenta 445-600 s. captures/M10/{shark-fin,shark-lunge,storm,kraken-warning,kraken-eye,kraken-rise,kraken-slam}.png.
 * Los tentáculos y el aviso avanzan con step() (setTime solo mueve el director). Las cámaras de cubierta usan la
 * pose del barco de la sim (pos + quat) aplicada a puntos locales de cubierta.
 */
async function captureThreatScenes(browser: Browser, baseUrl: string, outDir: string, failures: string[]): Promise<void> {
  const probe = await browser.newPage();
  const page = await browser.newPage({ viewport: { width: SHOT_WIDTH, height: SHOT_HEIGHT } });
  watchPage(page, failures);
  await page.goto(`${baseUrl}?seed=1`);
  await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: READY_TIMEOUT_MS, polling: 100 });
  const THREE = await import('three');
  const { flashTimeS } = await import('../src/client/render/fx/lightning');
  const { EYE_ANGLE_RAD, EYE_DIST_M } = await import('../src/client/render/views/enemyViews');
  const { SHIP_SHAPE, hullHalfWidthAt } = await import('../src/sim/ship/shipShape');
  const { TUNING } = await import('../src/shared/tuning');
  const STORM_START_S = 445.368824377656;
  const ARRIVE_S = 740;
  const deckY = SHIP_SHAPE.deckY;
  const railY = deckY + TUNING.deck.railHeightM;
  // Ojo de cámara de cubierta: a popa y a un costado del palo y del rollo de vela (el centro del barco queda dentro del aparejo).
  const DECK_EYE_AFT = { x: 2.2, y: deckY + 1.6, z: -5.5 };
  await page.evaluate(() => window.__game?.pause());
  type Pt = { x: number; y: number; z: number };
  type Ship = { pos: Pt; quat: { x: number; y: number; z: number; w: number } };
  type Tent = { state: string; timerS: number; side: number; z: number };
  // Pose del casco tal como se dibuja (renderPose), no la de la sim: así los puntos locales coinciden con el modelo.
  const shipPose = async (): Promise<Ship> => {
    const r = await page.evaluate(() => window.__game!.renderPose());
    return {
      pos: { x: r.ship.pos[0], y: r.ship.pos[1], z: r.ship.pos[2] },
      quat: { x: r.ship.quat[0], y: r.ship.quat[1], z: r.ship.quat[2], w: r.ship.quat[3] },
    };
  };
  const toWorld = (ship: Ship, local: Pt): Pt => {
    const v = new THREE.Vector3(local.x, local.y, local.z).applyQuaternion(
      new THREE.Quaternion(ship.quat.x, ship.quat.y, ship.quat.z, ship.quat.w),
    );
    return { x: ship.pos.x + v.x, y: ship.pos.y + v.y, z: ship.pos.z + v.z };
  };
  const look = (pos: Pt, target: Pt): Promise<void> =>
    page.evaluate(
      ([p, t]: readonly [Pt, Pt]) => window.__game?.lookFrom(p, t, false),
      [pos, target] as const,
    );
  const shot = async (name: string, aerial: boolean): Promise<void> => {
    const file = resolve(outDir, `${name}.png`);
    await page.screenshot({ path: file });
    const single = await isSingleColor(probe, file);
    const calls = await page.evaluate(() => window.__game?.perf().drawCalls ?? -1);
    const stats = await page.evaluate(() => window.__game?.threatStats());
    console.log(`${name}: ${file} (draw calls ${calls}) ${JSON.stringify(stats)}${single ? ' (UN SOLO COLOR)' : ''}`);
    if (single) failures.push(`captura de un solo color: ${name}`);
    if (aerial && calls > 250) failures.push(`presupuesto de draw calls superado en ${name}: ${calls} > 250`);
  };
  // Cámara de cubierta: ojo en un punto local del barco, mirando a un punto local.
  const deckLook = async (eyeLocal: Pt, targetLocal: Pt): Promise<void> => {
    const pose = await shipPose();
    await look(toWorld(pose, eyeLocal), toWorld(pose, targetLocal));
  };
  const aerial = async (): Promise<void> => {
    const c = (await shipPose()).pos;
    await look({ x: c.x, y: c.y + 30, z: c.z - 45 }, { x: c.x, y: c.y, z: c.z });
  };
  const tentacles = (): Promise<Tent[]> =>
    page.evaluate(() => {
      const st = window.__game?.state() as { kraken?: { tentacles: Tent[] } | null } | undefined;
      return st?.kraken?.tentacles ?? [];
    });
  // Punto del ojo del kraken en el mundo (mismo cálculo que ThreatViews).
  const eyeWorld = async (): Promise<Pt> => {
    const pose = await shipPose();
    const x = pose.pos.x + Math.cos(EYE_ANGLE_RAD) * EYE_DIST_M;
    const z = pose.pos.z + Math.sin(EYE_ANGLE_RAD) * EYE_DIST_M;
    const y = await page.evaluate(([px, pz]: readonly [number, number]) => window.__game!.waterHeightCPU(px, pz), [x, z] as const);
    return { x, y, z };
  };
  // Cubierta mirando al tentáculo del lado indicado: pose de alzado o de golpe a la altura de la borda.
  const tentacleDeckLook = async (t: Tent): Promise<void> => {
    const half = hullHalfWidthAt(deckY, t.z);
    // Por encima de la botavara y de la borda: cámara alta a popa del tentáculo, mirando al lado del golpe.
    await deckLook({ x: -t.side * 0.6, y: deckY + 3.2, z: t.z - 7 }, { x: t.side * (half + 0.6), y: railY - 0.2, z: t.z });
  };

  // 1. Aleta: tiburón en círculo, cámara baja a 6 m.
  await page.evaluate(() => {
    window.__game!.setTime(275);
    window.__game!.step(2);
  });
  const sharkAt = () =>
    page.evaluate(() => {
      const st = window.__game?.state() as { sharks?: { x: number; z: number; state: string }[] } | undefined;
      const list = st?.sharks ?? [];
      return list.find((s) => s.state === 'charging') ?? list[0] ?? null;
    }) as Promise<{ x: number; z: number; state: string } | null>;
  const shark = await sharkAt();
  if (!shark) failures.push('no hay tiburón en t=275 s');
  else {
    const wy = await page.evaluate(([x, z]: readonly [number, number]) => window.__game!.waterHeightCPU(x, z), [shark.x, shark.z] as const);
    await look({ x: shark.x + 6, y: wy + 1.6, z: shark.z - 6 }, { x: shark.x, y: wy, z: shark.z });
    await shot('shark-fin', false);
  }
  // 2. Embestida: avanza hasta que un tiburón salta al cargar y fotografía el salto desde el agua.
  let jumped = false;
  for (let i = 0; i < 800 && !jumped; i++) {
    jumped = await page.evaluate(() => {
      window.__game!.step(6);
      return (window.__game!.threatStats()?.sharkJumps ?? 0) > 0;
    });
  }
  if (!jumped) failures.push('ningún tiburón saltó al embestir');
  else {
    const s = await sharkAt();
    if (s) {
      const wy = await page.evaluate(([x, z]: readonly [number, number]) => window.__game!.waterHeightCPU(x, z), [s.x, s.z] as const);
      await look({ x: s.x + 4, y: wy + 2.2, z: s.z - 6 }, { x: s.x, y: wy + 0.6, z: s.z });
      await shot('shark-lunge', false);
    }
  }
  // 3. Tormenta: en el instante del destello (0,02 s después de su inicio), vista aérea.
  const flashT = flashTimeS({ startS: STORM_START_S } as never, 2) + 0.02;
  await page.evaluate((t: number) => {
    window.__game!.setTime(t);
    window.__game!.step(1);
  }, flashT);
  await aerial();
  await shot('storm', true);
  const flash = await page.evaluate(() => window.__game?.threatStats()?.flash ?? 0);
  if (flash < 0.5) failures.push(`el destello no llega a 0,5 en la captura: ${flash}`);
  // 4. Aviso: 4 s antes de la llegada, cámara desde cubierta mirando a la sombra que se acerca.
  await page.evaluate(() => {
    window.__game!.setTime(736);
    window.__game!.step(2);
  });
  {
    const pose = await shipPose();
    const d = 36 + (14 - 36) * 0.8;
    const cx = pose.pos.x + Math.cos(EYE_ANGLE_RAD) * d;
    const cz = pose.pos.z + Math.sin(EYE_ANGLE_RAD) * d;
    const wy = await page.evaluate(([x, z]: readonly [number, number]) => window.__game!.waterHeightCPU(x, z), [cx, cz] as const);
    await look(toWorld(pose, DECK_EYE_AFT), { x: cx, y: wy, z: cz });
    await shot('kraken-warning', false);
  }
  // 5. Ojo: 0,7 s después de la llegada, con el kraken en el agua y sin tentáculos alzados todavía.
  await page.evaluate((t: number) => {
    window.__game!.setTime(t);
    window.__game!.step(40);
  }, ARRIVE_S - 0.5);
  {
    const pose = await shipPose();
    const e = await eyeWorld();
    await look(toWorld(pose, DECK_EYE_AFT), e);
    await shot('kraken-eye', false);
    const eyeVisible = await page.evaluate(() => window.__game?.threatStats()?.eyeVisible ?? false);
    if (!eyeVisible) failures.push('el ojo no está visible tras la llegada');
  }
  // 6. Alzado: avanza hasta que un tentáculo esté en aviso a mitad de su tiempo.
  let rising: Tent | null = null;
  for (let i = 0; i < 1500 && !rising; i++) {
    await page.evaluate(() => window.__game!.step(1));
    rising = (await tentacles()).find((t) => t.state === 'warn' && t.timerS < 0.7) ?? null;
  }
  if (!rising) failures.push('ningún tentáculo llegó a la pose de aviso');
  else {
    await tentacleDeckLook(rising);
    await shot('kraken-rise', false);
  }
  // 7. Golpe: el tentáculo en retract recién golpeado.
  let struck: Tent | null = null;
  for (let i = 0; i < 400 && !struck; i++) {
    await page.evaluate(() => window.__game!.step(1));
    struck = (await tentacles()).find((t) => t.state === 'retract' && t.timerS > 0.6) ?? null;
  }
  if (!struck) failures.push('ningún tentáculo llegó al golpe');
  else {
    // El golpe queda a la altura del agua, bajo la borda: se fotografía desde el mar, a 7 m del casco.
    const half = hullHalfWidthAt(deckY, struck.z);
    const waterLocalY = TUNING.ship.draftM;
    await deckLook(
      { x: struck.side * (half + 7), y: waterLocalY + 0.9, z: struck.z - 3 },
      { x: struck.side * (half + 0.3), y: waterLocalY + 0.2, z: struck.z },
    );
    await shot('kraken-slam', false);
  }
  await probe.close();
}
