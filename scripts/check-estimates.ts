/** How far off are the running-time estimates? Compares them with every published time in the dataset. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { estimateRunSec } from '../src/core/estimate.ts';
import type { NetworkDoc } from '../src/core/schema.ts';

const DATA = join(import.meta.dirname, '../data/networks'), rows: { id: string; mode: string; pub: number; est: number }[] = [];
for (const f of readdirSync(DATA)) {
  const n: NetworkDoc = JSON.parse(readFileSync(join(DATA, f), 'utf8')), mode = new Map(n.lines.map((l) => [l.id, l.mode]));
  for (const s of n.segments) if (s.basis === 'published' && s.meters && s.meters > 150) rows.push({ id: n.id, mode: mode.get(s.lineId)!, pub: s.seconds, est: estimateRunSec(s.meters, mode.get(s.lineId)!) });
}
const q = (a: number[], t: number) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * t)];
const line = (name: string, r: typeof rows) => { const e = r.map((x) => (x.est - x.pub) / x.pub), sum = r.reduce((s, x) => s + x.pub, 0); return { group: name, hops: r.length, bias: `${((100 * r.reduce((s, x) => s + x.est - x.pub, 0)) / sum).toFixed(1)}%`, 'median error': `${(100 * q(e.map(Math.abs), 0.5)).toFixed(0)}%`, '90% within': `${(100 * q(e.map(Math.abs), 0.9)).toFixed(0)}%` }; };
console.table([line('all', rows), ...[...new Set(rows.map((r) => r.mode))].map((m) => line(m, rows.filter((r) => r.mode === m)))]);
if (process.argv.includes('--cities')) console.table([...new Set(rows.map((r) => r.id))].map((i) => line(i, rows.filter((r) => r.id === i))));
