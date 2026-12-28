/**
 * Step 4c. Second opinion on every network from Wikidata: do its editors list the same neighbouring stations, and do
 * they agree on which stations are closed or not open yet? Written to data/catalog/independent-check.json.
 */
import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { alike, plain } from '../../src/core/compare.ts';
import { haversine } from '../../src/core/geo.ts';
import type { NetworkDoc } from '../../src/core/schema.ts';
import type { WdStation } from './02c-fetch-neighbours.ts';
import { CACHE, DATA, readJson, writeJson } from './lib.ts';

export interface LineSupport { line: string; links: number; confirmed: number; disputed: string[] }
export interface IndependentCheck {
  network: string; links: number; confirmed: number; disputedCount: number; lines: LineSupport[];
  /** Wikidata says closed or not open, we say open. */ maybeClosed: string[]; maybeUnopened: string[]; maybeOpen: string[];
  /** Listed next to one of our stations, open, near by, and absent here. */ maybeMissing: string[];
}
const S = join(CACHE, 'stage'), W = readJson<Record<string, WdStation>>(join(S, 'neighbours.json')), now = new Date().toISOString().slice(0, 10), out: IndependentCheck[] = [];
const DEAD = new Set(['Q11639308', 'Q63065035', 'Q55653430', 'Q56556915', 'Q30108381', 'Q811683', 'Q12377751']);
for (const f of readdirSync(join(S, 'networks')).sort()) {
  const net = readJson<NetworkDoc>(join(S, 'networks', f)), at = new Map(net.stations.map((s) => [s.id, s])), wd = (id: string) => W[at.get(id)?.wikidata ?? ''], nm = (id: string) => { const s = at.get(id)!; return s.names.en ?? s.names.latin ?? s.names.local; };
  /** Wikidata often has one item per line at an interchange, so a neighbour also counts when it is the same place by position and name. */
  const meets = (w: WdStation | undefined, id: string) => (w?.next ?? []).some((q) => { const x = W[q], s = at.get(id)!; if (!x) return false; const d = x.c ? haversine(x.c, s.coord) : 1e9, sim = x.label ? Math.max(0, ...[...Object.values(s.names), ...s.altNames].map((n) => alike(plain(n), plain(x.label!)))) : 0; return d < 150 || (d < 700 && sim > 0.6) || (d === 1e9 && sim === 1); });
  const known = new Set(net.stations.map((s) => s.wikidata).filter(Boolean)), lines: LineSupport[] = [];
  for (const l of net.lines) {
    if (l.status !== 'open') continue;
    const seen = new Set<string>(), r: LineSupport = { line: l.id, links: 0, confirmed: 0, disputed: [] };
    for (const sv of net.services.filter((x) => x.lineId === l.id && x.status === 'open')) { const o = sv.stations.filter((x) => at.get(x)?.status === 'open'); for (let i = 1; i < o.length; i++) {
      const [a, b] = [o[i - 1], o[i]], k = [a, b].sort().join('|'); if (a === b || seen.has(k)) continue; seen.add(k); r.links++;
      const A = wd(a), B = wd(b), qa = at.get(a)!.wikidata, qb = at.get(b)!.wikidata; if (!A?.next.length && !B?.next.length) continue;
      if ((qb && A?.next.includes(qb)) || (qa && B?.next.includes(qa)) || (qa && qa === qb) || meets(A, b) || meets(B, a)) r.confirmed++; else if (A?.next.length && B?.next.length) r.disputed.push(`${nm(a)} to ${nm(b)}`);
    } }
    if (r.links) lines.push(r);
  }
  const maybeClosed: string[] = [], maybeUnopened: string[] = [], maybeOpen: string[] = [], missing = new Map<string, string>();
  for (const s of net.stations) {
    const w = W[s.wikidata ?? '']; if (!w) continue; const n = nm(s.id);
    if (s.status === 'open') { if (w.closed && w.closed < now) maybeClosed.push(`${n} (closed ${w.closed})`); else if (w.opened && w.opened > now) maybeUnopened.push(`${n} (opens ${w.opened})`); }
    else if (w.opened && w.opened <= now && !w.closed) maybeOpen.push(`${n} (opened ${w.opened})`);
    if (s.status === 'open') for (const q of w.next) { const x = W[q]; if (!x || known.has(q) || !x.label || !x.opened || x.opened > now || x.closed || (x.state && DEAD.has(x.state))) continue; if (x.lines.some((y) => w.lines.includes(y)) && !net.stations.some((z) => (!x.c || haversine(z.coord, x.c) < 1500) && [...Object.values(z.names), ...z.altNames].some((n) => alike(plain(n), plain(x.label!)) > 0.55)) && (!x.c || (haversine(x.c, s.coord) < 6000 && !net.stations.some((z) => haversine(z.coord, x.c!) < 250)))) missing.set(q, `${x.label} (next to ${n})`); }
  }
  const sum = (k: 'links' | 'confirmed') => lines.reduce((a, l) => a + l[k], 0);
  out.push({ network: net.id, links: sum('links'), confirmed: sum('confirmed'), disputedCount: lines.reduce((a, l) => a + l.disputed.length, 0), lines, maybeClosed, maybeUnopened, maybeOpen, maybeMissing: [...missing.values()] });
}
writeJson(join(DATA, 'catalog/independent-check.json'), out);
const t = (f: (o: IndependentCheck) => number) => out.reduce((a, o) => a + f(o), 0);
console.log({ networks: out.length, links: t((o) => o.links), confirmed: t((o) => o.confirmed), disputed: t((o) => o.disputedCount), closed: t((o) => o.maybeClosed.length), unopened: t((o) => o.maybeUnopened.length), open: t((o) => o.maybeOpen.length), missing: t((o) => o.maybeMissing.length) });
