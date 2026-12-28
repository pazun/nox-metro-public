import { clock } from '@core/timetable.ts';
import { DAY_NAMES, nowIn, readWhen, writeWhen } from '../lib/when.ts';

/** When to travel. Only shown where the operator publishes a timetable, because the answer would be a guess elsewhere. */
export function WhenField({ value, timezone, onChange }: { value: string | null; timezone: string; onChange(v: string | null): void }) {
  const mode = value === 'now' ? 'now' : readWhen(value, timezone) ? 'at' : 'any', w = readWhen(value, timezone) ?? nowIn(timezone);
  return (
    <div className="when">
      <label><select aria-label="When" value={mode} onChange={(e) => onChange(e.target.value === 'now' ? 'now' : e.target.value === 'at' ? writeWhen(w) : null)}>
        <option value="any">Ordinary weekday, midday</option><option value="now">Leave now</option><option value="at">Choose day and time</option></select></label>
      {mode === 'now' && <span className="when-note">{DAY_NAMES[w.weekday]}, {clock(w.minute)} there</span>}
      {mode === 'at' && <>
        <label><select aria-label="Day" value={w.weekday} onChange={(e) => onChange(writeWhen({ ...w, weekday: Number(e.target.value) }))}>{[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{DAY_NAMES[d]}</option>)}</select></label>
        <label><input aria-label="Time" type="time" value={clock(w.minute)} onChange={(e) => { const m = /^(\d\d):(\d\d)/.exec(e.target.value); if (m) onChange(writeWhen({ ...w, minute: +m[1] * 60 + +m[2] })); }} /></label>
      </>}
    </div>
  );
}
