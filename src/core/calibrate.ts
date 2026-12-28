/** Bring the estimates of a line in step with the end-to-end time its operator gives. The times stay estimates: only their sum is known. */
import type { NetworkDoc } from './schema.ts';
import { fold } from './text.ts';

export interface LineTime { network: string; line: string; from: string; /** The same station as `from` for a full lap of a circle. */ to: string; minutes: number; /** How the time was worked out, where the source does not state it in one figure. */ note?: string; source: string; checked: string }
/** Changes the segments of `net` in place. Returns our minutes before and after, or null when the section or its times do not fit. */
export function calibrate(net: NetworkDoc, t: LineTime): { before: number; after: number } | null {
  const named = (id: string, q: string) => { const s = net.stations.find((x) => x.id === id); return !!s && [...Object.values(s.names), ...s.altNames].some((n) => fold(n!) === fold(q)); };
  const segs = new Map(net.segments.filter((s) => s.lineId === t.line).map((s) => [`${s.from}|${s.to}`, s])); let best: typeof net.segments | null = null;
  for (const v of net.services.filter((s) => s.lineId === t.line && s.status === 'open')) {
    const a = v.stations.findIndex((x) => named(x, t.from)), b = t.from === t.to ? v.stations.length - 1 : v.stations.findIndex((x, i) => i > a && named(x, t.to)); if (a < 0 || b <= a || (t.from === t.to && v.stations[0] !== v.stations.at(-1))) continue;
    const start = t.from === t.to ? 0 : a, run = v.stations.slice(start + 1, b + 1).map((x, i) => segs.get(`${v.stations[start + i]}|${x}`)); if (run.every((s) => s) && run.length > (best?.length ?? 0)) best = run as typeof net.segments;
  }
  if (!best) return null; const sum = best.reduce((s, x) => s + x.seconds, 0), f = (t.minutes * 60) / sum;
  // A larger gap means that the section or the source is not what we think.
  if (best.some((s) => s.basis !== 'estimated') || f < 0.75 || f > 1.33) return null;
  for (const s of segs.values()) if (s.basis === 'estimated') s.seconds = Math.max(30, Math.round(s.seconds * f));
  return { before: Math.round(sum / 60), after: Math.round(best.reduce((s, x) => s + x.seconds, 0) / 60) };
}
