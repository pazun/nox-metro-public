/**
 * Compare a network with an operator's own data, line by line and in both directions: what the operator runs that we
 * lack, and what we show that the operator does not run. Used by the data pipeline; has no access to files.
 */
import { haversine } from './geo.ts';
import type { LonLat, NetworkDoc, Station } from './schema.ts';
import { fold } from './text.ts';

export interface RefRoute { ref: string; long: string }
export interface RefData { routes: Record<string, RefRoute>; stops: Record<string, { name: string; alt?: string[]; c: LonLat | null }>; patterns: { route: string; stops: string[]; n: number }[] }
export interface LineReport {
  line: string; routes: string[];
  /** agree: same stations in the same order. differ: see the lists. */
  verdict: 'agree' | 'differ';
  stations: number; links: number; missingStations: string[]; extraStations: string[]; missingLinks: string[]; extraLinks: string[]; oneWay: string[]; far: string[];
  /** Stations the operator serves on this line that we have on another line only: a different stopping pattern, not a gap in the map. */ elsewhere: string[];
}
export interface Comparison { lines: LineReport[]; unmatchedLines: string[]; unmatchedRoutes: { ref: string; long: string; stops: number }[] }

export const plain = (s: string) => fold(s).replace(/\b(station|metro|subway|u bahnhof|s bahnhof|bahnhof|bhf|stop|platform|tram|estacion|estacio|estacao|stazione|gare|stasjon|stacja|sta)\b/g, ' ').replace(/^(u|s|s u|u s) /, '').replace(/[^\p{L}\p{N}]+/gu, '');
const code = (s: string) => fold(s).replace(/\b(line|linea|linha|ligne|linia|linie|metro|route|the)\b/g, '').replace(/[^\p{L}\p{N}]+/gu, '').replace(/^([a-z]*)0+(?=\d)/, '$1');
/** Share of two-letter pieces that two names have in common, from 0 to 1. */
export function alike(a: string, b: string): number {
  if (!a || !b) return 0; if (a === b) return 1; if (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a) || a.endsWith(b) || b.endsWith(a))) return 0.85;
  const g = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) ?? 0) + 1); } return m; }, x = g(a), y = g(b); let n = 0;
  for (const [k, v] of x) n += Math.min(v, y.get(k) ?? 0);
  return (2 * n) / Math.max(1, a.length + b.length - 2);
}
const namesOf = (s: Station) => [...new Set([...Object.values(s.names), ...s.altNames].map(plain).filter(Boolean))];

/** Platforms of one interchange that are mapped as two stations count as one place. */
function twins(net: NetworkDoc): (id: string) => string {
  const at = new Map(net.stations.map((s) => [s.id, s])), root = new Map<string, string>(), top = (x: string): string => { const r = root.get(x); return r === undefined || r === x ? x : top(r); };
  for (const t of net.transfers) { const a = at.get(t.from), b = at.get(t.to); if (!a || !b || haversine(a.coord, b.coord) > 450) continue; if (namesOf(a).some((x) => namesOf(b).some((y) => alike(x, y) >= 0.8))) { const x = top(a.id), y = top(b.id); if (x !== y) root.set(x, y); } }
  return top;
}

/** Timing points, pocket tracks and depots that some feeds list among the stops. Passengers cannot board there. */
const PRIVATE = /\b(pocket|relief|garage|division|depot|yard|no service|not a public)\b|^[\d\s]+$/i;

export function compareNetwork(net: NetworkDoc, ref: RefData, o: { minor?: number; /** Receives the operator's runs of each line, as our stations. A stop that we lack is null. */ patterns?: (line: string, runs: { ids: (string | null)[]; stops: string[]; n: number }[]) => void } = {}): Comparison {
  const minor = o.minor ?? 0.02, open = new Map(net.stations.filter((s) => s.status === 'open').map((s) => [s.id, s])), same = twins(net), names = new Map([...open.values()].map((s) => [s.id, namesOf(s)]));
  const ofLine = new Map<string, Set<string>>(), runs = new Map<string, string[][]>();
  for (const l of net.lines) if (l.status === 'open') { const r = net.services.filter((s) => s.lineId === l.id && s.status === 'open').map((s) => s.stations.filter((x) => open.has(x))).filter((x) => x.length > 1); if (r.length) { runs.set(l.id, r); ofLine.set(l.id, new Set(r.flat())); } }
  const stopNames = new Map(Object.entries(ref.stops).map(([k, s]) => [k, [s.name, ...(s.alt ?? [])].map(plain)]));
  const memo = new Map<string, { id: string; d: number; sim: number } | null>();
  /** The station of this line that a stop stands for, or null when none is plausible. */
  const find = (stop: string, line: string) => {
    const k = `${line}\u0001${stop}`; if (memo.has(k)) return memo.get(k)!;
    const s = ref.stops[stop]; let best: { id: string; d: number; sim: number; v: number } | null = null;
    if (s) for (const id of ofLine.get(line)!) {
      const st = open.get(id)!, d = s.c ? haversine(s.c, st.coord) : 0; if (d > 2500) continue;
      const sim = Math.max(0, ...stopNames.get(stop)!.flatMap((a) => names.get(id)!.map((b) => alike(a, b))));
      if (s.c ? !(d < 260 || (d < 700 && sim > 0.5) || sim > 0.84) : sim < 0.8) continue;
      const v = d - sim * 700; if (!best || v < best.v) best = { id, d, sim, v };
    }
    memo.set(k, best); return best;
  };
  const byRoute = new Map<string, { stops: string[]; n: number }[]>(); for (const p of ref.patterns) { const l = byRoute.get(p.route) ?? []; l.push(p); byRoute.set(p.route, l); }
  const claim = new Map<string, string[]>(), loose: Comparison['unmatchedRoutes'] = [];
  const all = [...open.values()].map((s) => s.coord), lon = all.map((c) => c[0]), lat = all.map((c) => c[1]), box = [Math.min(...lon) - 0.03, Math.min(...lat) - 0.02, Math.max(...lon) + 0.03, Math.max(...lat) + 0.02];
  for (const [r, ps] of byRoute) {
    const R = ref.routes[r]; if (!R) continue; const stops = [...new Set(ps.flatMap((p) => p.stops))], cs = stops.map((s) => ref.stops[s]?.c).filter((c): c is LonLat => !!c);
    if (cs.length && cs.filter((c) => c[0] > box[0] && c[0] < box[2] && c[1] > box[1] && c[1] < box[3]).length < cs.length * 0.6) continue;
    const rc = code(R.ref), rl = code(R.long); let best: { line: string; v: number } | null = null;
    for (const l of net.lines) {
      const set = ofLine.get(l.id); if (!set) continue;
      const hit = stops.map((s) => find(s, l.id)).filter((x) => x !== null), share = hit.length / stops.length, cover = new Set(hit.map((h) => h.id)).size / set.size;
      const own = [l.ref, ...Object.values(l.names)].map(code).filter(Boolean), named = own.some((c) => c === rc || c === rl) || (rl.length > 3 && own.some((c) => c.length > 3 && (rl.includes(c) || c.includes(rl))));
      if (!(named ? share >= 0.5 : share >= 0.85 && (cover >= 0.45 || (share === 1 && stops.length > 3 && cover >= 0.12)))) continue;
      const v = share + cover + (named ? 0.8 : 0); if (!best || v > best.v) best = { line: l.id, v };
    }
    if (best) claim.set(best.line, [...(claim.get(best.line) ?? []), r]); else if (cs.length || !Object.values(ref.stops).some((s) => s.c)) loose.push({ ref: R.ref, long: R.long, stops: stops.length });
  }
  const anywhere = (name: string) => { const w = plain(name), at = Object.values(ref.stops).filter((s) => s.name === name && s.c).map((s) => s.c!); return [...open.values()].some((s) => at.length ? at.some((c) => { const d = haversine(c, s.coord); return d < 200 || (d < 900 && names.get(s.id)!.some((n) => alike(n, w) > 0.5)); }) : names.get(s.id)!.some((n) => alike(n, w) > 0.9)); };
  const label = (id: string) => { const s = open.get(id)!; return s.names.en ?? s.names.latin ?? s.names.local; }, reports: LineReport[] = [];
  for (const [line, routes] of claim) {
    const set = ofLine.get(line)!, ps = routes.flatMap((r) => byRoute.get(r)!), total = ps.reduce((s, p) => s + p.n, 0) || 1, weight = new Map<string, number>(), offRuns: { ids: (string | null)[]; stops: string[]; n: number }[] = ps.map((p) => ({ ids: p.stops.map((s) => { const f = find(s, line); return f ? same(f.id) : null; }), stops: p.stops, n: p.n }));
    o.patterns?.(line, ps.map((p) => { const st = p.stops.filter((x) => !PRIVATE.test(ref.stops[x]?.name ?? '')); return { stops: st, n: p.n, ids: st.map((x) => find(x, line)?.id ?? null) }; }));
    const lost = new Map<string, number>(), seen = new Set<string>(), far = new Set<string>();
    for (const r of offRuns) {
      r.ids.forEach((id, i) => { const nm = ref.stops[r.stops[i]].name; if (id) { seen.add(id); const f = find(r.stops[i], line)!; if (f.d > 600) far.add(`${label(id)} (${Math.round(f.d)} m)`); } else if (!PRIVATE.test(nm)) lost.set(nm, (lost.get(nm) ?? 0) + r.n); });
      for (let i = 1; i < r.ids.length; i++) { const a = r.ids[i - 1], b = r.ids[i]; if (a && b && a !== b) weight.set(`${a}|${b}`, (weight.get(`${a}|${b}`) ?? 0) + r.n); }
    }
    const ours = runs.get(line)!.map((r) => r.map(same).filter((x, i, a) => x !== a[i - 1])), mine = new Set(ours.flatMap((s) => s.slice(1).map((b, i) => `${s[i]}|${b}`))), has = (m: { has(k: string): boolean }, a: string, b: string) => m.has(`${a}|${b}`) || m.has(`${b}|${a}`);
    // A longer hop past stations that the other side lists is an express or a short working, not a different track.
    const between = (list: (string | null)[][], a: string, b: string) => list.flatMap((s) => { const i = s.indexOf(a), j = s.indexOf(b); return i >= 0 && j >= 0 && Math.abs(i - j) > 1 ? [s.slice(Math.min(i, j) + 1, Math.max(i, j)).filter((x) => x !== null)] : []; });
    // The side with the hop must then also show the skipped stations in between on another run. If it has them somewhere else, the order differs.
    const spans = (list: (string | null)[][], own: (string | null)[][], a: string, b: string) => { const gaps = between(list, a, b); if (!gaps.length) return false; const mid = between(own, a, b), known = new Set(own.flat()); return gaps.some((g) => g.every((x) => !known.has(x)) || mid.some((m) => m.some((x) => g.includes(x)))); };
    const theirs = offRuns.map((r) => r.ids), missingLinks: string[] = [], extraLinks: string[] = [], oneWay: string[] = [], told = new Set<string>();
    for (const [k, n] of weight) { const [a, b] = k.split('|'), u = a < b ? k : `${b}|${a}`; if (told.has(u)) continue; if (!has(mine, a, b)) { if (n / total >= minor && !spans(ours, theirs, a, b)) { told.add(u); missingLinks.push(`${label(a)} to ${label(b)}`); } } else if (!mine.has(k) && n / total >= minor) oneWay.push(`${label(a)} to ${label(b)}`); }
    told.clear(); for (const k of mine) { const [a, b] = k.split('|'), u = a < b ? k : `${b}|${a}`; if (told.has(u) || has(weight, a, b)) continue; told.add(u); if (!spans(theirs, ours, a, b)) extraLinks.push(`${label(a)} to ${label(b)}`); }
    // A stop between two neighbours of ours is an omission, wherever else we have it, when no train of the operator goes straight from one to the other.
    const passed = new Set<string>(); for (const r of offRuns) for (let i = 0, j; i < r.ids.length - 2; i = j) { j = i + 1; if (!r.ids[i]) continue; while (j < r.ids.length && !r.ids[j]) j++; if (j > i + 1 && j < r.ids.length && has(mine, r.ids[i]!, r.ids[j]!) && !has(weight, r.ids[i]!, r.ids[j]!)) for (const x of r.stops.slice(i + 1, j)) passed.add(ref.stops[x].name); }
    const missingStations = [...lost].filter(([, n]) => n / total >= minor).map(([n]) => n), extraStations = [...new Set([...set].map(same))].filter((s) => !seen.has(s)).map(label), elsewhere = missingStations.filter((n) => anywhere(n) && !passed.has(n)); missingStations.splice(0, missingStations.length, ...missingStations.filter((n) => !elsewhere.includes(n)));
    reports.push({ line, routes: routes.map((r) => ref.routes[r].ref || ref.routes[r].long), verdict: missingStations.length + extraStations.length + missingLinks.length + extraLinks.length + oneWay.length ? 'differ' : 'agree', stations: seen.size, links: new Set([...weight.keys()].map((k) => k.split('|').sort().join('|'))).size, missingStations, extraStations, missingLinks, extraLinks, oneWay, far: [...far], elsewhere });
  }
  return { lines: reports.sort((a, b) => a.line.localeCompare(b.line)), unmatchedLines: [...ofLine.keys()].filter((l) => !claim.has(l)), unmatchedRoutes: loose };
}
