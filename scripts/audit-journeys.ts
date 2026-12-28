/**
 * An independent check of the planner. For each journey below, a separate search runs over every single train in the
 * operator's timetable (an ordinary Wednesday, leaving every five minutes from 10:00 to 11:00) and never touches our
 * lines, services or transfers. Then the two answers are compared: minutes, lines, stops and direction.
 *   npx tsx scripts/audit-journeys.ts [network ...]      writes data/catalog/journey-audit.json
 */
import { join } from 'node:path';
import { alike, plain } from '../src/core/compare.ts';
import { haversine } from '../src/core/geo.ts';
import { Router, type RideLeg } from '../src/core/routing.ts';
import type { LonLat, NetworkDoc, Station } from '../src/core/schema.ts';
import { fold } from '../src/core/text.ts';
import { DAYS, Timetable, type TimetableDoc } from '../src/core/timetable.ts';
import { existsSync } from 'node:fs';
import { feedKey, feedRegister, zipPath } from './pipeline/feeds.ts';
import { DATA, pool, readJson, writeJson } from './pipeline/lib.ts';
import { sections } from './pipeline/match.ts';
import { table } from './pipeline/official.ts';
import { readTrips } from './pipeline/trips.ts';

export const JOURNEYS: Record<string, [string, string][]> = {
  paris: [['Châtelet - Les Halles', 'La Défense - Grande Arche'], ['Gare du Nord', 'Montparnasse-Bienvenüe'], ['Nation', 'Trocadéro'], ['Boulogne - Jean Jaurès', "Gare d'Austerlitz"]],
  berlin: [['Alexanderplatz', 'Zoologischer Garten'], ['Pankow', 'Potsdamer Platz'], ['Warschauer Straße', 'Flughafen BER - Terminal 1-2'], ['Osloer Straße', 'Mehringdamm']],
  leipzig: [['Leipzig Hauptbahnhof', 'Leipzig-Connewitz'], ['Leipzig Markt', 'Halle (Saale) Hauptbahnhof']],
  'new-york': [['Times Square-42nd Street', 'Coney Island-Stillwell Avenue'], ['Grand Central-42nd Street', '161st Street-Yankee Stadium'], ['Court Square', '14th Street-Union Square'], ['Howard Beach-JFK Airport', 'World Trade Center']],
  tokyo: [['Shinjuku', 'Motoyawata'], ['Oshiage', 'Nishi-magome'], ['Tochomae', 'Daimon']],
  chicago: [["O'Hare", 'Clark/Lake'], ['Howard', '95th/Dan Ryan'], ['Midway', 'Roosevelt']], boston: [['Alewife', 'Airport Station'], ['Forest Hills', 'Harvard']], toronto: [['Finch', 'Kennedy']], montreal: [['Côte-Vertu', 'Honoré-Beaugrand']], vancouver: [['YVR-Airport', 'Metrotown']],
  'mexico-city': [['Pantitlán', 'Chapultepec'], ['Indios Verdes', 'Coyoacán']], 'sao-paulo': [['Jabaquara - Comitê Paralímpico Brasileiro', 'Palmeiras-Barra Funda']],
  sydney: [['Central', 'Bondi Junction'], ['Chatswood', 'Parramatta']], perth: [['Joondalup', 'Perth Underground']], bangkok: [['Mo Chit', 'Siam'], ['Suvarnabhumi', 'Phaya Thai']], hyderabad: [['Miyapur', 'L. B. Nagar'], ['Raidurg', 'Mahatma Gandhi Bus Station']], kochi: [['Aluva', 'Ernakulam South']],
  budapest: [['Keleti pályaudvar', 'Kőbánya-Kispest'], ['Örs vezér tere', 'Batthyány tér']], vienna: [['Heiligenstadt', 'Südtiroler Platz – Hauptbahnhof'], ['Seestadt', 'Westbahnhof']], prague: [['Dejvická', 'Háje']], warsaw: [['Kabaty', 'Rondo Daszyńskiego']], madrid: [['Aeropuerto T4', 'Sol'], ['Príncipe Pío', 'Pacífico']], milan: [['Duomo', 'Garibaldi FS'], ['Rho Fiera', 'Centrale FS']],
  athens: [['Syntagma', 'Piraeus']], sofia: [['Serdika', 'Sofia Airport']], brussels: [['Gare Centrale', 'Heysel']], amsterdam: [['Centraal Station', 'Zuid']], copenhagen: [['Nørreport', 'Københavns Lufthavn']], lisbon: [['Aeroporto', 'Baixa-Chiado']], munich: [['Marienplatz', 'Flughafen München'], ['Odeonsplatz', 'Sendlinger Tor']], hamburg: [['Jungfernstieg', 'Hamburg Airport (Flughafen)']], bucharest: [['Gara de Nord 1', 'Piața Victoriei 1']], lausanne: [['Lausanne-Flon', 'Renens-Gare']], turin: [['Porta Nuova', 'Fermi']], stuttgart: [['Stuttgart Hauptbahnhof (tief)', 'Flughafen/Messe']], helsinki: [['Rautatientori', 'Matinkylä']],
};
interface Side { min: number; lines: string[]; stops: number; towards: string }
/** Which of our lines each ride of the reference search can stand for. */
type Found = Side & { ours: Set<string>[] }
export interface Audit { network: string; from: string; to: string; ours: Side; timetable: Side & { low: number; high: number }; day: string; source: string; sameLines: boolean; sameDirection: boolean; ok: boolean; note?: string }
const only = process.argv.slice(2), all = feedRegister(), today = new Date().toISOString().slice(0, 10), problems: string[] = [];
const names = (s: Station) => [...new Set([...Object.values(s.names), ...s.altNames])];

async function audit(id: string, pairs: [string, string][]): Promise<Audit[]> {
  const net = readJson<NetworkDoc>(join(DATA, `networks/${id}.json`)), tf = join(DATA, `timetables/${id}.json`), router = new Router(net, existsSync(tf) ? new Timetable(readJson<TimetableDoc>(tf)) : undefined);
  const find = (q: string) => net.stations.filter((s) => s.status === 'open' && router.linesAt(s.id).length && names(s).some((n) => fold(n) === fold(q))).sort((a, b) => router.linesAt(b.id).length - router.linesAt(a.id).length)[0];
  // ---- the operator's trains
  const stops = new Map<string, { name: string; c: LonLat; parent: string }>(), routes = new Map<string, string>(), links = new Map<string, [string, number][]>(), sources: string[] = []; let day = '';
  type Con = { trip: number; from: string; to: string; leave: number; arrive: number; i: number }; const cons: Con[] = [], trips: { route: string; calls: string[] }[] = [];
  for (const f of all.filter((x) => x.network === id)) {
    const zip = zipPath(f), types = new Set(f.types), key = feedKey(f) + ':'; if (!existsSync(zip)) continue; const d = await readTrips(f, types); if (!d.dates.weekday) continue; day ||= d.dates.weekday; sources.push(f.publisher);
    const used = new Set(d.trips.flatMap((t) => t.stops.map((s) => s.id)));
    for (const s of await table(zip, 'stops.txt')) if (used.has(s.stop_id)) stops.set(key + s.stop_id, { name: s.stop_name, c: [Number(s.stop_lon), Number(s.stop_lat)], parent: s.parent_station ? key + s.parent_station : '' });
    for (const r of await table(zip, 'routes.txt')) routes.set(key + r.route_id, (r.route_short_name || r.route_long_name || '').trim());
    for (const t of await table(zip, 'transfers.txt').catch(() => [])) if (used.has(t.from_stop_id) && used.has(t.to_stop_id) && t.from_stop_id !== t.to_stop_id && t.transfer_type !== '3') links.set(key + t.from_stop_id, [...(links.get(key + t.from_stop_id) ?? []), [key + t.to_stop_id, Math.max(60, Number(t.min_transfer_time) || 120)]]);
    for (const t of d.trips) { if (!t.days.includes(DAYS.indexOf('weekday'))) continue; for (const s of t.starts) { if (t.stops[0].leave + s > 15 * 3600 || t.stops.at(-1)!.arrive + s < 10 * 3600) continue; const n = trips.push({ route: key + t.route, calls: t.stops.map((x) => key + x.id) }) - 1; for (let i = 1; i < t.stops.length; i++) { const leave = t.stops[i - 1].leave + s; if (leave >= 36000) cons.push({ trip: n, from: key + t.stops[i - 1].id, to: key + t.stops[i].id, leave, arrive: t.stops[i].arrive + s, i }); } } }
  }
  cons.sort((a, b) => a.leave - b.leave || a.i - b.i);
  // Platforms of one station, or close together: two to four minutes on foot.
  const grid = new Map<string, string[]>(), cell = (c: LonLat) => [Math.round(c[0] * 250), Math.round(c[1] * 250)]; for (const [k, s] of stops) { const g = cell(s.c).join(); grid.set(g, [...(grid.get(g) ?? []), k]); }
  /** "St George Station - Eastbound Platform" is one half of an interchange. The part after the dash names the platform. */
  const place = (n: string) => n.replace(/\s+-\s+.*platform.*$/i, '');
  const walk = (k: string): [string, number][] => { const s = stops.get(k)!, [x, y] = cell(s.c), out = new Map<string, number>(links.get(k) ?? []); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const o of grid.get(`${x + a},${y + b}`) ?? []) { if (o === k || out.has(o)) continue; const t = stops.get(o)!, m = haversine(s.c, t.c); if ((s.parent && s.parent === t.parent) || (m < 220 && alike(plain(place(s.name)), plain(place(t.name))) > 0.7)) out.set(o, 90 + m / 1.1); } return [...out]; }, foot = new Map<string, [string, number][]>(); for (const k of stops.keys()) foot.set(k, walk(k));
  const at = (s: Station) => [...stops].filter(([, x]) => { const m = haversine(x.c, s.coord), n = Math.max(...names(s).map((q) => alike(plain(q), plain(x.name)))); return m < 700 && (n >= 0.8 || (m < 120 && n >= 0.4)); }).map(([k]) => k);
  const section = sections(net, { stops: Object.fromEntries(stops), routes: Object.fromEntries([...routes].map(([k, r]) => [k, { ref: r, long: r, color: '', type: 1, agency: '' }])) });
  const search = (from: Set<string>, to: Set<string>, start: number): Found | null => {
    const best = new Map<string, number>(), prev = new Map<string, { con?: Con; on?: Con; walk?: string }>(), aboard = new Map<number, Con>(); for (const k of from) best.set(k, start);
    let goal = '', end = Infinity;
    for (const c of cons) { if (c.leave < start) continue; if (c.leave > end) break; if (!aboard.has(c.trip)) { const t = best.get(c.from); if (t === undefined || t > c.leave) continue; aboard.set(c.trip, c); }
      if (c.arrive < (best.get(c.to) ?? Infinity)) { best.set(c.to, c.arrive); prev.set(c.to, { con: c, on: aboard.get(c.trip) }); if (to.has(c.to) && c.arrive < end) { end = c.arrive; goal = c.to; } for (const [o, sec] of foot.get(c.to) ?? []) if (c.arrive + sec < (best.get(o) ?? Infinity)) { best.set(o, c.arrive + sec); prev.set(o, { walk: c.to }); if (to.has(o) && c.arrive < end) { end = c.arrive; goal = c.to; } } } }
    if (!goal) return null; const rides: { on: Con; off: Con }[] = []; let k = goal; for (let n = 0; n < 40; n++) { const p = prev.get(k); if (!p) break; if (p.walk) { k = p.walk; continue; } rides.unshift({ on: p.on!, off: p.con! }); k = p.on!.from; }
    if (!rides.length) return null; const last = trips[rides[0].on.trip].calls.at(-1)!;
    const mine = rides.map((r) => { const t = trips[r.on.trip]; let set = undefined as Set<string> | undefined, strange = 0; for (let i = r.on.i; i <= r.off.i; i++) { const h = section(t.route, t.calls[i - 1], t.calls[i]); if (!h) { strange++; continue; } const next: Set<string> = new Set(h.lines); set = set ? new Set([...set].filter((x) => next.has(x))) : next; }
      // A tram beside the metro may share a stop or two with it. Most of the ride has to be on the line.
      return set && strange * 3 <= r.off.i - r.on.i + 1 ? set : new Set<string>(); });
    return { ours: mine, min: Math.round((end - rides[0].on.leave) / 60), lines: rides.map((r) => routes.get(trips[r.on.trip].route) ?? ''), stops: rides.reduce((s, r) => s + r.off.i - r.on.i + 1, 0), towards: stops.get(last)!.name };
  };
  const out: Audit[] = [];
  for (const [a, b] of pairs) {
    const A = find(a), B = find(b); if (!A || !B) { problems.push(`${id}: we have no open station called ${A ? b : a}`); continue; }
    const sa = new Set(at(A)), sb = new Set(at(B)); if (!sa.size || !sb.size) { problems.push(`${id}: the timetable has no stop for ${sa.size ? b : a}`); continue; }
    const runs = Array.from({ length: 13 }, (_, i) => search(sa, sb, 36000 + i * 300)).filter((x): x is Found => !!x).sort((x, y) => x.min - y.min); if (!runs.length) { problems.push(`${id}: the timetable has no way from ${a} to ${b}`); continue; }
    const j = router.plan(A.id, B.id, { when: { weekday: 3, minute: 630 } }).journeys[0]; if (!j) { problems.push(`${id}: we find no way from ${a} to ${b}`); continue; }
    const rides = j.legs.filter((l): l is RideLeg => l.kind === 'ride'), nm = (x: string) => { const s = net.stations.find((q) => q.id === x)!; return s.names.en ?? s.names.local; }, ref = (l: string) => net.lines.find((x) => x.id === l)!.ref;
    // The usual answer of the timetable, and any answer it gives that uses our lines.
    const same = (x: Found) => x.ours.length === rides.length && x.ours.every((l, i) => [rides[i].lineId, ...rides[i].also].some((q) => l.has(q)));
    const match = runs.filter(same), pick = match.length ? match : runs, mid = pick[pick.length >> 1], ends = rides[0].towards.map((x) => net.stations.find((q) => q.id === x)!), way = (x: Found) => !!rides[0].loop || ends.some((s) => names(s).some((n) => alike(plain(n), plain(x.towards)) >= 0.6));
    const ours = Math.round((j.seconds - (rides[0] ? rides[0].waitSec : 0)) / 60), gap = Math.abs(ours - mid.min);
    // Short workings end before our termini, so another run on the same line may show the direction.
    out.push({ network: id, from: a, to: b, ours: { min: ours, lines: rides.map((l) => ref(l.lineId)), stops: j.stops, towards: rides[0].loop ?? ends.map((s) => nm(s.id)).slice(0, 3).join(' / ') }, timetable: { min: mid.min, lines: mid.lines, stops: mid.stops, towards: mid.towards, low: pick[0].min, high: pick.at(-1)!.min }, day: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`, source: [...new Set(sources)].join(', '), sameLines: match.length > 0, sameDirection: pick.some(way), ok: gap <= Math.max(4, mid.min * 0.2) || (ours >= pick[0].min - 2 && ours <= pick.at(-1)!.min + 2) });
  }
  return out;
}
const file = join(DATA, 'catalog/journey-audit.json'), ids = Object.keys(JOURNEYS).filter((x) => !only.length || only.includes(x)), res: Audit[] = [];
await pool(ids, 3, async (id) => { try { res.push(...await audit(id, JOURNEYS[id])); } catch (e) { problems.push(`${id}: ${String((e as Error).stack).slice(0, 200)}`); } });
const keep = only.length && existsSync(file) ? readJson<{ results: Audit[] }>(file).results.filter((x) => !only.includes(x.network)) : [], results = [...keep, ...res].sort((a, b) => a.network.localeCompare(b.network) || a.from.localeCompare(b.from));
writeJson(file, { checked: today, results });
for (const r of res.sort((a, b) => Number(a.ok && a.sameLines) - Number(b.ok && b.sameLines))) console.log(`${r.ok ? ' ' : 'X'}${r.sameLines ? ' ' : 'L'}${r.sameDirection ? ' ' : 'D'} ${r.network} ${r.from} > ${r.to}: ${r.ours.min} min ${r.ours.lines.join('+')} ${r.ours.stops} st [${r.ours.towards}] | ${r.timetable.min} (${r.timetable.low}-${r.timetable.high}) ${r.timetable.lines.join('+')} ${r.timetable.stops} st [${r.timetable.towards}]`);
for (const p of problems) console.log('? ' + p); console.log(`${res.length} journeys, ${res.filter((r) => r.ok).length} within tolerance, ${res.filter((r) => r.sameLines).length} on the same lines`);
