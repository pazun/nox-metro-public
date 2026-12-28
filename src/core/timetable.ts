/**
 * First and last trains and trains per hour, taken from operators' published timetables. It is a companion to the
 * network file: a city without open timetables has none, and the app then says so and does not guess.
 */
export type DayKind = 'weekday' | 'saturday' | 'sunday';
export const DAYS: DayKind[] = ['weekday', 'saturday', 'sunday'];
/** Minutes after midnight of the first and last departure. The last one may be above 1440, which is after midnight. */
export type Span = [first: number, last: number] | 'all-night' | null;
/** Longer breaks within the span: trains leave at the first minute and again at the second. */
export type Pauses = [last: number, next: number][];
export interface TimetableSection { from: string; to: string; spans: [Span, Span, Span]; pauses?: [Pauses, Pauses, Pauses] }
export interface TimetableLine { source: number; /** Trains per hour in one direction on the busier part of the line, for each hour from 0 to 23. */ perHour: [number[], number[], number[]]; sections: TimetableSection[] }
export interface TimetableDoc {
  id: string; timezone: string; /** The dates whose trains were counted, one per kind of day. */ dates: Partial<Record<DayKind, string>>;
  sources: { title: string; url: string; license: string; retrieved: string; /** Last day the file covers. */ until: string }[]; lines: Record<string, TimetableLine>;
}
/** First and last departure of a list of departures. The service day starts after the longest pause between trains. */
export function spanOf(times: number[]): Span {
  if (!times.length) return null;
  const t = [...new Set(times.map((x) => ((Math.round(x) % 1440) + 1440) % 1440))].sort((a, b) => a - b); if (t.length === 1) return [t[0], t[0]];
  let gap = t[0] + 1440 - t.at(-1)!, start = 0;
  for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] > gap) { gap = t[i] - t[i - 1]; start = i; }
  // A few trains a day have long pauses by day too, so their longest pause says nothing about the night.
  if (t.length < 8) { const night = t.filter((x) => x < 180), day = t.filter((x) => x >= 180); return day.length ? [day[0], night.length ? night.at(-1)! + 1440 : day.at(-1)!] : [night[0], night.at(-1)!]; }
  if (gap <= 75) return 'all-night';
  const first = t[start], last = t[(start + t.length - 1) % t.length];
  return [first, last < first ? last + 1440 : last];
}
/** What is wrong with a timetable file for this network. An empty list means it can be published. */
export function checkTimetable(net: { id: string; lines: { id: string }[]; services: { lineId: string; stations: string[] }[] }, d: TimetableDoc): string[] {
  const out: string[] = [], hops = new Set(net.services.flatMap((s) => s.stations.slice(1).map((x, i) => `${s.lineId}|${s.stations[i]}|${x}`))), lines = new Set(net.lines.map((l) => l.id));
  if (d.id !== net.id) out.push('it belongs to another network'); if (!d.dates.weekday) out.push('no weekday was counted'); for (const s of d.sources) if (!s.license || !s.url || !s.until) out.push(`source ${s.title} lacks a licence, an address or an end date`);
  for (const [id, l] of Object.entries(d.lines)) {
    if (!lines.has(id)) { out.push(`line ${id} is not in the network`); continue; }
    if (!d.sources[l.source]) out.push(`line ${id} has no source`); if (l.perHour.length !== 3 || l.perHour.some((h) => h.length !== 24 || h.some((x) => !(x >= 0 && x <= 60)))) out.push(`line ${id} has impossible trains per hour`);
    for (const s of l.sections) {
      const at = `line ${id}, ${s.from} to ${s.to}`; if (!hops.has(`${id}|${s.from}|${s.to}`)) out.push(`${at}: no train runs there`);
      for (const [i, x] of s.spans.entries()) if (Array.isArray(x)) { if (!(x[0] >= 0 && x[0] < 1440 && x[1] >= x[0] && x[1] < x[0] + 1440)) out.push(`${at}: impossible first or last train`); let t = x[0]; for (const [a, b] of s.pauses?.[i] ?? []) { if (a < t || b <= a || b > x[1]) out.push(`${at}: a break outside the day`); t = b; } }
    }
  }
  return out;
}
const PAUSE = 100;
/** Breaks of more than a hundred minutes between the first and the last train, such as an express that runs in the rush hours only. */
export function pausesOf(times: number[], span: Span): Pauses {
  if (!Array.isArray(span)) return [];
  const t = [...new Set(times.map((x) => { const m = ((Math.round(x) % 1440) + 1440) % 1440; return m < span[0] ? m + 1440 : m; }))].sort((a, b) => a - b), out: Pauses = [];
  for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] > PAUSE) out.push([t[i - 1], t[i]]);
  return out;
}
export const clock = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(Math.round(min) % 60).padStart(2, '0')}`;

/** Fast lookups for the planner and the station panel. */
export class Timetable {
  readonly doc: TimetableDoc; private at = new Map<string, TimetableSection>();
  constructor(doc: TimetableDoc) { this.doc = doc; for (const [l, x] of Object.entries(doc.lines)) for (const s of x.sections) this.at.set(`${l}|${s.from}|${s.to}`, s); }
  has(line: string) { return line in this.doc.lines; }
  span(line: string, from: string, to: string, day: DayKind): Span | undefined { return this.at.get(`${line}|${from}|${to}`)?.spans[DAYS.indexOf(day)]; }
  pauses(line: string, from: string, to: string, day: DayKind): Pauses { return this.at.get(`${line}|${from}|${to}`)?.pauses?.[DAYS.indexOf(day)] ?? []; }
  /** Seconds between trains around this minute of the day, or null when the line has no trains then. */
  gapSec(line: string, day: DayKind, minute: number): number | null { const n = this.doc.lines[line]?.perHour[DAYS.indexOf(day)][Math.floor((((minute % 1440) + 1440) % 1440) / 60)]; return n ? Math.round(3600 / n) : null; }
  /** Sections that leave this station, for its list of first and last trains. */
  from(station: string): { line: string; to: string; spans: TimetableSection['spans']; pauses?: TimetableSection['pauses'] }[] { return Object.entries(this.doc.lines).flatMap(([line, x]) => x.sections.filter((s) => s.from === station).map((s) => ({ line, to: s.to, spans: s.spans, pauses: s.pauses }))); }
}
