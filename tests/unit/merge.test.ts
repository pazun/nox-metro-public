import { describe, expect, it } from 'vitest';
import { diff } from '../../src/core/diff.ts';
import { moveNodes, removeStation, updateLine } from '../../src/core/editor/ops.ts';
import { alignIds, keepDiagram, merge } from '../../src/core/merge.ts';
import type { Bundle } from '../../src/core/schema.ts';
import { validate } from '../../src/core/validate.ts';
import { bundleOf, cross, ln, net, st } from './fixtures.ts';

const base = bundleOf(cross());
const edit = (b: Bundle, f: (n: Bundle['network']) => void): Bundle => { const c = structuredClone(b); f(c.network); return c; };
const codes = (n: Bundle['network']) => validate(n).issues.map((i) => i.code);

describe('taking over a newer dataset', () => {
  it('takes what the dataset changed and keeps what was edited', () => {
    const mine = updateLine(base, '1', { color: '#ff0000' });
    const next = edit(base, (n) => { n.stations.push(st('z', 5, 0)); for (const s of n.services.filter((x) => x.lineId === '1')) { if (s.stations[0] === 'a') s.stations.push('z'); else s.stations.unshift('z'); } n.stations[1].names.local = 'Bee'; });
    const { bundle, clashes } = merge(base, mine, next), n = bundle.network;
    expect(clashes).toEqual([]); expect(n.lines[0].color).toBe('#ff0000'); expect(n.stations.find((s) => s.id === 'b')!.names.local).toBe('Bee'); expect(n.services[0].stations).toEqual(['a', 'b', 'c', 'd', 'e', 'z']);
  });
  it('keeps the edit when both sides changed the same field, and says so', () => {
    const r = merge(base, updateLine(base, '1', { color: '#ff0000' }), updateLine(base, '1', { color: '#00ff00' }));
    expect(r.bundle.network.lines[0].color).toBe('#ff0000'); expect(r.clashes).toEqual([{ what: 'line', label: 'Line 1', fields: ['color'] }]);
  });
  it('does not take a different key order for a change', () => {
    const next = edit(base, (n) => { n.lines = n.lines.map((l) => Object.fromEntries(Object.entries(l).reverse()) as typeof l); });
    expect(merge(base, base, next).clashes).toEqual([]); expect(merge(base, updateLine(base, '1', { color: '#ff0000' }), next).clashes).toEqual([]);
  });
  it('keeps deleted stations deleted, and brings back one that a service still needs', () => {
    expect(merge(base, removeStation(base, 'b'), base).bundle.network.stations.map((s) => s.id)).not.toContain('b');
    const mine = edit(base, (n) => { n.services[0].stations = ['a', 'b', 'c', 'e']; }), next = edit(base, (n) => { n.stations = n.stations.filter((s) => s.id !== 'b'); for (const s of n.services) s.stations = s.stations.filter((x) => x !== 'b'); });
    const r = merge(base, mine, next); expect(r.bundle.network.stations.some((s) => s.id === 'b')).toBe(true); expect(validate(r.bundle.network).errors).toBe(0); expect(r.clashes.some((c) => c.what === 'station')).toBe(true);
  });
  it('leaves symbols placed by hand where they are and finds room for new stations', () => {
    const mine = moveNodes(base, ['d'], 40, 25), next = edit(base, (n) => { n.stations.push(st('z', 5, 0)); n.services[0].stations.push('z'); n.services[1].stations.unshift('z'); });
    const r = keepDiagram(mine, merge(base, mine, next).bundle), at = (b: Bundle, i: string) => { const x = b.layout.nodes.find((y) => y.stations.includes(i))!; return [x.x, x.y]; };
    for (const s of base.network.stations) expect(at(r, s.id)).toEqual(at(mine, s.id));
    expect(at(r, 'z').every(Number.isFinite)).toBe(true); expect(validate(r.network, r.layout).errors).toBe(0);
  });
  it('recognises the stations and lines of an imported file under other identifiers', () => {
    const c = cross(), S = (i: string) => `gtfs-${i}`, other: Bundle['network'] = { ...c, id: 'file', stations: c.stations.map((s) => ({ ...s, id: S(s.id), coord: [s.coord[0] + 0.001, s.coord[1]] as [number, number] })), lines: c.lines.map((l) => ({ ...l, id: `r${l.id}` })), services: c.services.map((s) => ({ ...s, id: `t${s.id}`, lineId: `r${s.lineId}`, stations: s.stations.map(S) })) };
    const r = alignIds(base, bundleOf(other)); expect(r.network.id).toBe('test'); expect(r.network.stations.map((s) => s.id)).toEqual(c.stations.map((s) => s.id));
    expect(diff(base, r).filter((x) => x.kind !== 'changed')).toEqual([]);
  });
});
describe('checks before publishing', () => {
  it('finds the same station entered twice', () => {
    const same = (transfers: Bundle['network']['transfers']) => net([st('a', 0, 0), st('b', 1, 0), st('b2', 1.05, 0, { names: { local: 'B' } }), st('c', 2, 0)], [ln('1'), ln('2')], { 1: ['a b'], 2: ['b2 c'] }, { transfers });
    expect(codes(same([]))).toContain('duplicate-station'); expect(codes(same([{ from: 'b', to: 'b2', seconds: 120, basis: 'estimated', kind: 'in-station', evidence: 'manual', wheelchair: 'unknown' }]))).not.toContain('duplicate-station');
  });
  it('finds a branch without its return service', () => {
    expect(codes(net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0), st('d', 2, 1)], [ln('1')], { 1: ['a b c', '> a b d'] }))).toContain('incomplete-branch');
    expect(codes(cross())).not.toContain('incomplete-branch');
  });
  it('finds stations in an impossible place', () => {
    expect(codes(net([st('a', 0, 0), st('b', 1, 30), st('c', 2, 0)], [ln('1')], { 1: ['a b c'] }))).toContain('misplaced');
    expect(codes(net([st('a', 0, 0), st('b', 80, 0)], [ln('1')], { 1: ['a b'] }))).toContain('long-hop');
  });
});
