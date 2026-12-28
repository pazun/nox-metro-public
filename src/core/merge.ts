/** Bringing a new dataset or an imported file into a network that somebody has edited. */
import { sync } from './editor/ops.ts';
import { haversine } from './geo.ts';
import type { Bundle, NetworkDoc } from './schema.ts';
import { fold } from './text.ts';

/** Both sides changed the same thing. The editor's value is kept and the clash is shown. */
export interface Clash { what: 'network' | 'line' | 'station' | 'service' | 'transfer' | 'time'; label: string; fields: string[] }
type Obj = Record<string, unknown>;
/** Key order differs between files, so compare by content. */
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Obj).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canon(x)])) : v);
const eq = (a: unknown, b: unknown) => a === b || JSON.stringify(canon(a)) === JSON.stringify(canon(b));

function fields(base: Obj | undefined, mine: Obj, next: Obj, skip: string[] = []): { value: Obj; clash: string[] } {
  const value: Obj = {}, clash: string[] = [];
  for (const k of new Set([...Object.keys(next), ...Object.keys(mine)])) {
    const mineNew = !base || !eq(mine[k], base[k]), nextNew = !base || !eq(next[k], base[k]);
    const v = skip.includes(k) || !mineNew ? next[k] : mine[k];
    if (mineNew && nextNew && !skip.includes(k) && !eq(mine[k], next[k])) clash.push(k);
    if (v !== undefined) value[k] = v;
  }
  return { value, clash };
}

/** Three-way merge: takes what the dataset changed since `base` and keeps what the editor changed. */
export function merge(base: Bundle, mine: Bundle, next: Bundle): { bundle: Bundle; clashes: Clash[] } {
  const B = base.network, M = mine.network, N = next.network, clashes: Clash[] = [];
  const name = new Map([...B.stations, ...N.stations, ...M.stations].map((s) => [s.id, s.names.en ?? s.names.local])), ref = new Map([...B.lines, ...N.lines, ...M.lines].map((l) => [l.id, l.ref])), st = (i: string) => name.get(i) ?? i;
  const list = <T>(what: Clash['what'] | null, b: T[], m: T[], n: T[], key: (t: T) => string, label: (t: T) => string): T[] => {
    const inB = new Map(b.map((t) => [key(t), t])), inM = new Map(m.map((t) => [key(t), t])), inN = new Map(n.map((t) => [key(t), t])), out: T[] = [];
    const clash = (t: T, f: string[]) => { if (what && f.length) clashes.push({ what, label: label(t), fields: f }); };
    for (const [k, t] of inN) {
      const old = inB.get(k), own = inM.get(k);
      if (own) { const r = fields(old as Obj | undefined, own as Obj, t as Obj); clash(own, r.clash); out.push(r.value as T); }
      else if (!old) out.push(t);
      else if (!eq(old, t)) clash(t, ['deleted here']);
    }
    for (const [k, t] of inM) if (!inN.has(k)) { const old = inB.get(k); if (!old) out.push(t); else if (!eq(old, t)) { clash(t, ['no longer in the dataset']); out.push(t); } }
    return out;
  };
  const pair = (t: { from: string; to: string }) => (t.from < t.to ? `${t.from}|${t.to}` : `${t.to}|${t.from}`), hop = (t: { lineId: string; from: string; to: string }) => `${t.lineId}|${t.from}|${t.to}`, own = (t: { id: string }) => t.id;
  const lists = ['lines', 'stations', 'services', 'segments', 'transfers', 'sources', 'operators'], top = fields(B as never, M as never, N as never, [...lists, 'coverage', 'id', 'schemaVersion', 'notices']);
  if (top.clash.length) clashes.push({ what: 'network', label: 'Network details', fields: top.clash });
  const net = { ...top.value, coverage: fields(B.coverage as never, M.coverage as never, N.coverage as never, ['updated', 'checks']).value } as unknown as NetworkDoc;
  net.lines = list('line', B.lines, M.lines, N.lines, own, (l) => `Line ${l.ref}`);
  net.stations = list('station', B.stations, M.stations, N.stations, own, (s) => st(s.id));
  const line = new Set(net.lines.map(own));
  net.services = list('service', B.services, M.services, N.services, own, (s) => `Line ${ref.get(s.lineId) ?? s.lineId}, ${st(s.stations[0])} to ${st(s.stations.at(-1)!)}`).filter((s) => line.has(s.lineId));
  // A service kept from one side can call at a station that the other side removed. Bring the station back.
  const have = new Set(net.stations.map(own)), spare = new Map([...N.stations, ...M.stations].map((s) => [s.id, s]));
  for (const s of net.services) for (const id of s.stations) if (!have.has(id) && spare.has(id)) { have.add(id); net.stations.push(spare.get(id)!); clashes.push({ what: 'station', label: st(id), fields: ['kept, because a service still calls here'] }); }
  const runs = new Set(net.services.flatMap((s) => s.stations.slice(1).flatMap((x, i) => [`${s.lineId}|${s.stations[i]}|${x}`, `${s.lineId}|${x}|${s.stations[i]}`])));
  net.segments = list('time', B.segments, M.segments, N.segments, hop, (s) => `Running time ${st(s.from)} to ${st(s.to)}`).filter((s) => runs.has(hop(s)));
  net.transfers = list('transfer', B.transfers, M.transfers, N.transfers, pair, (t) => `Transfer ${st(t.from)} to ${st(t.to)}`).filter((t) => have.has(t.from) && have.has(t.to));
  net.sources = list(null, B.sources, M.sources, N.sources, own, (s) => s.title);
  net.operators = list(null, B.operators, M.operators, N.operators, own, (o) => o.name);
  net.id = M.id;
  const shapes = fields(base.geometry.shapes as never, mine.geometry.shapes as never, next.geometry.shapes as never).value as Bundle['geometry']['shapes'];
  return { bundle: { network: net, geometry: { ...next.geometry, networkId: M.id, shapes: Object.fromEntries(Object.entries(shapes).filter(([k]) => runs.has(k))) }, layout: mine.layout }, clashes };
}

/** Take over the new data and keep the current diagram: known symbols stay where they are, new stations get a place beside their neighbours. */
export function keepDiagram(current: Bundle, incoming: Bundle): Bundle {
  return current.layout.nodes.length ? sync(current, { ...incoming, layout: current.layout }) : incoming;
}

/**
 * An imported file has its own identifiers. Give its stations and lines the identifiers of the current network where they
 * are clearly the same: a station with the same name within 600 m, a line with the same code.
 */
export function alignIds(current: Bundle, incoming: Bundle): Bundle {
  const C = current.network, I = incoming.network, st = new Map<string, string>(), ln = new Map<string, string>(), taken = new Set<string>();
  const ids = new Set(C.stations.map((s) => s.id));
  for (const s of I.stations) if (ids.has(s.id)) { st.set(s.id, s.id); taken.add(s.id); }
  const names = (s: NetworkDoc['stations'][number]) => [...Object.values(s.names), ...s.altNames].map((x) => fold(x!)).filter(Boolean);
  const by = new Map<string, typeof C.stations>(); for (const s of C.stations) for (const k of new Set(names(s))) by.set(k, [...(by.get(k) ?? []), s]);
  const lineRefs = (n: NetworkDoc) => { const r = new Map(n.lines.map((l) => [l.id, fold(l.ref)])), at = new Map<string, Set<string>>(); for (const s of n.services) for (const x of s.stations) at.set(x, (at.get(x) ?? new Set()).add(r.get(s.lineId) ?? '')); return at; }, cAt = lineRefs(C), iAt = lineRefs(I);
  const pairs: { a: string; b: string; score: number }[] = [];
  for (const s of I.stations) if (!st.has(s.id)) for (const c of new Set(names(s).flatMap((k) => by.get(k) ?? []))) { const d = haversine(s.coord, c.coord); if (d < 600) pairs.push({ a: s.id, b: c.id, score: d - 1000 * [...(iAt.get(s.id) ?? [])].filter((r) => cAt.get(c.id)?.has(r)).length }); }
  for (const p of pairs.sort((x, y) => x.score - y.score)) if (!st.has(p.a) && !taken.has(p.b)) { st.set(p.a, p.b); taken.add(p.b); }
  // Whatever stays unmatched must not collide with an identifier that is already in use for something else.
  for (const s of I.stations) if (!st.has(s.id)) st.set(s.id, s.id);
  const used = new Set<string>(), lineIds = new Set(C.lines.map((l) => l.id));
  for (const l of I.lines) { const same = lineIds.has(l.id) ? l.id : C.lines.find((c) => fold(c.ref) === fold(l.ref) && c.mode === l.mode)?.id ?? C.lines.find((c) => fold(c.ref) === fold(l.ref))?.id, id = same && !used.has(same) ? same : l.id; used.add(id); ln.set(l.id, id); }
  const S = (i: string) => st.get(i) ?? i, L = (i: string) => ln.get(i) ?? i;
  const calls = new Map(C.services.map((s) => [`${s.lineId}|${s.stations.join('>')}`, s.id])), gone = new Set<string>();
  const services = I.services.map((s) => { const x = { ...s, lineId: L(s.lineId), stations: s.stations.map(S) }, k = calls.get(`${x.lineId}|${x.stations.join('>')}`); if (k && !gone.has(k)) x.id = k; let id = x.id, n = 2; while (gone.has(id)) id = `${x.id}-${n++}`; x.id = id; gone.add(id); return x; });
  return {
    network: { ...I, id: C.id, lines: I.lines.map((l) => ({ ...l, id: L(l.id) })), stations: I.stations.map((s) => ({ ...s, id: S(s.id) })), services, segments: I.segments.map((s) => ({ ...s, lineId: L(s.lineId), from: S(s.from), to: S(s.to) })), transfers: I.transfers.map((t) => ({ ...t, from: S(t.from), to: S(t.to) })) },
    geometry: { ...incoming.geometry, networkId: C.id, shapes: Object.fromEntries(Object.entries(incoming.geometry.shapes).map(([k, v]) => { const [l, a, b] = k.split('|'); return [`${L(l)}|${S(a)}|${S(b)}`, v]; })) },
    layout: { ...incoming.layout, networkId: C.id, nodes: incoming.layout.nodes.map((n) => ({ ...n, stations: n.stations.map(S) })), edges: incoming.layout.edges.map((e) => ({ ...e, lines: e.lines.map(L) })) },
  };
}
