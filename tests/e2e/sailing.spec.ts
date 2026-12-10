import { expect, test } from 'playwright/test';
import { pause, state, step, waitReady } from './helpers/game';

// Velero con la sim completa en el navegador (M3.5). Los avances se hacen con __game.step (sin depender de fps).
// Las teclas R/F/X se pulsan con eventos reales de teclado (page.keyboard) y se consumen en el tick de sim.

test.describe('velero (M3.5)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitReady(page);
    await pause(page);
    // Sin puesto, R/F/X solo mandan el barco en modo de depuración (PLAN.md M4.4).
    await page.evaluate(() => window.__game?.debugDirectControl(true));
  });

  test('viento 8 m/s, vela al 100 % (R×4), 3600 ticks: el barco se desplaza más de 150 m', async ({ page }) => {
    await page.evaluate(() => window.__game?.setWind(0, 8));
    for (let i = 0; i < 4; i++) await page.keyboard.press('KeyR');
    const before = (await state(page)).ship!.pos;
    await step(page, 3600);
    const s = await state(page);
    const after = s.ship!.pos;
    const dist = Math.hypot(after.x - before.x, after.z - before.z);
    expect(s.controls?.hoist, 'vela al 100 %').toBeCloseTo(1, 9);
    expect(dist, `desplazamiento ${dist.toFixed(1)} m en ${s.tick} ticks (objetivo > 150 m)`).toBeGreaterThan(150);
  });

  test('teclas R, F y X con teclado real: vela en pasos, ancla que cae y se levanta', async ({ page }) => {
    await page.evaluate(() => window.__game?.setWind(0, 8));
    for (let i = 0; i < 4; i++) await page.keyboard.press('KeyR');
    await step(page, 10);
    expect((await state(page)).controls?.hoist).toBeCloseTo(1, 9);

    await page.keyboard.press('KeyF');
    await step(page, 1);
    expect((await state(page)).controls?.hoist).toBeCloseTo(0.75, 9);

    await page.keyboard.press('KeyR');
    await step(page, 1);
    expect((await state(page)).controls?.hoist).toBeCloseTo(1, 9);

    await page.keyboard.press('KeyX');
    await step(page, 120); // 2 s: la caída dura 1,5 s
    const down = (await state(page)).controls;
    expect(down?.anchor.phase).toBe('down');
    expect(down?.anchor.anchored).toBe(true);
    const events = await page.evaluate(() => window.__game?.events() ?? []);
    expect(events.map((e) => (e as { type: string }).type)).toContain('AnchorDropped');

    await page.keyboard.press('KeyX');
    await step(page, 1);
    expect((await state(page)).controls?.anchor.phase).toBe('raising');
  });
});
