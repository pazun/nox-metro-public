/** Prints journeys: npx tsx scripts/dev/route.ts "london|Bank|Stratford" ... */
import { readFileSync } from 'node:fs';
import { Router } from '../../src/core/routing.ts';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { matchScore, searchKeys, fold } from '../../src/core/text.ts';

const nets = new Map<string, Router>();
for (const a of process.argv.slice(2)) {
  const [id, from, to] = a.split('|'); if (!nets.has(id)) nets.set(id, new Router(JSON.parse(readFileSync(`data/networks/${id}.json`, 'utf8')) as NetworkDoc));
  const r = nets.get(id)!, nm = (x: string) => { const s = r.stations.get(x)!; return s.names.en ?? s.names.latin ?? s.names.local; }, find = (q: string) => [...r.stations.values()].filter((s) => s.status === 'open').map((s) => ({ s, m: matchScore(searchKeys(s.names, s.altNames), fold(q)) })).sort((x, y) => y.m - x.m || r.linesAt(y.s.id).length - r.linesAt(x.s.id).length)[0].s.id;
  const res = r.plan(find(from), find(to)); console.log(`\n# ${id}: ${nm(find(from))} -> ${nm(find(to))}${res.error ? ' ' + res.error : ''}`);
  for (const j of res.journeys) console.log(`  ${Math.round(j.seconds / 60)} min, ${j.changes} ch [${j.tags}] ` + j.legs.map((l) => (l.kind === 'walk' ? `(${Math.round(l.seconds / 60)}' walk${l.from !== l.to ? ' to ' + nm(l.to) : ''}${l.inferred ? '*' : ''})` : `${r.net.lines.find((x) => x.id === l.lineId)!.ref} ${nm(l.from)}>${nm(l.to)} ${l.stations.length - 1}st ${Math.round(l.seconds / 60)}+${Math.round(l.waitSec / 60)}' to ${l.loop ?? l.towards.slice(0, 3).map(nm).join('/')}`)).join(' | '));
}
