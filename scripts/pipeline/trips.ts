/** Reads whole trains from a GTFS file, for an ordinary weekday, Saturday and Sunday. */
import { gtfsTime } from '../../src/core/import/csv.ts';
import { DAYS, type DayKind } from '../../src/core/timetable.ts';
import { fetchFeed, type Feed } from './feeds.ts';
import { rows, table } from './official.ts';

const now = new Date().toISOString().slice(0, 10).replaceAll('-', '');
export const iso = (d: string) => (d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '');
const kind = (d: string): DayKind | null => { const w = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).getUTCDay(); return w === 3 ? 'weekday' : w === 6 ? 'saturday' : w === 0 ? 'sunday' : null; };

/** Days that are holidays somewhere, or on which many cities run a special service. */
const special = (d: string) => { const m = d.slice(4), y = +d.slice(0, 4), a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30, k = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, q = h + k - 7 * Math.floor((a + 11 * h + 22 * k) / 451) + 114, easter = Date.UTC(y, Math.floor(q / 31) - 1, (q % 31) + 1), off = (Date.parse(iso(d)) - easter) / 864e5; return m >= '1224' || m <= '0107' || ['0501', '0508', '0815', '1003', '1031', '1101', '1111', '1225', '0704', '0714', '0602'].includes(m) || (off >= -8 && off <= 1) || off === 49; };
/** The most ordinary date: the usual number of trips, and among those the nearest to today. */
function typical(l: [string, number][]): string | undefined {
  const plain = l.filter(([d]) => !special(d)); if (plain.length) l = plain; if (!l.length) return; const by = new Map<number, string[]>(), top = Math.max(...l.map((x) => x[1]));
  for (const [d, n] of l) if (n > top * 0.4) { const k = Math.round((n / top) * 25); by.set(k, [...(by.get(k) ?? []), d]); }
  const usual = [...by].sort((a, b) => b[1].length - a[1].length || b[0] - a[0])[0][1], far = (d: string) => Math.abs(Date.parse(iso(d)) - Date.parse(iso(now)));
  return usual.sort((a, b) => far(a) - far(b))[0];
}
export interface Trip { id: string; route: string; /** Kinds of day on which it runs, as positions in DAYS. */ days: number[]; /** Start times as seconds to add. Usually just 0; more for trips that repeat every few minutes. */ starts: number[]; stops: { id: string; arrive: number; leave: number }[] }
export interface Trips { timezone: string; dates: Partial<Record<DayKind, string>>; until: string; trips: Trip[] }
/** Every train of an ordinary Wednesday, Saturday and Sunday. */
export async function readTrips(f: Feed, types: Set<number>): Promise<Trips> {
  const zip = await fetchFeed(f), routes = new Set((await table(zip, 'routes.txt')).filter((r) => types.has(Number(r.route_type))).map((r) => r.route_id));
  const timezone = (await table(zip, 'agency.txt'))[0]?.agency_timezone ?? '', all: { id: string; route: string; service: string }[] = [], load = new Map<string, number>();
  await rows(zip, 'trips.txt', 'route_id', (v) => routes.has(v), (g) => { const route = g('route_id'); if (!routes.has(route)) return; const service = g('service_id'); all.push({ id: g('trip_id'), route, service }); load.set(service, (load.get(service) ?? 0) + 1); });
  const on = new Map<string, Set<string>>(), put = (d: string, s: string) => { const x = on.get(d); if (x) x.add(s); else on.set(d, new Set([s])); }, names = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  for (const c of await table(zip, 'calendar.txt')) {
    if (!load.has(c.service_id)) continue; const t = new Date(Date.UTC(+c.start_date.slice(0, 4), +c.start_date.slice(4, 6) - 1, +c.start_date.slice(6, 8)));
    for (let i = 0; i < 800; i++, t.setUTCDate(t.getUTCDate() + 1)) { const d = t.toISOString().slice(0, 10).replaceAll('-', ''); if (d > c.end_date) break; if (c[names[t.getUTCDay()]] === '1' && kind(d)) put(d, c.service_id); }
  }
  await rows(zip, 'calendar_dates.txt', 'service_id', (v) => load.has(v), (g) => { const d = g('date'), s = g('service_id'); if (!kind(d) || !load.has(s)) return; if (g('exception_type') === '1') put(d, s); else on.get(d)?.delete(s); });
  const dates: Trips['dates'] = {}, count = [...on].map(([d, x]): [string, number] => [d, [...x].reduce((a, s) => a + load.get(s)!, 0)]);
  for (const k of DAYS) { const d = typical(count.filter(([d]) => kind(d) === k)); if (d) dates[k] = d; }
  const want = new Map<string, { route: string; days: number[]; every: [number, number, number][] }>();
  for (const t of all) { const days = DAYS.flatMap((k, i) => (dates[k] && on.get(dates[k]!)!.has(t.service) ? [i] : [])); if (days.length) want.set(t.id, { route: t.route, days, every: [] }); }
  for (const q of await table(zip, 'frequencies.txt')) { const a = gtfsTime(q.start_time), b = gtfsTime(q.end_time), h = Number(q.headway_secs); if (a !== null && b !== null && h > 0) want.get(q.trip_id)?.every.push([a, b, h]); }
  const seq = new Map<string, [number, string, number | null, number | null][]>();
  await rows(zip, 'stop_times.txt', 'trip_id', (v) => want.has(v), (g) => { const id = g('trip_id'); if (!want.has(id)) return; const l = seq.get(id), a = gtfsTime(g('arrival_time')), d = gtfsTime(g('departure_time')), x: [number, string, number | null, number | null] = [Number(g('stop_sequence')), g('stop_id'), d ?? a, a ?? d]; if (l) l.push(x); else seq.set(id, [x]); });
  const out: Trip[] = [];
  for (const [id, l] of seq) {
    l.sort((x, y) => x[0] - y[0]); const t = want.get(id)!, t0 = l.find((x) => x[2] !== null)?.[2] ?? 0, starts = t.every.length ? t.every.flatMap(([a, b, h]) => Array.from({ length: Math.min(2000, Math.max(1, Math.ceil((b - a) / h))) }, (_, i) => a + i * h - t0)) : [0];
    // Stops without a time lie between two timed ones.
    for (let i = 1; i < l.length; i++) if (l[i][2] === null) { let j = i; while (j < l.length && l[j][2] === null) j++; if (j < l.length) l[i][2] = l[i][3] = l[i - 1][2]! + (l[j][3]! - l[i - 1][2]!) / (j - i + 1); }
    out.push({ id, route: t.route, days: t.days, starts, stops: l.filter((x) => x[2] !== null).map((x) => ({ id: x[1], arrive: x[3]!, leave: x[2]! })) });
  }
  return { timezone, dates, until: iso([...on.keys()].sort().at(-1) ?? ''), trips: out };
}
