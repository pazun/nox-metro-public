/** Counts station labels that overlap on screen, measured in a real browser: tsx scripts/dev/label-overlaps.ts [city...] (env BASE). */
import { siteUnderTest } from './base.ts';
import { chromium } from '@playwright/test';
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['new-york', 'seoul', 'tokyo', 'shanghai', 'london', 'paris', 'delhi', 'moscow', 'osaka', 'beijing', 'madrid', 'cairo', 'berlin', 'bangkok'];
const base = await siteUnderTest('http://localhost:5173'), b = await chromium.launch(), rows: object[] = [];
await Promise.all([0, 1, 2, 3].map(async (w) => { for (const id of ids.filter((_, i) => i % 4 === w)) {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); await p.goto(`${base}/${id}`); await p.locator('svg.map-font text').first().waitFor(); await p.waitForTimeout(700);
  rows.push({ id, ...(await p.evaluate(() => {
    const t = [...document.querySelectorAll<SVGTextElement>('svg.map-font text')].map((e) => ({ s: e.textContent ?? '', r: e.getBoundingClientRect(), f: e.getBoundingClientRect().height / Math.max(1, e.querySelectorAll('tspan').length) })).filter((x) => x.r.width > 0 && x.s.length > 2);
    const hit: string[] = []; for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) { const a = t[i].r, c = t[j].r, h = Math.min(t[i].f, t[j].f); if (Math.min(a.right, c.right) - Math.max(a.left, c.left) > h * 0.15 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > h * 0.35) hit.push(`${t[i].s} / ${t[j].s}`); }
    return { labels: t.length, overlaps: hit.length, px: +(t.map((x) => x.f).sort((x, y) => x - y)[t.length >> 1] / 1.2).toFixed(1), examples: hit.slice(0, 3).join('; ').slice(0, 110) };
  })) }); await p.close(); } }));
await b.close(); console.table(rows);
