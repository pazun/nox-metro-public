import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePolyline, encodePolyline, simplify } from '../../src/core/geo.ts';
import { labelInputs, sceneToSvg } from '../../src/core/layout/export.ts';
import { generateLayout } from '../../src/core/layout/index.ts';
import { placeLabels, wrap } from '../../src/core/layout/labels.ts';
import { buildScene } from '../../src/core/layout/render.ts';
import { contrast, inkOn, onCanvas } from '../../src/core/palette.ts';
import type { LayoutDoc, LonLat, NetworkDoc } from '../../src/core/schema.ts';
import { cleanLineName, englishLineName, fold, matchScore, pickName, searchKeys, transliterate } from '../../src/core/text.ts';
import { cross, ln, net, st } from './fixtures.ts';

const load = (id: string) => ({ n: JSON.parse(readFileSync(`data/networks/${id}.json`, 'utf8')) as NetworkDoc, l: JSON.parse(readFileSync(`data/layouts/${id}.json`, 'utf8')) as LayoutDoc });
const octi = (l: LayoutDoc) => { const p = new Map(l.nodes.map((n) => [n.id, [n.x, n.y]])); let bad = 0, all = 0; for (const e of l.edges) { const q = [p.get(e.a)!, ...e.points, p.get(e.b)!]; for (let i = 1; i < q.length; i++) { const dx = Math.abs(q[i][0] - q[i - 1][0]), dy = Math.abs(q[i][1] - q[i - 1][1]); all++; if (Math.min(dx, dy, Math.abs(dx - dy)) > 1.2) bad++; } } return bad / all; };
describe('automatic layout', () => {
  it('keeps every station, on 45 degree track', () => { const n = cross(), l = generateLayout(n).layout; expect(l.nodes.flatMap((x) => x.stations).sort()).toEqual(n.stations.map((s) => s.id).sort()); expect(octi(l)).toBe(0); });
  it('handles loops, a single hop and an empty network', () => {
    const ring = Array.from({ length: 10 }, (_, i) => st(`s${i}`, 5 * Math.cos((i * Math.PI) / 5), 5 * Math.sin((i * Math.PI) / 5)));
    const l = generateLayout(net(ring, [ln('L')], { L: [`${ring.map((s) => s.id).join(' ')} s0`] })).layout; expect(l.edges).toHaveLength(10); expect(octi(l)).toBe(0);
    expect(generateLayout(net([st('a', 0, 0), st('b', 1, 1)], [ln('1')], { 1: ['a b'] })).layout.nodes).toHaveLength(2); expect(generateLayout(net([], [], {})).layout.nodes).toEqual([]);
  });
  it.each(readdirSync('data/networks').filter(f => f.endsWith('.json')).map(f => f.slice(0,-5)))('ships a clean diagram of %s', (id) => {
    const d = load(id);
    expect(octi(d.l)).toBeLessThan(0.02); const sc = buildScene(d.n, d.l), lab = placeLabels(sc, labelInputs(d.n, d.l, sc, 'en'));
    expect(sc.strokes.every((s) => !s.d.includes('NaN'))).toBe(true); expect(lab).toHaveLength(sc.symbols.length);
    // Names must not sit on each other.
    let hit = 0; for (let i = 0; i < lab.length; i++) for (let j = i + 1; j < lab.length; j++) { const a = lab[i].box, b = lab[j].box; if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 3 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 3) hit++; }
    expect(hit / lab.length).toBeLessThan(0.02);
  });
  it('exports standalone SVG with escaped names', () => { const n = cross(); n.stations[0].names.local = 'A & <B>'; const s = sceneToSvg(n, generateLayout(n).layout, { lang: 'local', dark: false, title: 'T' }); expect(s).toContain('A &amp; &lt;B&gt;'); expect(s.startsWith('<svg')).toBe(true); });
});
describe('text and colour helpers', () => {
  it('finds places across scripts, accents and typos', () => {
    const k = searchKeys({ local: 'Площадь Революции', en: 'Ploshchad Revolyutsii' }); for (const q of ['площадь', 'ploshchad rev', 'революции', 'revolyutsii']) expect(matchScore(k, fold(q))).toBeGreaterThan(0);
    expect(matchScore(searchKeys({ local: 'Châtelet–Les Halles' }), fold('chatelet les'))).toBeGreaterThan(50); expect(matchScore(searchKeys({ local: '新宿', en: 'Shinjuku' }), fold('新'))).toBeGreaterThan(0); expect(matchScore(searchKeys({ local: 'Alexanderplatz' }), fold('alexandrplatz'))).toBeGreaterThan(0); expect(transliterate('Χαλάνδρι')).toBe('Chalandri');
  });
  it('chooses display names', () => { expect(pickName({ local: 'Київ', en: 'Kyiv' }, 'en')).toBe('Kyiv'); expect(pickName({ local: 'Київ', en: 'Kyiv' }, 'local')).toBe('Київ'); expect(pickName({ local: 'Берестейська' }, 'en')).toMatch(/^Beresteys/); });
  it('keeps badges and pale lines readable', () => { for (const c of ['#ffd700', '#000000', '#e42313', '#c0c0c0']) expect(contrast(inkOn(c), c)).toBeGreaterThan(2.9); expect(contrast(onCanvas('#ffffcc', false), '#ffffff')).toBeGreaterThan(1.3); expect(contrast(onCanvas('#000000', true), '#0d1836')).toBeGreaterThan(1.8); });
  it('names lines in English when their sources do not', () => {
    const n = (local: string, ref: string, fr?: string) => englishLineName({ local, ...(fr && { fr }) }, ref);
    expect([n('北京地铁3号线', '3'), n('宁滁线', 'S4', 'ligne S4'), n('北京地铁八通线', '1E', 'Ligne Batong'), n('温州轨道交通S1线', 'S1')]).toEqual(['Line 3', 'Line S4', 'Batong Line', 'Line S1']);
    expect([n('Троицкая линия', '16'), n('МЦД-1 «Белорусско-Савёловский диаметр»', 'D1'), n('Большая кольцевая линия', '11')]).toEqual(['Troitskaya line', 'MCD-1', 'Big Circle Line']);
    expect([n('Línea 1', 'L1'), n('南京河西有轨电车', 'HEXI')]).toEqual([undefined, undefined]);
  });
  it('drops directions from line names', () => {
    expect(cleanLineName('U1 Oberlaa <=> Leopoldau')).toBeNull(); expect(cleanLineName('1 Bergkrystallen → Frognerseteren')).toBeNull(); expect(cleanLineName('Purple Line (Whitefield (Kadugodi) ⇔ Challaghatta)')).toBe('Purple Line'); expect(cleanLineName('LRT Bukit Panjang Line (Clockwise)')).toBe('LRT Bukit Panjang Line');
    expect(cleanLineName('MTR Tsuen Wan Line (Southbound)')).toBe('MTR Tsuen Wan Line'); expect(cleanLineName('Linea 7 : Napoli Porta Nolana || San Giorgio')).toBe('Linea 7'); expect(cleanLineName('Hudson–Bergen Light Rail (8th Street–Hoboken)')).toBe('Hudson–Bergen Light Rail'); for (const ok of ['Metro North West & Bankstown Line', 'Berryessa/North San José–Richmond Line', 'Orange Line (North-South Corridor)', 'Сокольническая линия']) expect(cleanLineName(ok)).toBe(ok);
  });
  it('wraps long names in balance', () => { expect(wrap('Kaisertor and Old Bridge', 2)).toHaveLength(2); expect(wrap('Bank', 3)).toEqual(['Bank']); });
  it('encodes track shapes', () => { const p: LonLat[] = [[-0.1, 51.5], [2.35, 48.85], [-120.2, 38.5]]; expect(decodePolyline(encodePolyline(p))).toEqual(p); expect(simplify([[0, 0], [1, 0.01], [2, 0]], 0.1)).toHaveLength(2); });
  it('writes one name for a symbol when the names only differ by a number or the city', () => {
    const many = Array.from({ length: 8 }, (_, i) => st(`w${i}`, i + 5, 3, { names: { local: `Wien ${'ABCDEFGH'[i]}hof` } }));
    const n = net([st('a', 0, 0), st('b', 1, 0, { names: { local: 'Serdika' } }), st('c', 1, 0.02, { names: { local: 'Serdika II' } }), st('d', 2, 0), st('e', 1, 1), st('f', 2, 2, { names: { local: 'Wien Mitte' } }), ...many],
      [ln('1'), ln('2'), ln('3')], { 1: ['a b d'], 2: ['c e'], 3: [`f ${many.map((x) => x.id).join(' ')}`] }, { city: { local: 'Wien' }, transfers: [{ from: 'b', to: 'c', seconds: 120, basis: 'estimated', kind: 'in-station', evidence: 'mapped', wheelchair: 'unknown' }] });
    const layout = generateLayout(n, null, { variants: 1, rounds: 1 }).layout, all = labelInputs(n, layout, buildScene(n, layout), 'en').map((l) => l.names.map((x) => x.text).join('/'));
    expect(all).toContain('Serdika'); expect(all.some((x) => x.includes('II'))).toBe(false);
    expect(all).toContain('Ahof'); expect(all).toContain('Wien Mitte');
  });
  it('keeps the fuller name when it names more than the shorter one', () => {
    const n = net([st('a', 0, 0), st('b', 1, 0, { names: { local: 'Les Halles' } }), st('c', 1, 0.02, { names: { local: 'Châtelet - Les Halles' } }), st('d', 2, 0), st('e', 1, 1)], [ln('1'), ln('2')], { 1: ['a b d'], 2: ['c e'] }, { transfers: [{ from: 'b', to: 'c', seconds: 120, basis: 'estimated', kind: 'in-station', evidence: 'mapped', wheelchair: 'unknown' }] });
    const layout = generateLayout(n, null, { variants: 1, rounds: 1 }).layout, all = labelInputs(n, layout, buildScene(n, layout), 'en').flatMap((l) => l.names.map((x) => x.text));
    expect(all).toContain('Châtelet - Les Halles'); expect(all).not.toContain('Les Halles');
  });
});
