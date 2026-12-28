/** Compare the stations of a line, in order, with the station table of an article about that line. */
import { alike, plain } from './compare.ts';
import type { NetworkDoc } from './schema.ts';

export interface ArticleReport { line: string; links: number; confirmed: number; /** Neighbours here that are not neighbours in the table, although it lists both. */ disputed: string[]; /** Stations of ours that the table does not list. */ unlisted: string[]; /** Rows between two of our stations that we do not have, unless the row says it is not open. */ extra: string[] }
const LATER = /under construction|planned|proposed|future|unopened|not (yet )?open|suspended|closed|在建|规划|未开通|未启用|暂缓|計画|建設中|строится|проект|en construcci[oó]n|em constru[cç][aã]o|(20(2[7-9]|[3-4]\d))/i;
const pairs = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
/** Loose likeness for a name whose place in the order is already known: one contains the other, or half of the letter pairs are shared. */
const resembles = (a: string, b: string) => { if (a.length < 2 || b.length < 2) return false; if (a.includes(b) || b.includes(a)) return true; const x = pairs(a), y = pairs(b); let n = 0; for (const p of x) if (y.has(p)) n++; return (2 * n) / (x.size + y.size) >= 0.5; };
export function compareArticle(net: NetworkDoc, line: string, tables: string[][][][]): ArticleReport {
  const at = new Map(net.stations.map((s) => [s.id, s])), runs = net.services.filter((s) => s.lineId === line && s.status === 'open').map((s) => s.stations.filter((x) => at.get(x)?.status === 'open')), own = [...new Set(runs.flat())], names = new Map(own.map((id) => [id, [...new Set([...Object.values(at.get(id)!.names), ...at.get(id)!.altNames].map(plain).filter(Boolean))]]));
  const nm = (id: string) => { const s = at.get(id)!; return s.names.en ?? s.names.latin ?? s.names.local; }, exact = new Map<string, string>(); for (const [id, l] of names) for (const n of l) if (!exact.has(n)) exact.set(n, id);
  const find = (texts: string[]): string | undefined => { for (const t of texts) { const id = exact.get(plain(t)); if (id) return id; } let best: string | undefined, top = 0.85; for (const t of texts) { const p = plain(t); if (p.length < 4) continue; for (const [id, l] of names) for (const n of l) { const a = alike(n, p); if (a > top) { top = a; best = id; } } } return best; };
  const order: (string | undefined)[][] = [], adj = new Set<string>(), listed = new Set<string>(), extra = new Map<string, string>(), key = (a: string, b: string) => [a, b].sort().join('|');
  for (const t of tables) {
    // Interchange columns name other stations too, so the station of a row is the first cell that fits.
    // A name spelled another way counts when it stands exactly where the station should be and still resembles it.
    const rows = t.map((r) => { for (const c of r) { const id = find(c); if (id) return { id, r }; } return { id: undefined as string | undefined, r }; });
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].id || rows[i].r.length < 2) continue; const a = rows[i - 1]?.id, b = rows[i + 1]?.id; if (!a && !b) continue;
      const fits = own.filter((x) => !rows.some((r) => r.id === x) && runs.some((s) => { const k = s.indexOf(x); return k >= 0 && (a && b ? key(s[k - 1] ?? '', s[k + 1] ?? '') === key(a, b) : (k === 0 || k === s.length - 1) && [s[k - 1], s[k + 1]].includes((a ?? b)!)); }));
      if (fits.length === 1 && rows[i].r.flat().some((c) => names.get(fits[0])!.some((n) => resembles(n, plain(c))))) rows[i].id = fits[0];
    }
    let last: string | undefined, gap: string[] = [];
    order.push(rows.map((r) => r.id));
    for (const { id, r } of rows) {
      if (!id) { const text = r.map((c) => c.join(' ')).join(' '), first = r.flat().find((x) => /\p{L}{3}/u.test(x)); if (last && r.length >= 3 && first && !LATER.test(text)) gap.push(first); continue; }
      listed.add(id); if (last && id !== last) { if (!gap.length) adj.add(key(last, id)); else if (runs.some((s) => s.some((x, i) => key(x, s[i + 1] ?? '') === key(last!, id)))) for (const g of gap) extra.set(g, `${g} between ${nm(last)} and ${nm(id)}`); } last = id; gap = [];
    }
  }
  // A train that passes stations served by other trains of the line is no contradiction: every row between the two must be ours.
  const express = (a: string, b: string) => order.some((o) => { const i = o.indexOf(a), j = o.indexOf(b); if (i < 0 || j < 0) return false; const mid = o.slice(Math.min(i, j) + 1, Math.max(i, j)); return mid.length > 0 && mid.every((x, n, l) => x && adj.has(key(l[n - 1] ?? o[Math.min(i, j)]!, x))); });
  const seen = new Set<string>(), disputed: string[] = []; let links = 0, confirmed = 0;
  for (const s of runs) for (let i = 1; i < s.length; i++) { const k = key(s[i - 1], s[i]); if (s[i] === s[i - 1] || seen.has(k)) continue; seen.add(k); links++; if (adj.has(k) || express(s[i - 1], s[i])) confirmed++; else if (listed.has(s[i - 1]) && listed.has(s[i])) disputed.push(`${nm(s[i - 1])} to ${nm(s[i])}`); }
  return { line, links, confirmed, disputed, unlisted: own.filter((x) => !listed.has(x)).map(nm), extra: [...extra.values()] };
}
/** Enough agreement to call it a second opinion. Extra rows count against it, because they may be stations we lack. */
export const supports = (r: ArticleReport) => r.links > 0 && r.confirmed / r.links >= 0.85 && r.disputed.length / r.links <= 0.1 && r.extra.length <= Math.max(1, r.links * 0.05) && r.unlisted.length <= Math.max(1, r.links * 0.05);
