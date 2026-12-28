/** The second opinions: station tables of articles, stopping patterns, line colours and the corrections that follow from them. */
import { describe, expect, it } from 'vitest';
import { chooseColor, sameHue } from '../../scripts/pipeline/colors.ts';
import { correctRuns, type Correction } from '../../scripts/pipeline/corrections.ts';
import { compareArticle, supports } from '../../src/core/articles.ts';
import { matchPatterns } from '../../src/core/patterns.ts';
import { Router, type RideLeg } from '../../src/core/routing.ts';
import { checkTimetable, pausesOf, Timetable, type Span, type TimetableDoc } from '../../src/core/timetable.ts';
import { ln, net, st } from './fixtures.ts';

const named = (runs: string[]) => { const n = net('alder birch cedar dogwood elm'.split(' ').map((x, i) => st(x, i, 0)), [ln('1')], { 1: runs }); for (const s of n.stations) s.names = { local: s.id[0].toUpperCase() + s.id.slice(1) }; return n; };
const table = (...rows: string[]) => [rows.map((r) => [[r], ['0.0'], ['Open']])];

describe('station tables of articles', () => {
  it('confirms neighbours in the same order', () => { const r = compareArticle(named(['alder birch cedar dogwood elm']), '1', table('Alder', 'Birch', 'Cedar', 'Dogwood', 'Elm')); expect(r).toMatchObject({ links: 4, confirmed: 4, disputed: [], unlisted: [], extra: [] }); expect(supports(r)).toBe(true); });
  it('names a station we lack', () => { const r = compareArticle(named(['alder birch dogwood elm']), '1', table('Alder', 'Birch', 'Cedar', 'Dogwood', 'Elm')); expect(r.extra).toEqual(['Cedar between Birch and Dogwood']); expect(supports(r)).toBe(false); });
  it('does not take an express train for a mistake', () => { const r = compareArticle(named(['alder birch cedar dogwood elm', 'alder cedar elm']), '1', table('Alder', 'Birch', 'Cedar', 'Dogwood', 'Elm')); expect(r.disputed).toEqual([]); expect(r.confirmed).toBe(r.links); });
  it('accepts another spelling only in the right place', () => {
    expect(compareArticle(named(['alder birch cedar dogwood elm']), '1', table('Alder', 'Birch', 'Cedar Park Road North', 'Dogwood', 'Elm')).unlisted).toEqual([]);
    expect(compareArticle(named(['alder birch cedar dogwood elm']), '1', table('Alder', 'Birch', 'Willow', 'Dogwood', 'Elm')).unlisted).toEqual(['Cedar']);
  });
});

describe('stopping patterns', () => {
  const all = ['a', 'b', 'c', 'd', 'e'], busy = () => 20;
  it('drops an express the timetable does not run', () => expect(matchPatterns([all, ['a', 'c', 'e']], [{ ids: all, n: 100 }], busy)).toEqual({ add: [], drop: [1] }));
  it('adds one that runs by day, but not a rare one', () => {
    expect(matchPatterns([all], [{ ids: all, n: 100 }, { ids: ['a', 'c', 'e'], n: 40 }], busy).add).toEqual([['a', 'c', 'e']]);
    expect(matchPatterns([all], [{ ids: all, n: 1000 }, { ids: ['a', 'c', 'e'], n: 5 }], busy).add).toEqual([]);
    expect(matchPatterns([all], [{ ids: all, n: 100 }, { ids: ['a', 'c', 'e'], n: 40 }], () => 0).add).toEqual([]);
  });
  it('counts the hop and not the variant, and adds the way back', () => {
    const far = [...all, 'f', 'g'], back = [...far].reverse(), short = (x: string[]) => x.filter((y) => y !== 'c');
    const r = matchPatterns([far, back], [{ ids: far, n: 200 }, { ids: back, n: 200 }, { ids: short(far), n: 9 }, { ids: short(all), n: 8 }, { ids: short(back), n: 2 }], busy);
    expect(r.add).toEqual([short(far), short(back)]);
  });
  it('leaves a run alone when it is the only one to a station', () => expect(matchPatterns([['a', 'b', 'c'], ['a', 'c', 'd']], [{ ids: ['a', 'b', 'c'], n: 10 }], busy).drop).toEqual([]));
});

describe('corrections', () => {
  const at = (x: string) => x, c = (o: Partial<Correction>): Correction => ({ network: 'x', line: '1', do: 'insert', station: 'b', why: '', source: '', checked: '', ...o });
  it('inserts a skipped call in both directions', () => expect(correctRuns(c({ between: ['a', 'c'] }), [['r', ['a', 'c']], ['s', ['c', 'a']]], at)).toEqual({ runs: [['r', ['a', 'b', 'c']], ['s', ['c', 'b', 'a']]], changed: 2 }));
  it('adds a missing run and its return once', () => {
    const add = c({ do: 'add-run', stops: ['c', 'd'], station: 'd' }), r = correctRuns(add, [['r', ['a', 'c']]], at);
    expect(r.runs.slice(1).map(([, s]) => s)).toEqual([['c', 'd'], ['d', 'c']]); expect(correctRuns(add, r.runs, at).changed).toBe(0);
  });
});

describe('line colours', () => {
  it('prefers the exact shade to a bare colour name', () => { expect(chooseColor('#0000ff', undefined, ['#0078c9'])).toEqual({ color: '#0078c9', from: 'article' }); expect(chooseColor('#ff0000', '#e2231a', [])).toEqual({ color: '#e2231a', from: 'operator' }); });
  it('keeps ours when the sources only disagree', () => { expect(chooseColor('#ff0000', undefined, ['#008000']).from).toBe('osm'); expect(chooseColor('#d72319', undefined, ['#8d9d44']).from).toBe('osm'); });
  it('lets the operator and the article outvote a wrong colour', () => expect(chooseColor('#d72319', '#8d9d44', ['#8c9c45']).from).toBe('operator'));
  it('gives grey no hue', () => { expect(sameHue('#808080', '#ff0000')).toBe(false); expect(sameHue('#ff0000', '#d11241')).toBe(true); expect(sameHue('#0000ff', '#068fce')).toBe(true); });
});

describe('trains that do not run all day', () => {
  const n = net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0), st('d', 3, 0)], [ln('1'), ln('2')], { 1: ['a b c'], 2: ['a d c'] }), ride = (r: ReturnType<Router['plan']>) => r.journeys[0].legs.find((l): l is RideLeg => l.kind === 'ride')!;
  it('finds a break inside the day', () => { const t = [300, 360, 420, 900, 960, 1020]; expect(pausesOf(t, [300, 1020])).toEqual([[420, 900]]); expect(pausesOf([300, 360, 420], [300, 420])).toEqual([]); });
  it('waits for the train after the break', () => {
    const day: Span = [300, 1200], doc = { id: 'x', timezone: 'Europe/Oslo', dates: {}, sources: [], lines: { 1: { source: 0, perHour: [0, 1, 2].map(() => Array.from({ length: 24 }, (_, h) => ((h >= 5 && h < 8) || (h >= 15 && h < 20) ? 4 : 0))), sections: [['a', 'b'], ['b', 'c']].map(([from, to]) => ({ from, to, spans: [day, day, day], pauses: [[[480, 900]], [[480, 900]], [[480, 900]]] })) } } } as unknown as TimetableDoc;
    const only = net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0)], [ln('1')], { 1: ['a b c'] }), l = ride(new Router(only, new Timetable(doc)).plan('a', 'c', { when: { weekday: 3, minute: 840 } }));
    expect(l.waitSec).toBeGreaterThanOrEqual(3600);
  });
  it('plans without a timetable at any hour', () => expect(new Router(n).plan('a', 'c').journeys.length).toBeGreaterThan(0));
});

describe('timetable files', () => {
  const n = net([st('a', 0, 0), st('b', 1, 0)], [ln('1')], { 1: ['a b'] }), day: Span = [300, 1470], hours = Array.from({ length: 24 }, () => 4);
  const doc = (o: object = {}, section: object = {}): TimetableDoc => ({ id: 'test', timezone: 'Europe/Oslo', dates: { weekday: '2026-12-16' }, sources: [{ title: 'Operator', url: 'https://example.org', license: 'CC BY 4.0', retrieved: '2026-12-24', until: '2027-01-31' }], lines: { 1: { source: 0, perHour: [hours, hours, hours], sections: [{ from: 'a', to: 'b', spans: [day, day, day], ...section }] } }, ...o }) as TimetableDoc;
  it('accepts a sound one', () => expect(checkTimetable(n, doc())).toEqual([]));
  it('refuses unknown sections, impossible hours and missing licences', () => {
    expect(checkTimetable(n, doc({}, { to: 'z' }))[0]).toContain('no train runs there'); expect(checkTimetable(n, doc({}, { spans: [[300, 200], day, day] }))[0]).toContain('impossible first or last');
    expect(checkTimetable(n, doc({}, { pauses: [[[100, 200]], [], []] }))[0]).toContain('break outside'); expect(checkTimetable(n, doc({ sources: [{ title: 'Operator', url: '', license: '', retrieved: '', until: '' }] }))[0]).toContain('licence');
  });
});
