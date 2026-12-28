/** GTFS import. Reads a zip in memory, lists the rail routes, and builds a network from the ones chosen. */
import { unzipSync } from 'fflate';
import { emptyBundle } from '../editor/ops.ts';
import { closest, encodePolyline, haversine, projector, simplify } from '../geo.ts';
import { segKey, type Bundle, type Line, type LonLat, type Mode, type Names, type NetworkDoc, type Service, type Station } from '../schema.ts';
import { assignedColor, centerOf, fillTimes, inferTransfers, slug, uniqueId, type ImportIssue, type ImportResult } from './build.ts';
import { gtfsTime, parseCsv, splitCsvLine } from './csv.ts';

export interface GtfsRoute { id: string; short: string; long: string; type: number; color: string; agency: string; trips: number; suggested: boolean; mode: Mode }
export interface GtfsFeed { files: Record<string, Uint8Array>; publisher: string; version: string; routes: GtfsRoute[]; skipped: number }
const FILES = ['agency.txt', 'routes.txt', 'trips.txt', 'stops.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'transfers.txt', 'shapes.txt', 'feed_info.txt'];
const text = (u?: Uint8Array) => (u ? new TextDecoder().decode(u) : '');
/** Row by row without building one huge string: stop_times can be hundreds of megabytes. */
export function eachRow(u: Uint8Array | undefined, cols: string[], fn: (v: string[]) => void) {
  if (!u) return;
  const dec = new TextDecoder(); let rest = '', idx: number[] | null = null;
  const line = (l: string) => { if (!l) return; const c = splitCsvLine(l); if (!idx) { const h = c.map((x) => x.replace(/^\ufeff/, '').trim()); idx = cols.map((k) => h.indexOf(k)); return; } fn(idx.map((i) => (i < 0 ? '' : (c[i] ?? '').trim()))); };
  for (let i = 0; i < u.length; i += 1 << 20) { const s = rest + dec.decode(u.subarray(i, i + (1 << 20)), { stream: true }), a = s.split('\n'); rest = a.pop()!; for (const l of a) line(l.endsWith('\r') ? l.slice(0, -1) : l); }
  line((rest + dec.decode()).replace(/\r$/, ''));
}
export function routeMode(t: number): Mode | null {
  if (t === 1 || (t >= 400 && t <= 404)) return 'metro'; if (t === 12 || t === 405) return 'monorail'; if (t === 0 || t === 5 || (t >= 900 && t <= 906)) return 'light_rail'; if (t === 2 || (t >= 100 && t <= 117)) return 'commuter'; if (t === 7 || t === 1400) return 'people_mover';
  return null;
}
export function readGtfs(zip: Uint8Array): GtfsFeed {
  let raw: Record<string, Uint8Array>;
  try { raw = unzipSync(zip, { filter: (f) => FILES.includes(f.name.split('/').pop()!) }); } catch { throw new Error('This file is not a readable zip archive. Download the GTFS feed again and choose the .zip file.'); }
  const files = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.split('/').pop()!, v]));
  const need = ['routes.txt', 'trips.txt', 'stops.txt', 'stop_times.txt'].filter((f) => !files[f]); if (need.length) throw new Error(`This zip is not a complete GTFS feed. Missing: ${need.join(', ')}.`);
  const trips = new Map<string, number>(); eachRow(files['trips.txt'], ['route_id'], ([r]) => trips.set(r, (trips.get(r) ?? 0) + 1));
  const agency = new Map(parseCsv(text(files['agency.txt'])).map((a) => [a.agency_id ?? '', a.agency_name])), info = parseCsv(text(files['feed_info.txt']))[0], all = parseCsv(text(files['routes.txt']));
  const routes = all.flatMap((r): GtfsRoute[] => { const type = Number(r.route_type), mode = routeMode(type); return mode ? [{ id: r.route_id, short: r.route_short_name ?? '', long: r.route_long_name ?? '', type, mode, color: /^[0-9a-f]{6}$/i.test(r.route_color ?? '') ? `#${r.route_color.toLowerCase()}` : '', agency: agency.get(r.agency_id ?? '') ?? [...agency.values()][0] ?? '', trips: trips.get(r.route_id) ?? 0, suggested: (mode === 'metro' || mode === 'monorail') && (trips.get(r.route_id) ?? 0) > 0 }] : []; });
  return { files, publisher: info?.feed_publisher_name || [...agency.values()][0] || 'Unknown publisher', version: info?.feed_version || info?.feed_start_date || '', routes: routes.sort((a, b) => Number(b.suggested) - Number(a.suggested) || (a.short || a.long).localeCompare(b.short || b.long, 'en', { numeric: true })), skipped: all.length - routes.length };
}
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

export function buildGtfs(feed: GtfsFeed, chosen: string[], o: { id: string; city: Names; country: string; license?: string; url?: string }): ImportResult {
  const issues: ImportIssue[] = [], pick = new Set(chosen), f = feed.files;
  const weekday = new Set(parseCsv(text(f['calendar.txt'])).filter((c) => ['tuesday', 'wednesday', 'thursday'].every((d) => c[d] === '1')).map((c) => c.service_id));
  const trip = new Map<string, { route: string; dir: string; service: string; shape: string }>(); eachRow(f['trips.txt'], ['trip_id', 'route_id', 'direction_id', 'service_id', 'shape_id'], ([t, r, d, s, sh]) => { if (pick.has(r)) trip.set(t, { route: r, dir: d, service: s, shape: sh }); });
  const stops = new Map(parseCsv(text(f['stops.txt'])).map((s) => [s.stop_id, s])), parent = (id: string) => { const p = stops.get(id)?.parent_station; return p && stops.has(p) ? p : id; };
  const calls = new Map<string, { seq: number; stop: string; t: number | null }[]>(); eachRow(f['stop_times.txt'], ['trip_id', 'stop_sequence', 'stop_id', 'arrival_time', 'departure_time', 'pickup_type', 'drop_off_type'], ([t, q, s, a, d, pu, dr]) => { if (!trip.has(t) || (pu === '1' && dr === '1')) return; const l = calls.get(t) ?? []; l.push({ seq: +q, stop: parent(s), t: gtfsTime(d) ?? gtfsTime(a) }); calls.set(t, l); });
  interface Pattern { stops: string[]; n: number; shape: string; starts: number[] }
  const pats = new Map<string, Map<string, Pattern>>(), times = new Map<string, number[]>();
  for (const [id, l] of calls) {
    const t = trip.get(id)!; l.sort((a, b) => a.seq - b.seq); const seq = l.filter((c, i) => !i || c.stop !== l[i - 1].stop); if (seq.length < 2) continue;
    const g = `${t.route}|${t.dir}`, k = seq.map((c) => c.stop).join('>'), m = pats.get(g) ?? new Map<string, Pattern>(), p = m.get(k) ?? { stops: seq.map((c) => c.stop), n: 0, shape: t.shape, starts: [] };
    p.n++; if (seq[0].t !== null && weekday.has(t.service)) p.starts.push(seq[0].t); m.set(k, p); pats.set(g, m);
    for (let i = 1; i < seq.length; i++) if (seq[i].t !== null && seq[i - 1].t !== null && seq[i].t! > seq[i - 1].t!) { const h = `${t.route}|${seq[i - 1].stop}|${seq[i].stop}`, a = times.get(h) ?? []; if (a.length < 400) a.push(seq[i].t! - seq[i - 1].t!); times.set(h, a); }
  }
  const sid = new Set<string>(), idOf = new Map<string, string>(), stations: Station[] = [], lid = new Set<string>(), lines: Line[] = [], services: Service[] = [], segments: NetworkDoc['segments'] = [], shapes: Record<string, string> = {}, byRef = new Map<string, string>();
  const station = (stop: string): string => {
    const had = idOf.get(stop); if (had) return had;
    const s = stops.get(stop), id = uniqueId(slug(stop) || 'st', sid), lat = Number(s?.stop_lat), lon = Number(s?.stop_lon), ok = !!s && Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0); idOf.set(stop, id);
    if (!ok) issues.push({ severity: 'error', message: `Stop ${stop} has no position in stops.txt.` });
    stations.push({ id, names: { local: s?.stop_name || stop }, altNames: [], coord: ok ? [+lon.toFixed(6), +lat.toFixed(6)] : [0, 0], status: 'open', ...(s?.stop_code && { code: s.stop_code }), wheelchair: s?.wheelchair_boarding === '1' ? 'yes' : s?.wheelchair_boarding === '2' ? 'no' : 'unknown', ...(s?.wheelchair_boarding && s.wheelchair_boarding !== '0' && { accessibilitySource: 'gtfs' }), entrances: [], sourceIds: [`gtfs:${stop}`] });
    return id;
  };
  const need = new Set<string>();
  for (const r of feed.routes.filter((x) => pick.has(x.id))) {
    const ref = r.short || r.long || r.id, dup = byRef.get(`${ref}|${r.agency}`); let id = dup;
    const dirs = [...pats].filter(([k]) => k.slice(0, k.lastIndexOf('|')) === r.id); if (!dirs.length) { issues.push({ severity: 'warning', message: `${ref} has no trips in this feed and was left out.` }); continue; }
    if (!id) { id = uniqueId(slug(ref) || 'line', lid); byRef.set(`${ref}|${r.agency}`, id); lines.push({ id, ref, names: { local: r.long || ref }, mode: r.mode, status: 'open', style: 'solid', color: r.color || assignedColor(lines.length), ...(!r.color && { colorAssigned: true }), sourceIds: [`gtfs:${r.id}`] }); if (!r.color) issues.push({ severity: 'warning', message: `${ref} has no colour in the feed and got a stand-in.` }); }
    const gaps: number[] = [];
    for (const [, m] of dirs) {
      const all = [...m.values()].sort((a, b) => b.n - a.n), total = all.reduce((s, p) => s + p.n, 0), kept: Pattern[] = [];
      // Rare variants and short workings of a longer pattern add nothing a rider needs.
      for (const p of all) if ((!kept.length || p.n / total >= 0.04) && kept.length < 8 && !kept.some((k) => `>${k.stops.join('>')}>`.includes(`>${p.stops.join('>')}>`))) kept.push(p);
      for (const p of kept.filter((p) => !kept.some((k) => k !== p && k.stops.length > p.stops.length && `>${k.stops.join('>')}>`.includes(`>${p.stops.join('>')}>`)))) {
        const st = p.stops.map(station), k = st.join('>'); if (services.some((s) => s.lineId === id && s.stations.join('>') === k)) continue;
        services.push({ id: `${id}:${services.filter((s) => s.lineId === id).length + 1}`, lineId: id, stations: st, status: 'open', sourceIds: [`gtfs:${r.id}`] }); if (p.shape) need.add(p.shape);
        for (let i = 1; i < st.length; i++) { const t = times.get(`${r.id}|${p.stops[i - 1]}|${p.stops[i]}`); if (t?.length && !segments.some((s) => s.lineId === id && s.from === st[i - 1] && s.to === st[i])) segments.push({ lineId: id, from: st[i - 1], to: st[i], seconds: median(t), basis: 'published', source: 'gtfs' }); }
      }
      const day = all.flatMap((p) => p.starts).filter((t) => t >= 9 * 3600 && t <= 17 * 3600).sort((a, b) => a - b); if (day.length > 4) gaps.push((day.at(-1)! - day[0]) / (day.length - 1));
    }
    const l = lines.find((x) => x.id === id)!; if (gaps.length && !l.headwaySec) { l.headwaySec = Math.max(60, Math.round(Math.min(...gaps))); l.headwayBasis = 'published'; }
  }
  // Track shapes, cut at the stops.
  const pts = new Map<string, [number, LonLat][]>(); if (need.size) eachRow(f['shapes.txt'], ['shape_id', 'shape_pt_sequence', 'shape_pt_lon', 'shape_pt_lat'], ([s, q, x, y]) => { if (need.has(s)) { const l = pts.get(s) ?? []; l.push([+q, [+x, +y]]); pts.set(s, l); } });
  const coord = new Map(stations.map((s) => [s.id, s.coord])), center = centerOf(stations), pr = projector(center);
  for (const [g, m] of pats) for (const p of m.values()) {
    const l = pts.get(p.shape), r = g.slice(0, g.lastIndexOf('|')), line = lines.find((x) => x.sourceIds.includes(`gtfs:${r}`)) ?? lines.find((x) => x.ref === (feed.routes.find((q) => q.id === r)?.short || feed.routes.find((q) => q.id === r)?.long)); if (!l || !line || !p.stops.every((s) => idOf.has(s))) continue;
    const xy = l.sort((a, b) => a[0] - b[0]).map((x) => pr.to(x[1])); let from = 0, prev: { i: number; q: [number, number] } | null = null;
    for (let k = 0; k < p.stops.length; k++) {
      const c = pr.to(coord.get(idOf.get(p.stops[k])!)!); let bi = from, bq: [number, number] = xy[from], bd = Infinity;
      for (let i = Math.max(1, from); i < xy.length; i++) { const [q] = closest(c, xy[i - 1], xy[i]), d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < bd - 1) { bd = d; bi = i; bq = q; } else if (bd < 150 && d > bd + 1500) break; }
      if (prev && bd < 400) { const a = idOf.get(p.stops[k - 1])!, z = idOf.get(p.stops[k])!, key = segKey(line.id, a, z); if (!shapes[key]) { const cut = simplify([prev.q, ...xy.slice(prev.i, bi), bq] as [number, number][], 6).map((v) => pr.from(v)); shapes[key] = encodePolyline(a < z ? cut : cut.reverse()); } }
      prev = bd < 400 ? { i: bi, q: bq } : null; from = Math.max(0, bi - 1);
    }
  }
  const transfers: NetworkDoc['transfers'] = []; for (const t of parseCsv(text(f['transfers.txt']))) { const a = idOf.get(parent(t.from_stop_id)), z = idOf.get(parent(t.to_stop_id)), sec = Number(t.min_transfer_time); if (!a || !z || a === z || t.transfer_type === '3' || transfers.some((x) => (x.from === a && x.to === z) || (x.from === z && x.to === a))) continue; const m = Math.round(haversine(coord.get(a)!, coord.get(z)!)); if (m < 1200) transfers.push({ from: a, to: z, meters: m, seconds: sec > 0 ? sec : Math.round(120 + m / 1.1), basis: sec > 0 ? 'published' : 'estimated', ...(sec > 0 && { source: 'gtfs' }), kind: 'in-station', evidence: 'mapped', wheelchair: 'unknown' }); }
  if (!lines.length) issues.push({ severity: 'error', message: 'None of the chosen routes has trips. Choose other routes, or a feed that covers the current period.' });
  const b: Bundle = emptyBundle({ id: o.id, city: o.city, country: o.country, center });
  b.geometry.shapes = shapes;
  b.network = fillTimes({ ...b.network, lines, stations, services, segments, transfers: inferTransfers(stations, transfers), operators: [...new Set(feed.routes.filter((r) => pick.has(r.id)).map((r) => r.agency).filter(Boolean))].map((name, i) => ({ id: `op-${i + 1}`, name })), sources: [{ id: 'gtfs', title: `${feed.publisher}: GTFS timetable`, url: o.url || undefined, license: o.license || 'Set the licence of this feed', retrieved: new Date().toISOString().slice(0, 10), ...(feed.version && { note: `Feed version ${feed.version}` }) }] });
  return { bundle: b, issues, stats: { lines: lines.length, stations: stations.length, services: services.length, publishedTimes: segments.length } };
}
