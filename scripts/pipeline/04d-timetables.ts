/**
 * Step 4d. First and last trains and trains per hour for a typical Wednesday, Saturday and Sunday, from the operators'
 * timetables. Written to data/timetables/. Networks without an open timetable get no file.
 */
import { existsSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { DAYS, pausesOf, spanOf, type DayKind, type Pauses, type Span, type TimetableDoc } from '../../src/core/timetable.ts';
import { feedInfo, feedKey, feedRegister, type Feed } from './feeds.ts';
import { CACHE, DATA, pool, readJson, writeJson } from './lib.ts';
import { sections } from './match.ts';
import { official } from './official.ts';
import { iso, readTrips } from './trips.ts';

/** route, stop, next stop -> departure minutes for each kind of day. */
interface Departures { timezone: string; dates: Partial<Record<DayKind, string>>; until: string; pairs: Map<string, [number[], number[], number[]]> }
/** Files whose hours cannot be trusted, although their running times are good. */
const NO_HOURS: Record<string, string> = {
  hyderabad: 'the file has trains from 04:39, but the operator starts at 06:00 (https://hmrl.co.in/train-timings/)',
  'sao-paulo': 'the file starts every line at 04:00, but the operator starts at 04:40',
  london: 'TfL lists only trains that leave from a terminus, so the first and last train at other stations are missing',
};
const S = join(CACHE, 'stage'), only = process.argv.slice(2).filter((a) => !a.startsWith('--')), all = feedRegister();
async function gtfs(f: Feed): Promise<Departures> {
  const d = await readTrips(f, new Set(all.filter((x) => feedKey(x) === feedKey(f)).flatMap((x) => x.types))), pairs: Departures['pairs'] = new Map();
  for (const t of d.trips) for (let i = 1; i < t.stops.length; i++) { const k = `${t.route}\u0001${t.stops[i - 1].id}\u0001${t.stops[i].id}`; let p = pairs.get(k); if (!p) pairs.set(k, (p = [[], [], []])); for (const day of t.days) for (const s of t.starts) p[day].push(Math.floor((t.stops[i - 1].leave + s) / 60)); }
  return { timezone: d.timezone, dates: d.dates, until: d.until, pairs };
}
const feeds = all.filter((f) => (!only.length || only.includes(f.network)) && feedKey(f) !== 'mtr' && !NO_HOURS[f.network]), keys = [...new Set(feeds.map(feedKey))], docs = new Map<string, TimetableDoc>(), log: Record<string, unknown>[] = [];
await pool(keys, 3, async (key) => {
  const mine = feeds.filter((f) => feedKey(f) === key), t0 = Date.now();
  try {
    const d = await gtfs(mine[0]), o = await official(mine[0], all);
    for (const f of mine) {
      // A timetable that ended long ago says nothing about today's first train.
      if (d.until && (Date.now() - Date.parse(d.until)) / 864e5 > 400) { log.push({ network: f.network, key, note: `ended ${d.until}, not used` }); continue; }
      const net = readJson<NetworkDoc>(join(S, `networks/${f.network}.json`)), find = sections(net, o), types = new Set(f.types), info = await feedInfo(f), by = new Map<string, [number[], number[], number[]]>();
      for (const [k, p] of d.pairs) { const [r, a, b] = k.split('\u0001'); if (!o.routes[r] || !types.has(o.routes[r].type)) continue; const h = find(r, a, b); if (!h) continue; for (const l of h.sure ? h.lines : h.lines.slice(0, 1)) { if (!h.sure && h.lines.length > 1) continue; const q = `${l}|${h.from}|${h.to}`, x = by.get(q) ?? [[], [], []]; p.forEach((v, i) => { for (const t of v) x[i].push(t); }); by.set(q, x); } }
      if (!by.size) continue;
      const doc: TimetableDoc = docs.get(f.network) ?? { id: f.network, timezone: d.timezone, dates: Object.fromEntries(Object.entries(d.dates).map(([k, v]) => [k, iso(v!)])), sources: [], lines: {} }, source = doc.sources.push({ title: `${f.publisher}, timetable`, url: info.url, license: info.license, retrieved: o.retrieved, until: d.until }) - 1, lines = new Map<string, [string, [number[], number[], number[]]][]>();
      for (const [q, x] of by) { const i = q.indexOf('|'), l = q.slice(0, i); lines.set(l, [...(lines.get(l) ?? []), [q.slice(i + 1), x]]); }
      for (const [l, xs] of lines) {
        // Keep the source that covers more of the line.
        if ((doc.lines[l]?.sections.length ?? 0) >= xs.length) continue;
        const perHour = [0, 1, 2].map((day) => Array.from({ length: 24 }, (_, h) => { const n = xs.map(([, x]) => x[day].filter((t) => Math.floor(t / 60) % 24 === h).length).sort((a, b) => a - b); return n[Math.floor(n.length * 0.75)] ?? 0; })) as [number[], number[], number[]];
        doc.lines[l] = { source, perHour, sections: xs.map(([q, x]) => { const [from, to] = q.split('|'); const spans = x.map(spanOf) as [Span, Span, Span], pauses = x.map((v, i) => pausesOf(v, spans[i])) as [Pauses, Pauses, Pauses]; return { from, to, spans, ...(pauses.some((p) => p.length) && { pauses }) }; }).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)) };
      }
      docs.set(f.network, doc);
      const need = new Set(net.segments.map((s) => `${s.lineId}|${s.from}|${s.to}`)), have = [...by.keys()].filter((k) => need.has(k)).length;
      log.push({ network: f.network, key, ...Object.fromEntries(DAYS.map((k) => [k, d.dates[k] ?? ''])), sections: `${have}/${need.size}`, sec: Math.round((Date.now() - t0) / 1000) });
    }
  } catch (e) { log.push({ network: mine.map((f) => f.network).join(), key, note: 'FAILED ' + String((e as Error).message).slice(0, 70) }); }
  console.log(`${key} ${Math.round((Date.now() - t0) / 1000)}s`);
});
// Files of networks that no longer have a timetable go only now, so that an aborted run leaves everything as it was.
if (!only.length && docs.size) for (const f of existsSync(join(DATA, 'timetables')) ? readdirSync(join(DATA, 'timetables')) : []) if (!docs.has(f.replace('.json', ''))) rmSync(join(DATA, 'timetables', f));
for (const [id, d] of [...docs].sort()) writeJson(join(DATA, `timetables/${id}.json`), d, false);
for (const [n, why] of Object.entries(NO_HOURS)) if (!only.length || only.includes(n)) log.push({ network: n, key: '', note: why });
console.table(log.sort((a, b) => String(a.network).localeCompare(String(b.network)))); if (!existsSync(join(DATA, 'timetables'))) console.log('no timetables');
