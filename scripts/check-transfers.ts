/**
 * Compares our interchanges with the ones operators declare in transfers.txt: npx tsx scripts/check-transfers.ts
 * Reads the files step 4a downloaded and prints the differences. Some operators (Paris, Sofia, Lausanne) list every
 * short walk, so a difference is a question to look into and not yet an error.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { alike, plain } from '../src/core/compare.ts';
import { haversine } from '../src/core/geo.ts';
import type { LonLat, NetworkDoc, Station } from '../src/core/schema.ts';
import { table } from './pipeline/official.ts';
import { feedRegister, zipPath } from './pipeline/feeds.ts';
import { CACHE, pool, readJson } from './pipeline/lib.ts';

interface OperatorTransfers { network: string; feed: string; pairs: [string, string, number][] }
const kept = new Map<string, Promise<Record<string, string>[]>>(), load = (zip: string, file: string) => { const k = `${zip}|${file}`; let p = kept.get(k); if (!p) kept.set(k, (p = table(zip, file))); return p; };
const S = join(CACHE, 'stage'), out: OperatorTransfers[] = [];
await pool(feedRegister().filter((f) => existsSync(zipPath(f))), 4, async (f) => {
  const zip = zipPath(f), rows = await load(zip, 'transfers.txt').catch(() => []);
  if (!rows.length) return;
  const net = readJson<NetworkDoc>(join(S, `networks/${f.network}.json`)), used = new Set(net.services.flatMap((s) => s.stations)), live = net.stations.filter((s) => used.has(s.id) && s.status === 'open');
  const all = new Map((await load(zip, 'stops.txt')).map((r) => [r.stop_id, r])), memo = new Map<string, Station | null>();
  const at = (id: string): Station | null => {
    if (memo.has(id)) return memo.get(id)!; let r = all.get(id); let best: Station | null = null, bv = Infinity;
    while (r && r.parent_station && all.get(r.parent_station)) r = all.get(r.parent_station);
    if (r && r.stop_lat) { const c: LonLat = [+r.stop_lon, +r.stop_lat], w = plain(r.stop_name); for (const s of live) { const d = haversine(c, s.coord); if (d > 260) continue; const sim = Math.max(...[...Object.values(s.names), ...s.altNames].map((x) => alike(plain(x!), w))); if (sim < 0.6 && d > 40) continue; const v = d - sim * 250; if (v < bv) { bv = v; best = s; } } }
    memo.set(id, best); return best;
  };
  const pairs = new Map<string, [string, string, number]>();
  for (const r of rows) {
    if (r.from_stop_id === r.to_stop_id || r.transfer_type === '3' || r.transfer_type === '4' || r.transfer_type === '5' || r.from_trip_id) continue;
    const a = at(r.from_stop_id), b = at(r.to_stop_id); if (!a || !b || a.id === b.id || haversine(a.coord, b.coord) > 700) continue;
    const [x, y] = a.id < b.id ? [a, b] : [b, a], k = `${x.id}|${y.id}`, sec = r.transfer_type === '2' ? +(r.min_transfer_time || 0) : 0; pairs.set(k, [x.id, y.id, Math.max(sec, pairs.get(k)?.[2] ?? 0)]);
  }
  if (pairs.size) out.push({ network: f.network, feed: f.key ?? String(f.mdb), pairs: [...pairs.values()].sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1])) });
});
out.sort((a, b) => a.network.localeCompare(b.network) || a.feed.localeCompare(b.feed));
for (const o of out) {
  const net = readJson<NetworkDoc>(join(S, `networks/${o.network}.json`)), nm = new Map(net.stations.map((s) => [s.id, s.names.en ?? s.names.local])), have = new Set(net.transfers.map((t) => [t.from, t.to].sort().join('|')));
  const miss = o.pairs.filter(([a, b]) => !have.has([a, b].sort().join('|')));
  console.log(`${o.network} (${o.feed}): ${o.pairs.length} declared, ${miss.length} not on our map${miss.length ? ': ' + miss.slice(0, 6).map(([a, b]) => `${nm.get(a)} / ${nm.get(b)}`).join('; ') : ''}`);
}
