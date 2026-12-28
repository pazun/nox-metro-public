/**
 * Reads official timetable data into one small shape: routes, stops, and the ordered stop patterns trains really run.
 * GTFS zips, the TfL open API and MTR's published station lists all end up as `OfficialData`.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { gtfsTime, parseCsv, splitCsvLine } from '../../src/core/import/csv.ts';
import type { LonLat } from '../../src/core/schema.ts';
import { fetchedOn, fetchFeed, feedKey, type Feed } from './feeds.ts';
import { CACHE, cachedFetch, pool, readJson, sleep, writeJson } from './lib.ts';

export interface OfficialRoute { ref: string; long: string; color: string; type: number; agency: string }
export interface Pattern { route: string; stops: string[]; n: number }
/** Mean departure-to-departure seconds between two consecutive stops, trips behind it, and trips between 10:00 and 15:00. */
export type Pair = [route: string, a: string, b: string, sec: number, n: number, mid: number];
export interface OfficialStop { name: string; alt?: string[]; c: LonLat | null }
export interface OfficialData { key: string; day: string; from: string; until: string; retrieved: string; routes: Record<string, OfficialRoute>; stops: Record<string, OfficialStop>; patterns: Pattern[]; pairs: Pair[] }

const VERSION = 5;
/** Some publishers put the files inside a folder. */
const inside = new Map<string, string[]>();
const locate = (zip: string, file: string) => { let l = inside.get(zip); if (!l) { l = execFileSync('unzip', ['-Z1', zip], { maxBuffer: 1 << 24 }).toString().split('\n'); inside.set(zip, l); } return l.find((x) => x === file) ?? l.find((x) => x.endsWith(`/${file}`)) ?? file; };
const open = (zip: string, file: string) => spawn('unzip', ['-p', zip, locate(zip, file).replace(/([[\]*?\\])/g, '\\$1')], { stdio: ['ignore', 'pipe', 'ignore'] });
export async function table(zip: string, file: string): Promise<Record<string, string>[]> {
  const parts: Buffer[] = [];
  for await (const c of open(zip, file).stdout) parts.push(c as Buffer);
  return parseCsv(Buffer.concat(parts).toString('utf8'));
}
/** `want` sees the first column before the row is split, which skips most of a national feed cheaply. */
export async function rows(zip: string, file: string, first: string, want: (v: string) => boolean, fn: (get: (k: string) => string) => void) {
  let head: Map<string, number> | null = null, lead = false;
  for await (const l of createInterface({ input: open(zip, file).stdout, crlfDelay: Infinity })) {
    if (!l) continue;
    if (!head) { head = new Map(splitCsvLine(l.replace(/^\ufeff/, '')).map((h, i) => [h.trim(), i])); lead = head.get(first) === 0; continue; }
    if (lead) { const i = l.indexOf(','), v = l.charCodeAt(0) === 34 ? l.slice(1, l.indexOf('"', 1)) : l.slice(0, i); if (!want(v)) continue; }
    const c = splitCsvLine(l), h = head;
    fn((k) => (c[h.get(k) ?? -1] ?? '').trim());
  }
}
const weekday = (d: string) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).getUTCDay();

async function gtfs(f: Feed, types: Set<number>): Promise<OfficialData> {
  const zip = await fetchFeed(f), key = feedKey(f);
  const agencies = new Map((await table(zip, 'agency.txt')).map((a) => [a.agency_id ?? '', a.agency_name]));
  const routes: OfficialData['routes'] = {};
  for (const r of await table(zip, 'routes.txt')) if (types.has(Number(r.route_type))) routes[r.route_id] = { ref: (r.route_short_name ?? '').trim(), long: (r.route_long_name ?? '').trim(), color: r.route_color ?? '', type: Number(r.route_type), agency: agencies.get(r.agency_id ?? '') ?? [...agencies.values()][0] ?? '' };
  if (!Object.keys(routes).length) throw new Error('no rail routes of the expected types');
  // Services that belong to our routes, then the Wednesday on which most of their trips run.
  const all: { id: string; route: string; service: string }[] = [], load = new Map<string, number>();
  await rows(zip, 'trips.txt', 'route_id', (v) => v in routes, (g) => { const route = g('route_id'); if (!(route in routes)) return; const service = g('service_id'); all.push({ id: g('trip_id'), route, service }); load.set(service, (load.get(service) ?? 0) + 1); });
  const days = new Map<string, number>(), on = new Map<string, Set<string>>();
  const put = (d: string, s: string) => { if (!load.has(s)) return; const x = on.get(d) ?? new Set(); if (!x.has(s)) { x.add(s); on.set(d, x); days.set(d, (days.get(d) ?? 0) + load.get(s)!); } };
  const weekend = new Set<string>(), free = new Map<string, Set<string>>();
  for (const c of await table(zip, 'calendar.txt')) {
    if ((c.saturday === '1' || c.sunday === '1') && load.has(c.service_id)) weekend.add(c.service_id);
    if (c.wednesday !== '1' || !load.has(c.service_id)) continue;
    const t = new Date(Date.UTC(+c.start_date.slice(0, 4), +c.start_date.slice(4, 6) - 1, +c.start_date.slice(6, 8))); while (t.getUTCDay() !== 3) t.setUTCDate(t.getUTCDate() + 1);
    for (let i = 0; i < 60; i++) { const d = t.toISOString().slice(0, 10).replaceAll('-', ''); if (d > c.end_date) break; put(d, c.service_id); t.setUTCDate(t.getUTCDate() + 7); }
  }
  await rows(zip, 'calendar_dates.txt', 'service_id', (v) => load.has(v), (g) => {
    const d = g('date'), s = g('service_id'), wd = weekday(d); if ((wd === 0 || wd === 6) && g('exception_type') === '1' && load.has(s)) free.set(d, (free.get(d) ?? new Set()).add(s)); if (wd !== 3) return;
    if (g('exception_type') === '1') put(d, s); else if (on.get(d)?.delete(s)) days.set(d, days.get(d)! - load.get(s)!);
  });
  const day = [...days].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] ?? '', active = on.get(day);
  // Engineering works can change a line for weeks. Up to eight other Wednesdays show what else the line does; those trips count zero.
  const weds = [...days.keys()].filter((d) => d !== day && on.get(d)!.size).sort(), others = new Set(Array.from({ length: Math.min(8, weds.length) }, (_, i) => weds[Math.round((i * (weds.length - 1)) / Math.max(1, Math.min(8, weds.length) - 1))]).flatMap((d) => [...on.get(d)!]));
  // Weekend trains count the same way: they prove that a section is served without shaping weekday times.
  for (const s of weekend) others.add(s);
  for (const [, l] of [...free].sort((a, b) => b[1].size - a[1].size).slice(0, 4)) for (const s of l) others.add(s);
  const trips = new Map<string, { route: string; n: number }>();
  for (const t of all) if (!active || active.has(t.service)) trips.set(t.id, { route: t.route, n: 1 }); else if (others.has(t.service)) trips.set(t.id, { route: t.route, n: 0 });
  // Frequency-based trips stand for one departure per headway.
  let freq = false;
  for (const q of await table(zip, 'frequencies.txt')) { const t = trips.get(q.trip_id); if (!t || !t.n) continue; const a = Math.max(36000, gtfsTime(q.start_time) ?? 0), b = Math.min(54000, gtfsTime(q.end_time) ?? 0); if (!freq) { freq = true; } if (t.n === 1) t.n = 0.001; if (b > a) t.n += (b - a) / Math.max(30, Number(q.headway_secs)); }
  const seq = new Map<string, [number, string, number | null, number | null][]>();
  await rows(zip, 'stop_times.txt', 'trip_id', (v) => trips.has(v), (g) => {
    const id = g('trip_id'); if (!trips.has(id)) return;
    const a = gtfsTime(g('arrival_time')), d = gtfsTime(g('departure_time')) ?? a, l = seq.get(id) ?? [];
    l.push([Number(g('stop_sequence')), g('stop_id'), a ?? d, d]); seq.set(id, l);
  });
  const pats = new Map<string, Pattern>(), pairs = new Map<string, { s: number; n: number; m: number }>();
  for (const [id, l] of seq) {
    l.sort((x, y) => x[0] - y[0]); const t = trips.get(id)!, w = t.n, ids = l.map((x) => x[1]), k = `${t.route}\u0001${ids.join('\u0001')}`, p = pats.get(k) ?? { route: t.route, stops: ids, n: 0 };
    p.n += w; pats.set(k, p);
    if (w) for (let i = 1; i < l.length; i++) {
      const last = i === l.length - 1, from = l[i - 1][3], to = last ? l[i][2] : l[i][3]; if (from === null || to === null || to < from) continue;
      const q = `${t.route}\u0001${ids[i - 1]}\u0001${ids[i]}`, v = pairs.get(q) ?? { s: 0, n: 0, m: 0 };
      v.s += (to - from) * w; v.n += w; if (freq ? w >= 1 : from >= 36000 && from < 54000) v.m += w; pairs.set(q, v);
    }
  }
  const need = new Set([...seq.values()].flat().map((x) => x[1])), stops: OfficialData['stops'] = {}, up = new Map<string, string>(), names = new Map<string, string>();
  await rows(zip, 'stops.txt', '-', () => true, (g) => { const id = g('stop_id'); names.set(id, g('stop_name')); if (!need.has(id)) return; stops[id] = { name: g('stop_name'), c: [Number(g('stop_lon')), Number(g('stop_lat'))] }; if (g('parent_station')) up.set(id, g('parent_station')); });
  for (const [id, p] of up) { const n = names.get(p); if (n && n !== stops[id].name) stops[id].alt = [n]; }
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const span = [...days.keys()].sort();
  return { key, day, from: span[0] ?? '', until: span.at(-1) ?? '', retrieved: fetchedOn(f), routes, stops, patterns: [...pats.values()].map((p) => ({ ...p, n: r3(p.n) })), pairs: [...pairs].map(([k, v]) => { const [r, a, b] = k.split('\u0001'); return [r, a, b, Math.round(v.s / v.n), r3(v.n), r3(v.m)]; }) };
}

const today = () => new Date().toISOString().slice(0, 10);
const TFL = 'https://api.tfl.gov.uk';
/** Transport for London: station order per direction, and scheduled running times from each terminus. No key needed. */
async function tfl(): Promise<OfficialData> {
  // Without a key TfL allows about 50 requests a minute.
  const get = async <T>(p: string, name: string) => { const c = join(CACHE, `tfl/${name}.json`); if (!existsSync(c)) await sleep(1300); return JSON.parse((await cachedFetch(TFL + p, `tfl/${name}.json`, { maxAgeDays: 60, retries: 6 })).toString()) as T; };
  const lines = await get<{ id: string; name: string; modeName: string }[]>('/Line/Mode/tube,dlr,elizabeth-line,overground', 'lines');
  const out: OfficialData = { key: 'tfl', day: '', from: '', until: '', retrieved: today(), routes: {}, stops: {}, patterns: [], pairs: [] };
  interface Seq { stations: { id: string; name: string; lat: number; lon: number }[]; stopPointSequences: { stopPoint: { id: string; name: string; lat: number; lon: number }[] }[]; orderedLineRoutes: { naptanIds: string[] }[] }
  interface Table { timetable?: { routes: { stationIntervals: { id: string; intervals: { stopId: string; timeToArrival: number }[] }[]; schedules: { name: string; knownJourneys: { hour: string; intervalId: number }[] }[] }[] } }
  await pool(lines, 1, async (l) => {
    out.routes[l.id] = { ref: l.name, long: l.name, color: '', type: l.modeName === 'tube' ? 1 : l.modeName === 'dlr' ? 0 : 2, agency: 'Transport for London' };
    const starts = new Set<string>();
    for (const dir of ['outbound', 'inbound']) {
      const s = await get<Seq>(`/Line/${l.id}/Route/Sequence/${dir}?serviceTypes=Regular`, `${l.id}-${dir}`);
      for (const q of [...s.stations, ...s.stopPointSequences.flatMap((x) => x.stopPoint)]) out.stops[q.id] = { name: q.name.replace(/ (Underground|Rail|DLR|Overground) Station$/i, '').replace(/ Station$/, ''), c: [q.lon, q.lat] };
      for (const r of s.orderedLineRoutes) { out.patterns.push({ route: l.id, stops: r.naptanIds, n: 100 }); starts.add(`${r.naptanIds[0]}|${dir}`); }
    }
    const sum = new Map<string, [number, number]>();
    for (const st of starts) {
      const [from, dir] = st.split('|'); let t: Table; try { t = await get<Table>(`/Line/${l.id}/Timetable/${from}?direction=${dir}`, `${l.id}-${from}-${dir}-times`); } catch { continue; }
      for (const r of t.timetable?.routes ?? []) for (const si of r.stationIntervals) {
        // Weight each interval pattern by the weekday journeys between 10:00 and 15:00 that use it.
        const n = r.schedules.filter((x) => /monday|daily/i.test(x.name)).flatMap((x) => x.knownJourneys).filter((j) => String(j.intervalId) === si.id && +j.hour >= 10 && +j.hour < 15).length; if (!n) continue;
        let a = from, ta = 0; for (const i of si.intervals) { const k = `${a}\u0001${i.stopId}`, v = sum.get(k) ?? [0, 0]; v[0] += (i.timeToArrival - ta) * 60 * n; v[1] += n; sum.set(k, v); a = i.stopId; ta = i.timeToArrival; }
      }
    }
    for (const [k, [s, n]] of sum) { const [a, b] = k.split('\u0001'); out.pairs.push([l.id, a, b, Math.round(s / n), n, n]); }
  });
  return out;
}
/** MTR Hong Kong: station order for heavy rail and Light Rail. No positions or times, so stations are matched by name. */
async function mtr(): Promise<OfficialData> {
  const out: OfficialData = { key: 'mtr', day: '', from: '', until: '', retrieved: today(), routes: {}, stops: {}, patterns: [], pairs: [] };
  for (const [file, type, code, prefix] of [['mtr_lines_and_stations', 1, 'Station ID', 'm'], ['light_rail_routes_and_stops', 0, 'Stop ID', 'l']] as const) {
    const rs = parseCsv((await cachedFetch(`https://opendata.mtr.com.hk/data/${file}.csv`, `mtr/${file}.csv`, { maxAgeDays: 60 })).toString()), by = new Map<string, Record<string, string>[]>();
    for (const r of rs) { if (!r['Line Code']) continue; const k = `${r['Line Code']}|${r.Direction}`; by.set(k, [...(by.get(k) ?? []), r]); out.stops[prefix + r[code]] = { name: r['English Name'], alt: [r['Chinese Name']], c: null }; }
    for (const [k, l] of by) { const ref = k.split('|')[0]; out.routes[ref] = { ref, long: ref, color: '', type, agency: 'MTR' }; out.patterns.push({ route: ref, stops: l.sort((a, b) => Number(a.Sequence) - Number(b.Sequence)).map((x) => prefix + x[code]), n: 100 }); }
  }
  return out;
}

const loading = new Map<string, Promise<OfficialData>>();
/** Load one source, reading each file once for all networks that use it. */
export function official(f: Feed, all: Feed[]): Promise<OfficialData> {
  const key = feedKey(f), had = loading.get(key); if (had) return had;
  const p = (async () => {
    if (key === 'tfl') return tfl();
    if (key === 'mtr') return mtr();
    const types = new Set(all.filter((x) => feedKey(x) === key).flatMap((x) => x.types)), zip = await fetchFeed(f);
    const cache = join(CACHE, `stage/official/${key}.json`), tag = `${VERSION}|${[...types].sort((a, b) => a - b).join(',')}|${statSync(zip).mtimeMs}`;
    if (existsSync(cache)) { const c = readJson<{ tag: string; data: OfficialData }>(cache); if (c.tag === tag) return c.data; }
    const data = await gtfs(f, types); writeJson(cache, { tag, data }, false); return data;
  })();
  loading.set(key, p); return p;
}
