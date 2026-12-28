import type { Coverage, NetworkDoc } from './schema.ts';

const RANK = ['automatic', 'cross-checked', 'official'] as const;
/** Networks saved before evidence levels existed say verified, partial or missing. */
export function modernise(n: NetworkDoc): NetworkDoc {
  const s = n.coverage?.status as string | undefined;
  if (s === 'verified' || s === 'partial') n.coverage.status = 'automatic'; else if (s === 'missing') n.coverage.status = 'incomplete';
  return n;
}
/** The level of the weakest open line. A known gap stays one. */
export function weakest(n: NetworkDoc): Coverage['status'] {
  if (n.coverage.status === 'incomplete') return 'incomplete';
  const run = new Set(n.services.map((s) => s.lineId)), lines = n.lines.filter((l) => l.status === 'open' && run.has(l.id));
  return lines.length ? RANK[Math.min(...lines.map((l) => RANK.indexOf(l.check?.level ?? 'automatic')))] : 'automatic';
}
/**
 * A check belongs to the stations it looked at. When someone changes where a line runs, its evidence no longer holds,
 * so the line goes back to automatic checks until the pipeline compares it again. Returns the ids of those lines.
 */
export function dropStaleChecks(before: NetworkDoc[], after: NetworkDoc): string[] {
  const shape = (n: NetworkDoc, line: string) => { const name = new Map(n.stations.map((s) => [s.id, `${s.id} ${s.status}`])); return n.services.filter((s) => s.lineId === line && s.status === 'open').map((s) => s.stations.map((x) => name.get(x) ?? x).join('>')).sort().join('|'); };
  const out: string[] = [];
  for (const l of after.lines) {
    if (!l.check || l.check.level === 'automatic' || before.some((b) => b.lines.some((x) => x.id === l.id && x.check?.level === l.check!.level) && shape(b, l.id) === shape(after, l.id))) continue;
    l.check = { level: 'automatic', note: 'Changed in the editor since the last comparison.' }; out.push(l.id);
  }
  if (out.length) after.coverage.status = weakest(after);
  return out;
}
