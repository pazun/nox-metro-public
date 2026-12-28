/** Rasterise SVG files with headless Chromium: tsx scripts/dev/shoot.ts <maxPx> file.svg... */
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
const [max, ...files] = process.argv.slice(2);
const font = (f: string, n: string) => ['latin', 'latin-ext', 'cyrillic', 'greek'].map((x) => `@font-face{font-family:'${n}';font-weight:1 1000;src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource-variable/${f}/files/${f}-${x}-wght-normal.woff2`).toString('base64')});unicode-range:${{ latin: 'U+0-FF,U+2000-206F', 'latin-ext': 'U+100-2FF,U+1E00-1EFF', cyrillic: 'U+400-4FF', greek: 'U+370-3FF' }[x]}}`).join('');
const css = font('sofia-sans-semi-condensed', 'Sofia Sans Semi Condensed');
const b = await chromium.launch();
await Promise.all(files.map(async (f) => {
  const svg = readFileSync(f, 'utf8'), [, w, h] = /width="(\d+)" height="(\d+)"/.exec(svg)!.map(Number), k = Math.min(1, Number(max) / Math.max(w, h));
  const p = await b.newPage({ viewport: { width: Math.ceil(w * k), height: Math.ceil(h * k) } });
  await p.setContent(`<style>${css}body{margin:0}svg{width:${Math.ceil(w * k)}px;height:auto;display:block}</style>${svg}`);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: f.replace(/\.svg$/, '.png') });
}));
await b.close();
