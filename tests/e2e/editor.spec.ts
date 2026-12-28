import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { signIn, noErrors } from './helpers.ts';

const shots = process.env.SHOTS; const shot = (p: Page, n: string) => (shots ? p.screenshot({ path: `${shots}/${n}.png` }) : Promise.resolve());
const saved = (p: Page) => expect(p.getByText('Draft saved')).toBeVisible();
async function create(page: Page, name: string, id: string) {
  await page.goto('/admin/new'); await page.getByLabel('City, in English').fill(name); await page.getByLabel('Country code').fill('de'); await page.getByLabel('Address').fill(id); await page.getByLabel('Latitude').fill('50.1'); await page.getByLabel('Longitude').fill('8.68');
  await page.getByRole('button', { name: 'Create and open the editor' }).click(); await expect(page.getByTestId('schematic')).toBeVisible();
}
async function line(page: Page, code: string) { await page.getByRole('tab', { name: 'Lines' }).click(); await page.getByLabel('Code of the new line').fill(code); await page.getByRole('button', { name: 'Add', exact: true }).click(); }

test('build a city from nothing, preview it, publish it and ride it', async ({ page }, info) => {
  const id = `testville-${info.repeatEachIndex}-${info.retry}`;
  await noErrors(page, async () => {
    await signIn(page); await create(page, 'Testville', id); await line(page, 'U1');
    const c = page.getByTestId('schematic'), P: [number, number][] = [[200, 200], [320, 200], [440, 200], [440, 330]];
    await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Add station' }).click();
    for (const [i, [x, y]] of P.entries()) { await c.click({ position: { x, y } }); const n = page.getByLabel('Name on the signs'); await n.fill(['Harbour', 'Market', 'Old Town', 'Airport'][i]); await n.press('Enter'); await expect(page.getByRole('heading', { name: ['Harbour', 'Market', 'Old Town', 'Airport'][i] })).toBeVisible(); }
    await page.getByRole('button', { name: 'Connect', exact: true }).click(); for (const [x, y] of P) await c.click({ position: { x, y } });
    await expect(page.getByText('Line U1 now reaches Airport.')).toBeVisible(); await shot(page, 'ed-connect');
    await saved(page); await page.getByRole('tab', { name: /^Checks/ }).click(); await expect(page.getByText('have an estimated position')).toBeVisible();
    await page.getByRole('radio', { name: 'Passenger preview' }).click(); await page.getByRole('combobox', { name: 'From' }).fill('harb'); await page.keyboard.press('Enter'); await page.getByRole('combobox', { name: 'To' }).fill('airp'); await page.keyboard.press('Enter');
    await expect(page.getByText('Trains towards Airport')).toBeVisible(); await expect(page.getByText('No changes, 3 stops')).toBeVisible(); await shot(page, 'ed-preview');
    expect((await page.request.get(`/api/networks/${id}`)).status()).toBe(404);
    await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: 'Diagram' }).click(); await page.getByRole('button', { name: 'Publish' }).click(); await expect(page.getByText('for the first time')).toBeVisible(); await page.getByLabel('What changed, for the history').fill('First version'); await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText('Visitors see this version now.')).toBeVisible(); await page.goto(`/${id}`); await expect(page.getByRole('heading', { name: 'Testville', exact: true })).toBeVisible();
  });
});
test('drag, snap, undo, redo, bend and draft recovery', async ({ page }, info) => {
  const id = `dragtown-${info.repeatEachIndex}-${info.retry}`;
  await signIn(page); await create(page, 'Dragtown', id); await line(page, '7'); const c = page.getByTestId('schematic'), box = (await c.boundingBox())!, P: [number, number][] = [[200, 220], [420, 220]];
  await page.getByRole('button', { name: 'Add station' }).click(); for (const [x, y] of P) await c.click({ position: { x, y } }); await page.getByRole('button', { name: 'Connect', exact: true }).click(); for (const [x, y] of P) await c.click({ position: { x, y } });
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await saved(page);
  const node = async () => (await (await page.request.get(`/api/admin/networks/${id}`)).json()).bundle.layout.nodes[1] as { x: number; y: number; pinned?: boolean }, before = await node();
  await page.mouse.move(box.x + 420, box.y + 220); await page.mouse.down(); await page.mouse.move(box.x + 450, box.y + 260, { steps: 4 }); await page.mouse.move(box.x + 483, box.y + 331, { steps: 6 }); await shot(page, 'ed-drag'); await page.mouse.up();
  await expect(page.getByText(/Saving|Draft saved/)).toBeVisible(); await page.keyboard.press('ControlOrMeta+s'); await saved(page); const after = await node(); expect(after.pinned).toBe(true); expect(after.y).toBeGreaterThan(before.y + 80); const grid = (v: number) => Math.abs(v - Math.round(v / 14) * 14) < 0.2, first = (await (await page.request.get(`/api/admin/networks/${id}`)).json()).bundle.layout.nodes[0]; expect((grid(after.x) && grid(after.y)) || Math.abs(Math.abs(after.x - first.x) - Math.abs(after.y - first.y)) < 0.3).toBe(true);
  await page.keyboard.press('ControlOrMeta+z'); await page.keyboard.press('ControlOrMeta+s'); await saved(page); expect((await node()).y).toBe(before.y);
  await page.getByRole('button', { name: /^Redo/ }).click(); await page.keyboard.press('ControlOrMeta+s'); await saved(page); expect((await node()).y).toBe(after.y);
  await page.keyboard.press('Escape'); await page.mouse.click(box.x + 300, box.y + 220 + 0); const h = page.getByRole('heading', { name: 'New station to New station 2' }); if (!(await h.isVisible().catch(() => false))) await page.mouse.click(box.x + 260, box.y + 220);
  await expect(h).toBeVisible(); await page.getByRole('button', { name: 'Add a bend' }).click(); await page.getByLabel('Minutes').fill('3.5'); await page.getByLabel('Minutes').press('Enter'); await page.keyboard.press('ControlOrMeta+s'); await saved(page); await shot(page, 'ed-edge');
  await page.reload(); await expect(page.getByTestId('schematic')).toBeVisible(); const b = (await (await page.request.get(`/api/admin/networks/${id}`)).json()).bundle; expect(b.layout.edges[0].manual).toBe(true); expect(b.network.segments[0]).toMatchObject({ seconds: 210, basis: 'manual' });
});
test('edit a real network: change, compare, publish, restore', async ({ page }) => {
  await signIn(page); await page.getByLabel('Find a network').fill('waterloo'); await page.getByRole('link', { name: 'Waterloo' }).click(); await expect(page.getByTestId('schematic')).toBeVisible(); await expect(page.getByText('No changes')).toBeVisible();
  await page.getByRole('tab', { name: 'Stations' }).click(); await page.getByLabel('Find a station').fill('allen'); await page.getByRole('button', { name: /^Allen/ }).click(); await expect(page.getByRole('heading', { name: 'Allen' })).toBeVisible();
  await page.getByLabel('Station code').fill('ALN'); await page.getByLabel('Station code').press('Enter'); await saved(page); await page.getByRole('button', { name: 'Publish' }).click(); await expect(page.getByRole('dialog').getByText('code: 6007;6117 to ALN')).toBeVisible(); await shot(page, 'ed-publish'); await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click(); await expect(page.getByText('Visitors see this version now.')).toBeVisible();
  const code = async () => (await (await page.request.get('/api/networks/waterloo')).json()).network.stations.find((s: any) => s.names.local === 'Allen').code; expect(await code()).toBe('ALN');
  await page.getByRole('tab', { name: 'History' }).click(); await expect(page.getByText('Live now')).toBeVisible(); await page.getByRole('button', { name: 'Restore' }).last().click(); await expect(page.getByText(/is now your draft/)).toBeVisible(); await page.getByRole('button', { name: 'Publish' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Publish' }).click(); await expect(page.getByText('Visitors see this version now.')).toBeVisible(); expect(await code()).toBe('6007;6117');
});
test('import a spreadsheet with preview and exports', async ({ page }) => {
  await signIn(page); await page.goto('/admin/new'); await page.getByRole('radio', { name: /Spreadsheet/ }).check(); await page.getByLabel('City, in the local language').fill('Příklad'); await page.getByLabel('City, in English').fill('Sampleton'); await page.getByLabel('Country code').fill('cz');
  await page.getByLabel('CSV file', { exact: true }).setInputFiles('samples/network.csv'); await expect(page.getByRole('heading', { name: 'Match the columns' })).toBeVisible(); await page.getByRole('button', { name: 'Check and preview' }).click(); await expect(page.getByAltText(/Generated diagram/)).toBeVisible(); await shot(page, 'ed-import'); await page.getByRole('button', { name: 'Create as a draft' }).click();
  await expect(page.getByTestId('schematic')).toBeVisible(); await page.getByRole('tab', { name: 'Network' }).click();
  const get = async (n: string) => { const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: n, exact: true }).click()]); return readFileSync(await d.path()); };
  expect((await get('SVG')).toString()).toContain('Sampleton'); expect((await get('PNG')).subarray(1, 4).toString()).toBe('PNG'); const j = JSON.parse((await get('JSON')).toString()); expect(j.network.lines).toHaveLength(3); expect(j.layout.nodes.length).toBeGreaterThan(8);
  await page.getByRole('button', { name: 'Arrange automatically' }).click(); await expect(page.getByText('Arranged.')).toBeVisible({ timeout: 20_000 });
});
test('street map and side by side', async ({ page }) => {
  await signIn(page); await page.goto('/admin/edit/porto'); await expect(page.getByTestId('schematic')).toBeVisible(); await page.getByRole('radio', { name: 'Side by side' }).click(); await expect(page.getByTestId('geographic').locator('canvas')).toBeVisible({ timeout: 20_000 }); await expect(page.getByTestId('schematic')).toBeVisible(); await page.waitForTimeout(shots ? 5000 : 500); await shot(page, 'ed-both');
});
test('visitors cannot reach the editor', async ({ page }) => { await page.goto('/admin/edit/seville'); await expect(page.getByRole('heading', { name: 'Network editor' })).toBeVisible(); await expect(page.getByTestId('schematic')).toHaveCount(0); expect((await page.request.put('/api/admin/networks/seville/draft', { data: {} })).status()).toBe(401); await page.getByLabel('Username').fill('x'); await page.getByLabel('Password').fill('y'); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(page.getByRole('alert')).toContainText('not correct'); });
test('compare an imported file with the network before taking it over', async ({ page }) => {
  await signIn(page); await page.goto('/admin/edit/seville'); await expect(page.getByTestId('schematic')).toBeVisible();
  const b = await (await page.request.get('/api/networks/seville')).json(); delete b.revision; b.network.lines[0].color = '#123456';
  const old = b.network.stations.find((s: any) => s.names.local === 'Ciudad Expo'), gone = old.id; old.id = 'other-file-1';
  const text = JSON.stringify(b).replaceAll(`"${gone}"`, '"other-file-1"');
  await page.getByRole('tab', { name: 'Network' }).click(); await page.getByLabel('Compare with a JSON file and take it over').setInputFiles({ name: 'seville.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  const d = page.getByRole('dialog', { name: 'Import a file' }); await expect(d.getByText('Lines: 1 changed')).toBeVisible(); await expect(d.getByText(/Stations:/)).toHaveCount(0); await expect(d.getByText('The result can be published.')).toBeVisible(); await shot(page, 'ed-review');
  await d.getByRole('button', { name: 'Apply to the draft' }).click(); await expect(d).toHaveCount(0); await saved(page);
  await page.getByRole('button', { name: /^Undo/ }).click(); await expect(page.getByText(/^Undid: import a file/)).toBeVisible();
});
test('the data quality page leads from a problem to its network', async ({ page }) => {
  await signIn(page); await page.getByRole('link', { name: 'Data quality' }).click(); await expect(page.getByRole('heading', { name: 'Data quality' })).toBeVisible();
  await page.getByLabel('Show').selectOption('all'); await page.getByLabel('Find a network').fill('porto'); await page.getByRole('button', { name: 'Details' }).click(); await expect(page.getByText(/Public sample:/).first()).toBeVisible(); await shot(page, 'quality');
  await page.getByRole('link', { name: 'Porto' }).click(); await expect(page.getByTestId('schematic')).toBeVisible();
});
