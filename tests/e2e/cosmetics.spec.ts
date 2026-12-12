import { expect, test } from 'playwright/test';
import { SHIP_SHAPE } from '../../src/sim/ship/shipShape';
import { pause, waitReady } from './helpers/game';

// Cosméticos en el espejo (PLAN.md M11.3): E delante del espejo abre el selector; 1 (cabeza) equipa el sombrero de la
// mano; el avatar del espejo lo muestra. La sim guarda lo equipado en el jugador.

test('un sombrero equipado en el espejo aparece en el avatar del espejo', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await pause(page);
  // De pie en la bodega, junto al punto del espejo (z = −3,8 m), mirando a −z (yaw π) hacia el cristal.
  await page.evaluate(
    (holdY: number) => {
      const g = window.__game!;
      g.giveItems(['chickenHat']);
      g.placePlayer({ frame: 'deck', feet: { x: 0, y: holdY, z: -3.8 }, yaw: Math.PI, pitch: 0 });
      g.step(2);
      g.events();
    },
    SHIP_SHAPE.hold.floorY,
  );
  const before = await page.evaluate(() => window.__game!.mirrorState());
  expect(before.avatarOn).toBe(true);
  expect(before.hat).toBeNull();

  // E de nivel durante un paso: el selector se abre (la sim no tiene nada que hacer con E aquí).
  await page.keyboard.down('KeyE');
  await page.evaluate(() => window.__game!.step(1));
  await page.keyboard.up('KeyE');
  expect(await page.evaluate(() => window.__game!.mirrorState().selectorOpen)).toBe(true);

  // 1 = cabeza: el sombrero de pollo pasa a la ranura de cabeza y el avatar lo muestra.
  await page.evaluate(() => {
    const g = window.__game!;
    g.cosmeticSlot(0);
    g.step(2);
  });
  const after = await page.evaluate(() => window.__game!.mirrorState());
  const equipped = await page.evaluate(() => {
    const st = window.__game!.state() as { players: { equipped: { head: string | null } }[] };
    return st.players[0]!.equipped.head;
  });
  expect(equipped).toBe('chickenHat');
  expect(after.hat).toBe('chickenHat');
});
