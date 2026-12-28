/** Looks for wrong connections in every network: false changes on circular lines, parts that cannot be reached, odd transfers. */
import { readdirSync, readFileSync } from 'node:fs';
import { haversine } from '../../src/core/geo.ts';
import { Router, type RideLeg } from '../../src/core/routing.ts';
import type { NetworkDoc } from '../../src/core/schema.ts';

const verbose = process.argv.includes('--all'), tally: Record<string, string[]> = { 'false change on a circular line': [], 'cannot be reached': [], 'one-way only': [], 'long transfer': [], 'close stations without a transfer': [] };
for (const f of readdirSync('data/networks')) {
  const net = JSON.parse(readFileSync(`data/networks/${f}`, 'utf8')) as NetworkDoc, r = new Router(net), nm = (id: string) => { const s = r.stations.get(id)!; return s.names.en ?? s.names.latin ?? s.names.local; };
  for (const s of net.services) {
    if (s.status !== 'open' || s.stations.length < 6 || s.stations[0] !== s.stations.at(-1)) continue;
    const a = s.stations.at(-3)!, b = s.stations[2], j = r.plan(a, b).journeys.find((x) => x.legs.filter((l) => l.kind === 'ride').every((l) => (l as RideLeg).lineId === s.lineId));
    if (j && j.changes) { tally['false change on a circular line'].push(`${net.id} ${s.lineId}: ${nm(a)} to ${nm(b)}`); break; }
  }
  const open = net.stations.filter((s) => s.status === 'open'), all = new Map(open.map((s) => [s.id, r.reachable(s.id)])), big = [...all.values()].sort((a, b) => b.size - a.size)[0];
  const cut = open.filter((s) => !big.has(s.id)); if (cut.length) tally['cannot be reached'].push(`${net.id}: ${cut.length} of ${open.length} (${cut.slice(0, 4).map((s) => nm(s.id)).join(', ')})`);
  const one = open.filter((s) => big.has(s.id) && !all.get(s.id)!.has(open.find((x) => all.get(x.id) === big)!.id)); if (one.length) tally['one-way only'].push(`${net.id}: ${one.slice(0, 4).map((s) => nm(s.id)).join(', ')}`);
  for (const t of net.transfers) if ((t.meters ?? 0) > 700) tally['long transfer'].push(`${net.id}: ${nm(t.from)} to ${nm(t.to)} ${t.meters} m ${t.evidence}`);
  const linked = new Set(net.transfers.flatMap((t) => [`${t.from}|${t.to}`, `${t.to}|${t.from}`]));
  for (let i = 0; i < open.length; i++) for (let k = i + 1; k < open.length; k++) { const a = open[i], b = open[k]; if (Math.abs(a.coord[1] - b.coord[1]) > 0.002 || linked.has(`${a.id}|${b.id}`)) continue; const d = haversine(a.coord, b.coord), la = r.linesAt(a.id); if (d < 170 && !r.linesAt(b.id).some((x) => la.includes(x))) { const j = r.plan(a.id, b.id).journeys[0]; if (!j || j.seconds > 420) tally['close stations without a transfer'].push(`${net.id}: ${nm(a.id)} / ${nm(b.id)} ${Math.round(d)} m`); } }
}
for (const [k, v] of Object.entries(tally)) console.log(`\n${k}: ${v.length}\n${(verbose ? v : v.slice(0, 40)).map((x) => '  ' + x).join('\n')}`);
