import { describe, expect, it } from 'vitest';
import { assess, type Official } from '../../scripts/pipeline/evidence.ts';
import { correctRuns, type Correction } from '../../scripts/pipeline/corrections.ts';
import { compareNetwork, type RefData } from '../../src/core/compare.ts';
import { Coverage } from '../../src/core/schema.ts';
import { pickName } from '../../src/core/text.ts';
import { ln, net, st } from './fixtures.ts';

const line = (run = 'a b c d') => net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0), st('d', 3, 0)], [ln('1')], { 1: [run] });
const ref = (...runs: string[]): RefData => ({
  routes: { r: { ref: '1', long: 'Line 1' } }, stops: Object.fromEntries('abcde'.split('').map((x, i) => [x, { name: x.toUpperCase(), c: [10 + i / 100, 0] }])),
  patterns: runs.flatMap((r) => [r.split(' '), r.split(' ').reverse()]).map((stops) => ({ route: 'r', stops, n: 100 })),
});
const official = (n: ReturnType<typeof line>, r: RefData, until = '20270101'): Official => ({ ...compareNetwork(n, r), network: 'test', feed: 'f', publisher: 'Operator', url: '', license: '', retrieved: '2026-12-01', until });
describe('comparison with an operator', () => {
  it('agrees when stations and order match in both directions', () => expect(compareNetwork(line(), ref('a b c d')).lines[0]).toMatchObject({ verdict: 'agree', missingStations: [], extraStations: [] }));
  it('reports a station we lack', () => { const l = compareNetwork(line(), ref('a b c d e')).lines[0]; expect(l.verdict).toBe('differ'); expect(l.missingStations).toEqual(['E']); });
  it('reports a station the operator does not serve', () => { const l = compareNetwork(line(), ref('a b c')).lines[0]; expect(l.verdict).toBe('differ'); expect(l.extraStations).toHaveLength(1); });
  it('reports a wrong order', () => expect(compareNetwork(line('a c b d'), ref('a b c d')).lines[0].verdict).toBe('differ'));
});
describe('evidence levels', () => {
  const t = '2026-12-25';
  it('needs a matching, current operator file for the top level', () => {
    const n = line();
    expect(assess(n, [official(n, ref('a b c d'))], undefined, [], t).status).toBe('official');
    expect(assess(n, [official(n, ref('a b c d'), '20230101')], undefined, [], t).status).toBe('automatic');
    expect(assess(n, [official(n, ref('a b c d e'))], undefined, [], t).status).not.toBe('official');
  });
  it('does not count a second source as official', () => {
    const n = line();
    expect(assess(n, [], { network: 'test', lines: [{ line: '1', links: 3, confirmed: 3, disputed: [] }] }, [], t).status).toBe('cross-checked');
    expect(assess(n, [], { network: 'test', lines: [{ line: '1', links: 3, confirmed: 1, disputed: [] }] }, [], t).status).toBe('automatic');
    expect(assess(n, [], undefined, [], t).status).toBe('automatic');
  });
  it('lets the weakest line decide', () => {
    const n = line(); n.lines.push(ln('2')); n.services.push({ ...n.services[0], id: 'x', lineId: '2', stations: ['a', 'c'] });
    expect(assess(n, [official(line(), ref('a b c d'))], undefined, [], t).status).toBe('automatic');
  });
  it('reads the old word verified as automatic checks', () => { expect(Coverage.parse({ status: 'verified' }).status).toBe('automatic'); expect(Coverage.parse({ status: 'missing' }).status).toBe('incomplete'); });
});
describe('corrections', () => {
  const c = (p: Partial<Correction>): Correction => ({ network: 'test', line: '1', do: 'insert', station: 'x', why: '', source: '', checked: '', ...p }), at = (n: string) => n;
  const go = (p: Partial<Correction>, ...runs: string[]) => correctRuns(c(p), runs.map((r, i) => [`k${i}`, r.split(' ')]), at).runs.map(([, s]) => s.join(' '));
  it('inserts a missing stop in both directions, and once only', () => { expect(go({ between: ['a', 'b'] }, 'a b c', 'c b a')).toEqual(['a x b c', 'c b x a']); expect(go({ between: ['a', 'b'] }, 'a x b')).toEqual(['a x b']); });
  it('removes a stop', () => expect(go({ do: 'remove' }, 'a x b')).toEqual(['a b']));
  it('cuts a closed end', () => expect(go({ do: 'cut', skips: ['z'] }, 'a b x y z', 'z y x b a')).toEqual(['a b x', 'x b a']));
  it('adds the way back', () => expect(go({ do: 'mirror' }, 'a b x')).toEqual(['a b x', 'x b a']));
});
describe('names', () => {
  it('falls back to a Latin name for scripts most readers cannot read', () => { expect(pickName({ local: 'تونس', fr: 'Tunis' }, 'en')).toBe('Tunis'); expect(pickName({ local: '北京', latin: 'Běijīng' }, 'en')).toBe('Běijīng'); expect(pickName({ local: 'Landstraße', ja: 'ランド通り' }, 'en')).toBe('Landstraße'); });
});
