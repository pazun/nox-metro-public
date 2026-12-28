/** Figures for RELEASE-AUDIT.md: tsx scripts/audit-summary.ts [git revision to compare with] */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import type { NetworkDoc } from '../src/core/schema.ts';

const rev = process.argv[2], files = (r?: string) => (r ? execFileSync('git', ['ls-tree', '--name-only', r, 'data/networks/'], { encoding: 'utf8' }).trim().split('\n') : readdirSync('data/networks').map((f) => `data/networks/${f}`)).filter((f) => f.endsWith('.json'));
const read = (f: string, r?: string) => JSON.parse(r ? execFileSync('git', ['show', `${r}:${f}`], { encoding: 'utf8', maxBuffer: 1 << 28 }) : readFileSync(f, 'utf8'));
function figures(r?: string) {
  const out: Record<string, number> = { networks: 0, stations: 0, 'open lines': 0, 'lines, official': 0, 'lines, cross-checked': 0, 'lines, automatic': 0, 'sections with published times': 0, sections: 0, transfers: 0 }, lines = new Map<string, NetworkDoc['lines'][number]>(), names = new Map<string, string>();
  for (const f of files(r)) {
    const n = read(f, r) as NetworkDoc; out.networks++; out.stations += n.stations.length; out.transfers += n.transfers.length; out.sections += n.segments.length; out['sections with published times'] += n.segments.filter((s) => s.basis === 'published').length;
    for (const s of n.stations) names.set(`${n.id}|${s.id}`, s.names.local);
    for (const l of n.lines) { lines.set(`${n.id}|${l.id}`, l); if (l.status !== 'open') continue; out['open lines']++; out[`lines, ${l.check?.level ?? 'automatic'}`]++; }
  }
  return { out, lines, names };
}
const now = figures(), old = rev ? figures(rev) : undefined;
console.table(Object.fromEntries(Object.entries(now.out).map(([k, v]) => [k, { ...(old && { before: old.out[k] }), now: v }])));
if (old) {
  const both = [...now.lines].filter(([k]) => old.lines.has(k));
  console.log(`colours changed: ${both.filter(([k, l]) => l.color !== old.lines.get(k)!.color).length}, stations renamed: ${[...now.names].filter(([k, n]) => old.names.has(k) && old.names.get(k) !== n).length}, added: ${[...now.names.keys()].filter((k) => !old.names.has(k)).length}, removed: ${[...old.names.keys()].filter((k) => !now.names.has(k)).length}`);
  console.log(`lines added: ${[...now.lines.keys()].filter((k) => !old.lines.has(k)).join(' ') || '-'}; removed: ${[...old.lines.keys()].filter((k) => !now.lines.has(k)).join(' ') || '-'}`);
}
if (existsSync('data/timetables')) console.log(`timetables: ${readdirSync('data/timetables').length}`);
const t = JSON.parse(readFileSync('data/catalog/journey-audit.json', 'utf8')).results as { network: string; ok: boolean; sameLines: boolean; sameDirection: boolean }[];
console.log(`journeys: ${t.length} in ${new Set(t.map((x) => x.network)).size} networks, within tolerance ${t.filter((x) => x.ok).length}, same lines ${t.filter((x) => x.sameLines).length}, same direction ${t.filter((x) => x.sameDirection).length}`);
