import { describe, expect, it } from 'vitest';
import { Router, type RideLeg } from '../../src/core/routing.ts';
import { clock, spanOf, Timetable, type Span, type TimetableDoc } from '../../src/core/timetable.ts';
import { ln, net, st } from './fixtures.ts';

const span = (a: number, b: number): Span => [a, b], hours = (n: number, from = 5, to = 23) => Array.from({ length: 24 }, (_, h) => (h >= from && h <= to ? n : 0));
const n = net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0), st('d', 3, 0)], [ln('1')], { 1: ['a b c d'] });
const doc = (spans: Record<string, [Span, Span, Span]>): TimetableDoc => ({ id: 'x', timezone: 'Europe/Oslo', dates: {}, sources: [], lines: { 1: { source: 0, perHour: [hours(12), hours(6), hours(4, 8)], sections: Object.entries(spans).map(([k, s]) => ({ from: k[0], to: k[1], spans: s })) } } });
const day: [Span, Span, Span] = [span(300, 1470), span(360, 1470), span(480, 1410)], ride = (r: ReturnType<Router['plan']>) => r.journeys[0].legs.find((l): l is RideLeg => l.kind === 'ride')!;

describe('first and last trains', () => {
  it('finds the service day behind a list of departures', () => {
    const every = (a: number, b: number, s: number) => Array.from({ length: Math.floor((b - a) / s) + 1 }, (_, i) => a + i * s);
    expect(spanOf(every(312, 1475, 10))).toEqual([312, 1472]);
    // Some operators write the trains after midnight as 00:10 of the same date.
    expect(spanOf([...every(312, 1435, 10), 5, 15, 25])).toEqual([312, 1465]);
    expect(spanOf(every(0, 1430, 20))).toBe('all-night'); expect(spanOf([])).toBeNull(); expect(spanOf([400, 1000])).toEqual([400, 1000]);
    expect(clock(1472)).toBe('00:32');
  });
  const r = new Router(n, new Timetable(doc({ ab: day, bc: day, cd: [span(300, 1380), span(360, 1380), span(480, 1380)] })));
  it('uses the trains of the hour and the kind of day', () => {
    expect(ride(r.plan('a', 'c', { when: { weekday: 3, minute: 720 } })).waitSec).toBe(150);
    expect(ride(r.plan('a', 'c', { when: { weekday: 6, minute: 720 } })).waitSec).toBe(300);
    expect(ride(r.plan('a', 'c', { when: { weekday: 0, minute: 720 } })).waitSec).toBe(450);
  });
  it('waits for the first train and names it', () => { const l = ride(r.plan('a', 'c', { when: { weekday: 3, minute: 290 } })); expect(l.waitSec).toBe(600); expect(l.firstTrain).toBe(300); });
  it('counts trains after midnight to the evening before', () => {
    // 00:20 on Sunday is still Saturday's service, and 00:20 on Monday is past Sunday's last train.
    expect(r.plan('a', 'c', { when: { weekday: 0, minute: 20 } }).journeys).toHaveLength(1);
    expect(r.plan('a', 'c', { when: { weekday: 1, minute: 20 } })).toMatchObject({ journeys: [], error: 'no-trains-now', next: 300 });
  });
  it('does not promise a ride past the point where the last trains end', () => {
    expect(r.plan('a', 'c', { when: { weekday: 3, minute: 1400 } }).journeys).toHaveLength(1);
    const p = r.plan('a', 'd', { when: { weekday: 3, minute: 1400 } }); expect(p.error).toBe('no-trains-now'); expect(p.next).toBe(300);
    expect(ride(r.plan('a', 'd', { when: { weekday: 3, minute: 1300 } })).lastTrain).toBeLessThanOrEqual(1380);
  });
  it('ignores the clock where no timetable is known', () => { expect(new Router(n).plan('a', 'd', { when: { weekday: 3, minute: 180 } }).journeys).toHaveLength(1); });
});
