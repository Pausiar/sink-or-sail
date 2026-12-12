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

interface TextBox {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  clipped: boolean;
}

/** Cajas de los elementos con texto visibles del HUD de partida (hojas con texto; sin menús .sos-ui). */
async function hudTextBoxes(page: Page): Promise<TextBox[]> {
  return page.evaluate(() => {
    const out: TextBox[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      if (el.closest('.sos-ui') || el.closest('script') || el.tagName === 'CANVAS') continue;
      if (el.childElementCount > 0) continue;
      const text = (el.textContent ?? '').trim();
      if (text === '') continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      out.push({
        label: text.slice(0, 32),
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
        clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
      });
    }
    return out;
  });
}

/** Ninguna caja de texto sale de la ventana, ninguna está cortada y no hay dos solapadas. */
function expectHudOk(boxes: TextBox[], vp: { width: number; height: number }): void {
  expect(boxes.length).toBeGreaterThan(0);
  for (const b of boxes) {
    expect(b.clipped, `texto cortado: ${b.label}`).toBe(false);
    expect(b.x, `${b.label} fuera por la izquierda`).toBeGreaterThanOrEqual(-0.5);
    expect(b.y, `${b.label} fuera por arriba`).toBeGreaterThanOrEqual(-0.5);
    expect(b.x + b.w, `${b.label} fuera por la derecha`).toBeLessThanOrEqual(vp.width + 0.5);
    expect(b.y + b.h, `${b.label} fuera por abajo`).toBeLessThanOrEqual(vp.height + 0.5);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const overlap = a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
      expect(overlap, `${a.label} solapa con ${b.label}`).toBe(false);
    }
  }
}

for (const vp of VIEWPORTS) {
  test(`HUD sin texto cortado ni solapado en ${vp.name}`, async ({ page }) => {
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.setViewportSize({ width: vp.width, height: vp.height });
    // Semilla 1 a t=500 s: tormenta activa, así salen los avisos.
    await page.goto('/?seed=1');
    await waitReady(page);
    // Sin clic sobre el canvas: el primer clic quita la línea de ayuda, y aquí debe verse y comprobarse.
    await page.evaluate(() => window.__game!.setTime(500));
    await page.waitForTimeout(1500);
    await expect(page.locator('[data-alert="storm"]')).toBeVisible();
    await page.screenshot({ path: resolve(CAPTURE_DIR, `hud-${vp.name}.png`) });
    expectHudOk(await hudTextBoxes(page), vp);
  });
}

test('H oculta el HUD de partida y vuelve a mostrarlo', async ({ page }) => {
  await page.goto('/?seed=1');
  await waitReady(page);
  await page.locator('#game').click();
  await page.evaluate(() => window.__game!.setTime(500));
  await page.waitForTimeout(500);
  expect((await hudTextBoxes(page)).length).toBeGreaterThan(0);
  await page.keyboard.press('KeyH');
  await expect(page.locator('body')).toHaveClass(/no-hud/);
  expect(await hudTextBoxes(page)).toHaveLength(0);
  await page.keyboard.press('KeyH');
  await expect(page.locator('body')).not.toHaveClass(/no-hud/);
});
