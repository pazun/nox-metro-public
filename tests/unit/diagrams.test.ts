/** Names on every published diagram. The limits are what the current diagrams reach, so a change that makes them worse is noticed. */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { labelInputs } from '../../src/core/layout/export.ts';
import { covered, misplaced, placeLabels } from '../../src/core/layout/labels.ts';
import { buildScene } from '../../src/core/layout/render.ts';

it('keeps names apart, off other stations and next to their own', { timeout: 60_000 }, () => {
  const overlaps: string[] = []; let hidden = 0, near = 0, names = 0;
  for (const f of readdirSync('data/networks')) {
    const net = JSON.parse(readFileSync(`data/networks/${f}`, 'utf8')), layout = JSON.parse(readFileSync(`data/layouts/${f}`, 'utf8')), scene = buildScene(net, layout), l = placeLabels(scene, labelInputs(net, layout, scene, 'en'));
    names += l.length; hidden += covered(scene, l).length; near += misplaced(scene, l).length;
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { const a = l[i].box, b = l[j].box; if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 3) overlaps.push(`${f}: ${l[i].rows[0].text} / ${l[j].rows[0].text}`); }
  }
  expect(names).toBeGreaterThan(700); expect(overlaps).toEqual([]); expect(hidden).toBeLessThanOrEqual(3); expect(near).toBeLessThanOrEqual(35);
});
