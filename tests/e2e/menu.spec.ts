import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from 'playwright/test';
import { waitReady } from './helpers/game';

const CAPTURE_DIR = resolve(process.cwd(), 'captures', 'M13');
const VIEWPORTS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '2560x1080', width: 2560, height: 1080 },
];

/** Carga el título: ?menu=1 fuerza el menú en modo prueba (sin él, los tests arrancan directo en partida). */
async function openTitle(page: Page, query = ''): Promise<void> {
  await page.goto(`/?menu=1${query}`);
  await waitReady(page);
}

const appPhase = (page: Page): Promise<string> => page.evaluate(() => window.__game!.appPhase());
const tickOf = (page: Page): Promise<number> =>
  page.evaluate(() => (window.__game!.state() as { tick: number }).tick);

test('desde carga en frío, Zarpar empieza la partida y pide el bloqueo del puntero', async ({ page }) => {
  await openTitle(page);
  expect(await appPhase(page)).toBe('menu');
  await expect(page.getByRole('heading', { name: '¿Llegamos Ya, Capitán?' })).toBeVisible();
  await page.getByRole('button', { name: 'Zarpar' }).click();
  await page.waitForFunction(() => window.__game!.appPhase() === 'playing', undefined, { timeout: 20_000 });
  const phase = await page.evaluate(() => (window.__game!.state() as { phase: string }).phase);
  expect(phase).toBe('playing');
  expect(await page.evaluate(() => window.__game!.pointerLockRequests())).toBeGreaterThanOrEqual(1);
  await expect(page.locator('.sos-menu')).toBeHidden();
});

test('Esc pausa y la sim se detiene; P o Seguir la reanudan y la sim continúa', async ({ page }) => {
  test.setTimeout(180_000);
  await openTitle(page);
  await page.getByRole('button', { name: 'Zarpar' }).click();
  await page.waitForFunction(() => window.__game!.appPhase() === 'playing', undefined, { timeout: 20_000 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  expect(await appPhase(page)).toBe('paused');
  await expect(page.locator('.sos-pause')).toBeVisible();
  const t0 = await tickOf(page);
  await page.waitForTimeout(2000);
  expect(await tickOf(page)).toBe(t0);
  await page.keyboard.press('KeyP');
  expect(await appPhase(page)).toBe('playing');
  await page.waitForFunction((t) => (window.__game!.state() as { tick: number }).tick > t, t0, { timeout: 10_000 });
  // Seguir también reanuda: pausa de nuevo con P y reanuda con el botón.
  await page.keyboard.press('KeyP');
  await expect(page.locator('.sos-pause')).toBeVisible();
  await page.getByRole('button', { name: 'Seguir' }).click();
  expect(await appPhase(page)).toBe('playing');
});

test('los ajustes persisten en localStorage tras recargar', async ({ page }) => {
  await openTitle(page);
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const fov = page.getByLabel('Campo de visión (°)');
  await fov.fill('90');
  await expect(fov).toHaveValue('90');
  await page.reload();
  await waitReady(page);
  expect((await page.evaluate(() => window.__game!.settings())).fovDeg).toBe(90);
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await expect(page.getByLabel('Campo de visión (°)')).toHaveValue('90');
});

test('ajustes corruptos en localStorage vuelven a los valores por defecto', async ({ page }) => {
  await page.goto('/?menu=1');
  await page.evaluate(() => localStorage.setItem('sink-or-sail.settings', '{no es json'));
  await page.reload();
  await waitReady(page);
  const s = await page.evaluate(() => window.__game!.settings());
  expect(s.fovDeg).toBe(75);
  expect(s.invertY).toBe(false);
});

test('el teclado navega el título con flechas y Enter', async ({ page }) => {
  await openTitle(page);
  await expect(page.getByRole('button', { name: 'Zarpar' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel('Semilla (opcional)')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Ajustes' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings-panel')).toBeHidden();
  expect(await appPhase(page)).toBe('menu');
});

test('la semilla del título decide el mundo de la partida', async ({ page }) => {
  await openTitle(page);
  await page.getByLabel('Semilla (opcional)').fill('4242');
  await page.getByRole('button', { name: 'Zarpar' }).click();
  await page.waitForFunction(() => window.__game!.appPhase() === 'playing', undefined, { timeout: 20_000 });
  expect(await page.evaluate(() => window.__game!.seed)).toBe(4242);
});

for (const vp of VIEWPORTS) {
  test(`título y pausa sin texto cortado ni solapado en ${vp.name}`, async ({ page }) => {
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await openTitle(page);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: resolve(CAPTURE_DIR, `menu-${vp.name}.png`) });
    const title = await boxesOf(page, '.sos-menu .sos-title, .sos-menu .sos-button, .sos-menu .sos-seed input, .sos-menu .sos-note');
    expectLayoutOk(title, vp);
    // Texto no cortado: ningún elemento de texto desborda su caja.
    for (const sel of ['.sos-title', '.sos-menu .sos-button']) {
      const cut = await page.$$eval(sel, (els) => els.filter((e) => (e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 1).length);
      expect(cut, `${sel} cortado en ${vp.name}`).toBe(0);
    }
    await page.getByRole('button', { name: 'Zarpar' }).click();
    await page.waitForFunction(() => window.__game!.appPhase() === 'playing', undefined, { timeout: 20_000 });
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    await expect(page.locator('.sos-pause')).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: resolve(CAPTURE_DIR, `pausa-${vp.name}.png`) });
    const pause = await boxesOf(page, '.sos-pause h2, .sos-pause .sos-button');
    expectLayoutOk(pause, vp);
  });
}

for (const vp of VIEWPORTS) {
  test(`panel de ajustes sin texto cortado ni solapado en ${vp.name}`, async ({ page }) => {
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await openTitle(page);
    await page.getByRole('button', { name: 'Ajustes' }).click();
    const panel = page.getByTestId('settings-panel');
    await expect(panel).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: resolve(CAPTURE_DIR, `ajustes-${vp.name}.png`) });
    // El panel cabe en la ventana; si su contenido es más alto, se desplaza dentro de él (overflow auto).
    const pb = await panel.boundingBox();
    expect(pb!.x).toBeGreaterThanOrEqual(0);
    expect(pb!.y).toBeGreaterThanOrEqual(0);
    expect(pb!.x + pb!.width).toBeLessThanOrEqual(vp.width + 0.5);
    expect(pb!.y + pb!.height).toBeLessThanOrEqual(vp.height + 0.5);
    // Cada fila visible dentro del panel, sin desbordar en horizontal y sin solaparse entre filas.
    const rows = await boxesOf(page, '[data-testid=settings-panel] .sos-row');
    expect(rows.length).toBe(10);
    for (const r of rows) {
      expect(r.x, `${r.label} fuera del panel`).toBeGreaterThanOrEqual(pb!.x - 0.5);
      expect(r.x + r.w, `${r.label} desborda el panel`).toBeLessThanOrEqual(pb!.x + pb!.width + 0.5);
    }
    const cut = await page.$$eval('[data-testid=settings-panel] .sos-row span', (els) => els.filter((e) => (e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 1).length);
    expect(cut).toBe(0);
    expectLayoutOk(rows, { width: pb!.x + pb!.width, height: pb!.y + pb!.height });
  });
}

interface Box {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

async function boxesOf(page: Page, selector: string): Promise<Box[]> {
  return page.$$eval(selector, (els) =>
    els
      .filter((e) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed')
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { label: (e.textContent ?? '').trim().slice(0, 30) || e.tagName, x: r.x, y: r.y, w: r.width, h: r.height };
      }),
  );
}

/** Todas las cajas dentro de la ventana y sin solapes entre ellas (las de altura 0 no cuentan). */
function expectLayoutOk(boxes: Box[], vp: { width: number; height: number }): void {
  const real = boxes.filter((b) => b.h > 0 && b.w > 0);
  expect(real.length).toBeGreaterThan(0);
  for (const b of real) {
    expect(b.x, `${b.label} fuera por la izquierda`).toBeGreaterThanOrEqual(0);
    expect(b.y, `${b.label} fuera por arriba`).toBeGreaterThanOrEqual(0);
    expect(b.x + b.w, `${b.label} fuera por la derecha en ${vp.width}`).toBeLessThanOrEqual(vp.width + 0.5);
    expect(b.y + b.h, `${b.label} fuera por abajo en ${vp.height}`).toBeLessThanOrEqual(vp.height + 0.5);
  }
  for (let i = 0; i < real.length; i++) {
    for (let j = i + 1; j < real.length; j++) {
      const a = real[i]!;
      const b = real[j]!;
      const overlap = a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
      // El título contiene a su contenido solo como caja; aquí las cajas hermanas no deben solaparse.
      expect(overlap, `${a.label} solapa con ${b.label}`).toBe(false);
    }
  }
}
