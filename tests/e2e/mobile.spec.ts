import { expect, test } from '@playwright/test';

test('plan on a phone with the bottom sheet', async ({ page }) => {
  await page.goto('/seville'); await expect(page.getByRole('application')).toBeVisible(); const grip = page.locator('.sheet .grip'), sheet = page.locator('.sheet'), h0 = (await sheet.boundingBox())!.height;
  await page.getByRole('combobox', { name: 'From' }).tap(); await page.getByRole('combobox', { name: 'From' }).fill('Ciudad Expo'); const first = page.getByRole('option').first(); await expect(first).toBeInViewport(); if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mob-hits.png` }); await first.tap(); await page.getByRole('combobox', { name: 'To' }).fill('Montequinto'); await page.getByRole('option').first().tap();
  await expect(page.getByText('Trains towards').first()).toBeAttached(); await expect.poll(async () => (await sheet.boundingBox())!.height).toBeGreaterThan(h0 + 60);
  // Take hold of the handle once the panel has come to rest. Comparing two positions is not enough: a slow machine may draw nothing in between.
  await expect(grip).toHaveAccessibleName(/^Panel height: half/); await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mob-route.png` });
  const b = (await grip.boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, 120, { steps: 8 }); await page.mouse.up(); await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThan(200);
});
test('nothing scrolls sideways', async ({ page }) => { for (const u of ['/', '/coverage', '/about', '/naha', '/admin']) { await page.goto(u); await page.waitForTimeout(400); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), u).toBeLessThanOrEqual(0); } });
test('touch targets are large enough', async ({ page }) => { await page.goto('/seville'); await expect(page.getByRole('application')).toBeVisible(); const small = await page.evaluate(() => [...document.querySelectorAll('button, a, input')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && !e.closest('.maplibregl-ctrl') && !(e.matches('a') && e.closest('p, li')) /* links inside a sentence follow the line height */ && (r.height < 24 || r.width < 24); }).map((e) => e.outerHTML.slice(0, 90))); expect(small.filter((x) => !/checkbox/.test(x))).toEqual([]); });
test('a quick swipe on the panel counts even before the page has redrawn', async ({ page }) => {
  await page.goto('/seville'); await expect(page.getByRole('application')).toBeVisible();
  // Everything within one frame, as on a slow phone.
  await page.locator('.sheet .grip').evaluate((el) => {
    const g = el as HTMLElement; g.setPointerCapture = () => {}; g.hasPointerCapture = () => true;
    const y = g.getBoundingClientRect().y + 10, send = (type: string, clientY: number) => g.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: 200, clientY }));
    send('pointerdown', y); send('pointermove', y - 200); send('pointermove', 90); const until = performance.now() + 700; while (performance.now() < until) { /* a slow frame */ } send('pointerup', 90);
  });
  await expect.poll(async () => (await page.locator('.sheet').boundingBox())!.y).toBeLessThan(200);
});
