/** Names that cover each other or another station's symbol, or stand nearer to another station, in every diagram: tsx scripts/dev/label-check.ts [city...] */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { labelInputs } from '../../src/core/layout/export.ts';
import { covered, misplaced, placeLabels } from '../../src/core/layout/labels.ts';
import { buildScene } from '../../src/core/layout/render.ts';
import type { LayoutDoc, NetworkDoc } from '../../src/core/schema.ts';
import { DATA, readJson } from '../pipeline/lib.ts';

const ids = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(join(DATA, 'networks')).map((f) => f.replace('.json', '')), rows: { id: string; labels: number; overlaps: number; covered: number; misplaced: number; ms: number; examples: string }[] = [];
for (const id of ids) {
  const net = readJson<NetworkDoc>(join(DATA, `networks/${id}.json`)), lay = readJson<LayoutDoc>(join(DATA, `layouts/${id}.json`)), scene = buildScene(net, lay), inputs = labelInputs(net, lay, scene, 'en'), t = performance.now(), l = placeLabels(scene, inputs), ms = Math.round(performance.now() - t);
  let overlaps = 0; const hit: string[] = [], full = (x: (typeof l)[number]) => x.rows.map((r) => r.text).join(' '); for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { const a = l[i].box, b = l[j].box; if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 3) { overlaps++; hit.push(`${full(l[i])} / ${full(l[j])}`); } }
  const c = covered(scene, l), m = misplaced(scene, l), name = (n: string) => l.find((x) => x.node === n)?.rows.map((r) => r.text).join(' ') ?? '?';
  rows.push({ id, labels: l.length, overlaps, covered: c.length, misplaced: m.length, ms, examples: [...hit, ...c.map(([a, b]) => `${name(a)} over ${name(b)}`), ...m.map(([a, b]) => `${name(a)} near ${name(b)}`)].slice(0, 2).join('; ').slice(0, 120) });
}
const bad = rows.filter((r) => r.overlaps || r.covered || r.misplaced); console.table(bad.sort((a, b) => b.misplaced + b.covered + b.overlaps - a.misplaced - a.covered - a.overlaps).slice(0, 25));
console.log(`${rows.length} diagrams, ${rows.reduce((s, r) => s + r.labels, 0)} names: ${rows.reduce((s, r) => s + r.overlaps, 0)} overlaps, ${rows.reduce((s, r) => s + r.covered, 0)} symbols covered, ${rows.reduce((s, r) => s + r.misplaced, 0)} names nearer to another station in ${bad.length} diagrams; slowest ${Math.max(...rows.map((r) => r.ms))} ms`);
