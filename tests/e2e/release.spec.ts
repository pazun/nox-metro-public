/** Departure times, accessibility, and what a visitor sees when loading fails. */
import { existsSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers.ts';

const plan = async (p: Page, a: string, b: string) => { for (const [f, v] of [['From', a], ['To', b]]) { const i = p.getByRole('combobox', { name: f }); await i.fill(v); await expect(p.getByRole('listbox')).toBeVisible(); await i.press('Enter'); } };
test('leave at a chosen time, and share it (requires licensed Paris timetable)', async ({ page }) => {
  test.skip(!existsSync('data/timetables/paris.json'), 'Operator timetable not distributed in the public sample');
  await page.goto('/paris'); await plan(page, 'Nation', 'Trocadéro'); await expect(page.getByText('Trains towards').first()).toBeVisible();
  await page.getByLabel('When', { exact: true }).selectOption('at'); await page.getByLabel('Day', { exact: true }).selectOption({ label: 'Sunday' }); await page.getByLabel('Time', { exact: true }).fill('23:50'); await expect(page).toHaveURL(/at=0-2350/); await expect(page.getByText(/last train/i).first()).toBeVisible();
  const url = page.url(); await page.goto(url); await expect(page.getByLabel('Time', { exact: true })).toHaveValue('23:50'); await expect(page.getByLabel('Day', { exact: true })).toHaveValue('0');
});
test('no departure time where the operator publishes no timetable', async ({ page }) => { await page.goto('/seville'); await plan(page, 'Ciudad Expo', 'Montequinto'); await expect(page.getByText('Trains towards').first()).toBeVisible(); await expect(page.getByLabel('When', { exact: true })).toHaveCount(0); });
test('a map that does not load can be asked for again', async ({ page }) => {
  let down = true; await page.route('**/api/networks/waterloo', (r) => (down ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The server could not finish this request. Try again."}' }) : r.continue()));
  await page.goto('/waterloo'); await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible(); down = false; await page.getByRole('button', { name: 'Try again' }).click(); await expect(page.getByRole('application')).toBeVisible();
});
test('planning works when the timetable does not load', async ({ page }) => { await page.route('**/api/timetables/**', (r) => r.abort()); await page.goto('/seville'); await plan(page, 'Ciudad Expo', 'Montequinto'); await expect(page.getByText('Trains towards').first()).toBeVisible(); });
for (const theme of ['light', 'dark'] as const) for (const [name, url] of [['home', '/'], ['a city', '/seville'], ['a station', '/waterloo?line=301'], ['coverage', '/coverage'], ['about', '/about'], ['sign in', '/admin']]) test(`${name} is accessible, ${theme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' }); await page.goto(url); await expect(page.locator('h1, h2').first()).toBeVisible(); await page.waitForTimeout(300);
  // Line names and colours on the map are the operator's. The badges around them are ours and are covered by unit tests.
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).exclude('svg.map-font').analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
});
test('the editor is accessible', async ({ page }) => { await signIn(page); for (const u of ['/admin', '/admin/edit/waterloo']) { await page.goto(u); await expect(page.locator('h1, h2').first()).toBeVisible(); await page.waitForTimeout(500); const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).exclude('svg.map-font').analyze(); expect(r.violations.map((v) => `${u} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]); } });
for (const [size, width, height] of [['a phone', 390, 844], ['a computer', 1440, 900]] as const) test(`a small city opens whole on ${size}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  for (const city of ['seville', 'waterloo', 'las-vegas']) {
    await page.goto(`/${city}`); await page.locator('svg.map-font text').first().waitFor(); await page.waitForTimeout(600);
    const cut = await page.evaluate(() => { const m = document.querySelector('svg.map-font')!.getBoundingClientRect(); return [...document.querySelectorAll('svg.map-font text')].filter((t) => { const r = t.getBoundingClientRect(); return r.width > 0 && (r.left < m.left || r.right > innerWidth || r.top < m.top); }).map((t) => t.textContent); });
    expect(cut, city).toEqual([]);
  }
});
