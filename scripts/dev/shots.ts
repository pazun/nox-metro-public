/**
 * Screenshots of the running site: tsx scripts/dev/shots.ts <outDir> <spec>...
 * spec = name|path|size|theme|wait, for example "home|/|desktop|light|3000". Sizes: desktop, laptop, mobile, tablet.
 */
import { siteUnderTest } from './base.ts';
import { chromium } from '@playwright/test';
const [out, ...specs] = process.argv.slice(2), base = await siteUnderTest('http://localhost:5173');
const SIZE: Record<string, [number, number]> = { desktop: [1440, 900], laptop: [1200, 760], mobile: [390, 844], tablet: [820, 1180] };
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await Promise.all(specs.map(async (s) => {
  const [name, path, size = 'desktop', theme = 'light', wait = '1500'] = s.split('|'), [width, height] = SIZE[size], mobile = size === 'mobile';
  const c = await b.newContext({ viewport: { width, height }, colorScheme: theme as 'light' | 'dark', hasTouch: mobile, isMobile: mobile, deviceScaleFactor: 1 }), p = await c.newPage();
  p.on('console', (m) => { if (m.type() === 'error') console.log(`${name}: ${m.text().slice(0, 200)}`); }); p.on('pageerror', (e) => console.log(`${name}: ${e.message.slice(0, 200)}`));
  await p.goto(base + path); await p.waitForTimeout(+wait); await p.screenshot({ path: `${out}/${name}.png` }); await c.close();
}));
await b.close();
