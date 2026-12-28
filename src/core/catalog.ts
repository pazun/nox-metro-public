import type { Bundle, CatalogEntry, NetworkDoc } from './schema.ts';

/** Interchanges: places where a rider can change lines, counted once per connected group of stations. */
export function countInterchanges(net: NetworkDoc): number {
  const lines = new Map<string, Set<string>>();
  const open = new Set(net.lines.filter((l) => l.status === 'open').map((l) => l.id));
  for (const s of net.services) if (open.has(s.lineId)) for (const x of s.stations) lines.set(x, (lines.get(x) ?? new Set()).add(s.lineId));
  const p = new Map([...lines.keys()].map((k) => [k, k])), find = (k: string): string => (p.get(k) === k ? k : find(p.get(k)!));
  for (const t of net.transfers) if (p.has(t.from) && p.has(t.to)) p.set(find(t.from), find(t.to));
  const g = new Map<string, Set<string>>();
  for (const [k, l] of lines) { const r = find(k), s = g.get(r) ?? new Set(); l.forEach((x) => s.add(x)); g.set(r, s); }
  return [...g.values()].filter((s) => s.size > 1).length;
}
export function catalogEntry(b: Pick<Bundle, 'network'>, updated: string, metro?: boolean): CatalogEntry {
  const n = b.network, open = n.lines.filter((l) => l.status === 'open');
  const level = (x: string) => open.filter((l) => (l.check?.level ?? 'automatic') === x).length, dates = open.flatMap((l) => l.check?.date ?? []).sort();
  return {
    id: n.id, city: n.city, country: n.country, names: n.names, aliases: n.aliases, center: n.center,
    modes: [...new Set(open.map((l) => l.mode))], colors: [...new Set(open.map((l) => l.color))].slice(0, 24), operators: n.operators.map((o) => o.name), ...(n.opened && { opened: n.opened }),
    counts: { lines: open.length, stations: n.stations.filter((s) => s.status === 'open').length, interchanges: countInterchanges(n), services: n.services.length },
    coverage: n.coverage, publishedTimes: n.segments.length ? +(n.segments.filter((s) => s.basis === 'published').length / n.segments.length).toFixed(3) : 0,
    hasMetro: metro ?? (n.sources.some((s) => s.id === 'wikipedia') || open.some((l) => l.mode === 'metro')), updated,
    evidence: { official: level('official'), crossChecked: level('cross-checked'), automatic: level('automatic'), ...(dates.length && { from: dates[0], to: dates.at(-1) }) },
  };
}
