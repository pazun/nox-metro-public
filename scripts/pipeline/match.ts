/** Finds which of our sections (line, from, to) a pair of consecutive stops in an operator's timetable stands for. */
import { haversine } from '../../src/core/geo.ts';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { fold } from '../../src/core/text.ts';
import type { OfficialRoute, OfficialStop } from './official.ts';

export interface Section { from: string; to: string; lines: string[]; /** The timetable's line name points to exactly one of our lines. */ sure: boolean }
export interface Finder { (route: string, a: string, b: string): Section | null; matched(): string }
export function sections(net: NetworkDoc, d: { stops: Record<string, OfficialStop>; routes: Record<string, OfficialRoute> }): Finder {
  // Lines at the station decide when several stations are close.
  const cache = new Map<string, string[]>(), memo = new Map<string, Section | null>(), segOf = new Map<string, string[]>(), L = new Map(net.lines.map((l) => [l.id, l]));
  for (const s of net.segments) { const k = `${s.from}|${s.to}`; segOf.set(k, [...(segOf.get(k) ?? []), s.lineId]); }
  const near = (sid: string): string[] => {
    const had = cache.get(sid); if (had) return had; const st = d.stops[sid]; let out: string[] = [];
    if (st?.c) { const nm = fold(st.name); out = net.stations.filter((s) => s.status === 'open' && Math.abs(s.coord[1] - st.c![1]) < 0.006).map((s) => ({ s, d: haversine(s.coord, st.c!) - (Object.values(s.names).some((n) => fold(n) === nm || nm.startsWith(fold(n)) || fold(n).startsWith(nm)) ? 260 : 0) })).filter((x) => x.d < 260).sort((a, b) => a.d - b.d).slice(0, 4).map((x) => x.s.id); }
    cache.set(sid, out); return out;
  };
  const find = (rid: string, a: string, b: string): Section | null => {
    let hit: { from: string; to: string; ls: string[] } | null = null;
    for (const x of near(a)) { for (const y of near(b)) { const ls = segOf.get(`${x}|${y}`); if (ls) { hit = { from: x, to: y, ls }; break; } } if (hit) break; }
    if (!hit) return null;
    const r = d.routes[rid], ref = fold(r.ref || r.long), long = fold(r.long);
    const exact = hit.ls.filter((l) => { const m = L.get(l)!, f0 = fold(m.ref); return f0 === ref || long === f0 || long.startsWith(f0 + ' ') || ref === f0.replace(/^(line|linea|m) ?/, '') || ref === f0.replace(/\s/g, '') || Object.values(m.names).some((v) => fold(v) === long); });
    return { from: hit.from, to: hit.to, lines: exact.length ? exact : hit.ls, sure: exact.length === 1 };
  };
  const f = ((rid, a, b) => { const k = `${rid}\u0001${a}\u0001${b}`; let h = memo.get(k); if (h === undefined) { h = find(rid, a, b); memo.set(k, h); } return h; }) as Finder;
  f.matched = () => `${[...cache.values()].filter((x) => x.length).length}/${cache.size}`;
  return f;
}
