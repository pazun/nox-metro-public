import { expect, test, type Page } from '@playwright/test';
import { noErrors } from './helpers.ts';
/** MapLibre starts WebGL in software here, which takes seconds on a busy machine. */
const MAP = 20_000;

const plan = async (p: Page, a: string, b: string) => { for (const [f, v] of [['From', a], ['To', b]]) { const i = p.getByRole('combobox', { name: f }); await i.fill(v); await expect(p.getByRole('listbox')).toBeVisible(); await i.press('Enter'); } };
test('find a city, plan a route, share it and switch views', async ({ page }) => {
  await noErrors(page, async () => {
    await page.goto('/'); await expect(page.getByRole('heading', { name: 'Where are you riding?' })).toBeVisible(); await page.getByPlaceholder('City, country or station').fill('seville'); await page.getByRole('link', { name: /^Seville/ }).first().click(); await expect(page).toHaveURL(/\/seville/); await expect(page.getByRole('heading', { name: 'Seville', exact: true })).toBeVisible();
    await plan(page, 'Ciudad Expo', 'Montequinto'); await expect(page.getByRole('combobox', { name: 'To' })).toHaveValue('Montequinto'); await expect(page.getByText('Trains towards').first()).toBeVisible(); await expect(page.getByText('Times are estimates.')).toBeVisible();
    const url = page.url(); expect(url).toContain('from='); expect(url).toContain('to=');
    await page.getByRole('radio', { name: 'Street map' }).click(); await expect(page.getByRole('region', { name: /Street map of the Seville/ })).toBeVisible({ timeout: MAP }); expect(page.url()).toContain('from='); await expect(page.getByText('Trains towards').first()).toBeVisible();
    await page.goto(url); await expect(page.getByRole('combobox', { name: 'From' })).toHaveValue('Ciudad Expo'); await expect(page.getByText('Trains towards').first()).toBeVisible();
    await page.getByRole('button', { name: 'Swap start and destination' }).click(); await expect(page.getByRole('combobox', { name: 'From' })).toHaveValue('Montequinto');
  });
});
test('explore with the keyboard only', async ({ page }) => {
  await page.goto('/waterloo'); const d = page.getByRole('application'); await expect(d).toBeVisible(); await d.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); await expect(page).toHaveURL(/station=/); await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page).not.toHaveURL(/station=/);
});
test('station and line panels show details and honest gaps', async ({ page }) => {
  await page.goto('/seville'); await page.getByRole('button', { name: /Línea 1/ }).click(); await expect(page).toHaveURL(/line=/); await page.getByRole('button', { name: /^Ciudad Expo/ }).first().click(); await expect(page.getByRole('heading', { name: 'Ciudad Expo' })).toBeVisible(); await expect(page.getByText(/Step-free/i).first()).toBeVisible();
  await page.getByRole('button', { name: 'From here' }).first().click(); await expect(page.getByRole('combobox', { name: 'From' })).toHaveValue('Ciudad Expo');
});
test('names, theme and favourites are remembered', async ({ page }) => {
  await page.goto('/naha'); await page.getByRole('button', { name: 'Display settings' }).click(); await page.getByLabel('Station names').selectOption('local'); await page.getByRole('radio', { name: 'Dark' }).click(); await page.getByRole('button', { name: 'Add to favourites' }).click(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await expect(page.locator('svg.map-font').getByText('旭橋', { exact: true }).first()).toBeAttached();
  await page.goto('/'); await expect(page.getByRole('heading', { name: 'Favourites' })).toBeVisible(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
test('impossible requests get a clear answer', async ({ page }) => {
  await page.goto('/nowhere'); await expect(page.getByText('This city is not in the atlas')).toBeVisible();
  const n = (await (await page.request.get('/api/networks/seville')).json()).network, a = n.stations.find((s: any) => s.names.local === 'Ciudad Expo').id; await page.goto(`/seville?from=${a}&to=${a}`); await expect(page.getByRole('heading', { name: 'You are already there' })).toBeVisible();
  const shut = (await (await page.request.get('/api/networks/seville')).json()).network.stations.find((s: any) => s.status === 'construction' || s.status === 'planned'); if (shut) { await page.goto(`/seville?station=${shut.id}`); await expect(page.getByRole('button', { name: 'From here' })).toHaveCount(0); }
});
test('coverage page lists every network with its gaps', async ({ page }) => {
  await page.goto('/coverage'); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); const all = (await (await page.request.get('/api/catalog')).json()); const sample = all.filter((e: any) => e.coverage?.gaps?.some((g: string) => g.startsWith('Public sample:'))); expect(sample).toHaveLength(31); await expect(page.getByText(/The atlas holds \d+ networks/)).toBeVisible(); await page.getByRole('searchbox').or(page.locator('.filters input')).first().fill('seville'); await expect(page.getByRole('link', { name: 'Seville' })).toBeVisible();
});
test('the page needs no other site for the diagram', async ({ page }) => { const hosts = new Set<string>(); page.on('request', (r) => { if (r.url().startsWith('http')) hosts.add(new URL(r.url()).host); }); await page.goto('/seville'); await expect(page.locator('svg.map-font text').first()).toBeAttached(); expect([...hosts]).toEqual(['localhost:18791']); });
test('moving on quickly keeps the typing in the field it was meant for', async ({ page }) => {
  await page.goto('/waterloo'); const a = page.getByRole('combobox', { name: 'From' }), b = page.getByRole('combobox', { name: 'To' }); await expect(a).toBeVisible();
  // Leave the first field before the next frame, as a quick typist on a slow computer does. Selecting its text late must not take the focus back.
  const stolen = await page.evaluate(async () => {
    const [x, y] = document.querySelectorAll<HTMLInputElement>('input[role=combobox]'); let n = 0; y.addEventListener('blur', () => n++);
    await new Promise(requestAnimationFrame); x.focus(); y.focus(); document.execCommand('insertText', false, 'allen'); for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); return n;
  });
  expect(stolen).toBe(0); await expect(b).toBeFocused(); await expect(b).toHaveValue('allen'); await expect(page.getByRole('option', { name: /^Allen/ })).toBeVisible();
});
