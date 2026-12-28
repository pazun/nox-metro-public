import type { When } from '@core/routing.ts';
import { clock, DAYS, type DayKind, type Pauses, type Span, type TimetableLine } from '@core/timetable.ts';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY_LABEL: Record<DayKind, string> = { weekday: 'Weekdays', saturday: 'Saturday', sunday: 'Sunday' };
/** The day and the time on the station clocks of that city. */
export function nowIn(timezone: string): When {
  try {
    const p = new Map(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { weekday: Math.max(0, DAY_NAMES.indexOf(p.get('weekday')!)), minute: Number(p.get('hour')) * 60 + Number(p.get('minute')) };
  } catch { const d = new Date(); return { weekday: d.getDay(), minute: d.getHours() * 60 + d.getMinutes() }; }
}
/** In the address: `now`, or weekday and time such as `6-2330`. */
export function readWhen(v: string | null, timezone: string): When | undefined {
  if (v === 'now') return nowIn(timezone); const m = /^([0-6])-([01]\d|2[0-3])([0-5]\d)$/.exec(v ?? '');
  return m ? { weekday: +m[1], minute: +m[2] * 60 + +m[3] } : undefined;
}
export const writeWhen = (w: When) => `${w.weekday}-${clock(w.minute).replace(':', '')}`;
export function spanText(s: Span | undefined, pauses: Pauses = []): string {
  if (s === 'all-night') return 'All night'; if (!s) return 'No trains'; if (s[0] === s[1]) return `One train, ${clock(s[0])}`;
  if (pauses.length > 2) return `A few trains, ${clock(s[0])} to ${clock(s[1])}`;
  const cut = [s[0], ...pauses.flat(), s[1]]; return Array.from({ length: cut.length / 2 }, (_, i) => (cut[2 * i] === cut[2 * i + 1] ? clock(cut[2 * i]) : `${clock(cut[2 * i])} to ${clock(cut[2 * i + 1])}`)).join(', ');
}
/** "every 3 min in the rush hour, 5 min at midday, 10 min in the evening" */
export function frequency(l: TimetableLine, day: DayKind): string {
  const n = l.perHour[DAYS.indexOf(day)], parts = ([[8, 'in the rush hour'], [12, 'at midday'], [21, 'in the evening']] as const).filter(([h]) => day === 'weekday' || h !== 8).map(([h, t]) => [n[h] ? Math.max(1, Math.round(60 / n[h])) : 0, t] as const).filter(([m]) => m), seen = new Set(parts.map(([m]) => m));
  if (!parts.length) return ''; if (seen.size === 1) return `every ${parts[0][0]} min`;
  return 'every ' + parts.map(([m, t]) => `${m} min ${t}`).join(', ');
}
