/**
 * Step 3b. Take the stopping patterns of each line from the operator's timetable, where the stations and the track
 * already agree with it. Changes the networks that step 3 wrote.
 */
import { join } from 'node:path';
import { compareNetwork } from '../../src/core/compare.ts';
import { decodePolyline, encodePolyline, haversine } from '../../src/core/geo.ts';
import { matchPatterns, type OfficialRun } from '../../src/core/patterns.ts';
import type { GeometryDoc, LonLat, NetworkDoc } from '../../src/core/schema.ts';
import { estimateRunSec } from '../../src/core/estimate.ts';
import { feedInfo, feedKey, feedRegister } from './feeds.ts';
import { CACHE, pool, readJson, writeJson } from './lib.ts';
import { official } from './official.ts';

const only = process.argv.slice(2).filter((a) => !a.startsWith('--')), all = feedRegister(), S = join(CACHE, 'stage'), ids = [...new Set(all.map((f) => f.network))].filter((n) => !only.length || only.includes(n)), log: string[] = [];
await pool(ids, 4, async (id) => {
  const file = join(S, `networks/${id}.json`), net = readJson<NetworkDoc>(file), gf = join(S, `geometry/${id}.json`), geo = readJson<GeometryDoc>(gf), at = new Map(net.stations.map((s) => [s.id, s])), done = new Set<string>(); let changed = false;
  for (const f of all.filter((x) => x.network === id)) try {
    const d = await official(f, all); if (!d.pairs.length) continue; const types = new Set(f.types), info = await feedInfo(f), runs = new Map<string, { ids: (string | null)[]; stops: string[]; n: number }[]>(), mid = new Map<string, number>();
    if (d.until && (Date.now() - Date.parse(`${d.until.slice(0, 4)}-${d.until.slice(4, 6)}-${d.until.slice(6, 8)}`)) / 864e5 > 400) continue;
    const c = compareNetwork(net, { ...d, patterns: d.patterns.filter((p) => types.has(d.routes[p.route].type)) }, { patterns: (l, r) => runs.set(l, r) });
    for (const [, a, b, , , m] of d.pairs) mid.set(`${a}|${b}`, (mid.get(`${a}|${b}`) ?? 0) + m);
    for (const r of c.lines) {
      if (r.verdict !== 'agree' || done.has(r.line)) continue; done.add(r.line);
      const mine = net.services.filter((s) => s.lineId === r.line && s.status === 'open'), theirs = runs.get(r.line)!, day = new Map<string, number>();
      for (const x of theirs) for (let i = 1; i < x.ids.length; i++) if (x.ids[i - 1] && x.ids[i]) { const k = `${x.ids[i - 1]}|${x.ids[i]}`; day.set(k, Math.max(day.get(k) ?? 0, mid.get(`${x.stops[i - 1]}|${x.stops[i]}`) ?? 0)); }
      const ch = matchPatterns(mine.map((s) => s.stations), theirs as OfficialRun[], (a, b) => day.get(`${a}|${b}`) ?? 0); if (r.elsewhere.length) ch.drop = []; if (!ch.add.length && !ch.drop.length) continue; changed = true;
      const gone = new Set(ch.drop.map((i) => mine[i].id)); net.services = net.services.filter((s) => !gone.has(s.id));
      const line = net.lines.find((l) => l.id === r.line)!, seg = new Map(net.segments.filter((s) => s.lineId === r.line).map((s) => [`${s.from}|${s.to}`, s])); let n = mine.length;
      for (const st of ch.add) {
        net.services.push({ id: `${r.line}.t${++n}`, lineId: r.line, stations: st, status: 'open', sourceIds: [`timetable:${feedKey(f)}`] });
        for (let i = 1; i < st.length; i++) {
          const [a, b] = [st[i - 1], st[i]]; if (seg.has(`${a}|${b}`)) continue;
          // The way there is the way of the trains that stop at every station.
          const via = mine.map((s) => { const x = s.stations.indexOf(a), y = s.stations.indexOf(b); return x >= 0 && y > x ? s.stations.slice(x, y + 1) : x >= 0 && y >= 0 ? s.stations.slice(y, x + 1).reverse() : []; }).filter((v) => v.length > 1).sort((x, y) => y.length - x.length)[0];
          const pts: LonLat[] = (via ?? [a, b]).slice(1).flatMap((x, j): LonLat[] => { const w = via?.[j] ?? a, sh = geo.shapes[`${r.line}|${[w, x].sort().join('|')}`], p = sh ? decodePolyline(sh) : [at.get(w < x ? w : x)!.coord, at.get(w < x ? x : w)!.coord]; return w < x ? p : [...p].reverse(); }), m = pts.reduce((sum, p, j) => (j ? sum + haversine(pts[j - 1], p) : 0), 0);
          geo.shapes[`${r.line}|${[a, b].sort().join('|')}`] ??= encodePolyline(a < b ? pts : [...pts].reverse());
          const s = { lineId: r.line, from: a, to: b, seconds: estimateRunSec(m, line.mode), meters: Math.round(m), basis: 'estimated' as const }; net.segments.push(s); seg.set(`${a}|${b}`, s);
        }
      }
      const used = new Set(net.services.filter((s) => s.lineId === r.line).flatMap((s) => s.stations.slice(1).map((x, i) => `${s.stations[i]}|${x}`))); net.segments = net.segments.filter((s) => s.lineId !== r.line || used.has(`${s.from}|${s.to}`));
      if (!net.sources.some((x) => x.id === `timetable:${feedKey(f)}`)) net.sources.push({ id: `timetable:${feedKey(f)}`, title: `${f.publisher}, stopping patterns`, url: info.url, license: info.license, retrieved: d.retrieved });
      const nm = (x: string) => at.get(x)!.names.en ?? at.get(x)!.names.local; log.push(`${id} ${r.line}: -${ch.drop.length} +${ch.add.length} ${ch.add.slice(0, 2).map((s) => `${nm(s[0])}..${nm(s.at(-1)!)} (${s.length})`).join(', ')}`);
    }
  } catch (e) { log.push(`FAILED ${id}: ${String((e as Error).message).slice(0, 100)}`); }
  if (changed) { writeJson(file, net); writeJson(gf, geo); }
});
for (const l of log.sort()) console.log(l); console.log(`${log.length} lines with other stopping patterns`);
