/** Real journeys on the published dataset. Each expectation can be checked on the operator's map; minutes come with room. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Router, type RideLeg } from '../../src/core/routing.ts';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { fold } from '../../src/core/text.ts';

const routers = new Map<string, Router>();
const router = (id: string) => { let r = routers.get(id); if (!r) routers.set(id, (r = new Router(JSON.parse(readFileSync(`data/networks/${id}.json`, 'utf8')) as NetworkDoc))); return r; };
const names = (r: Router, id: string) => { const s = r.stations.get(id)!; return [...Object.values(s.names), ...s.altNames].map((x) => fold(x!)); };
function at(r: Router, name: string): string {
  const f = [...r.stations.values()].filter((s) => names(r, s.id).includes(fold(name))).sort((a, b) => r.linesAt(b.id).length - r.linesAt(a.id).length)[0];
  if (!f) throw new Error(`${r.net.id} has no station ${name}`);
  return f.id;
}
const rides = (l: { kind: string }[]) => l.filter((x): x is RideLeg => x.kind === 'ride');
/** network, from, to, lines in order (any of the interchangeable ones), a terminus shown for the first train, minutes from and to. */
const CASES: [string, string, string, string, string, number, number][] = [
  ['almaty', 'Raiymbek batyr', 'Moskva', '1', 'Qalqaman', 23, 29],
  ['almaty', 'Qalqaman', 'Abay', '1', 'Raiymbek batyr', 26, 33],
  ['berlin', 'Alexanderplatz', 'Zoologischer Garten', 'S7', 'Potsdam Hauptbahnhof', 12, 20],
  ['berlin', 'Hermannplatz', 'Rathaus Steglitz', 'U7 U9', 'Rathaus Spandau', 22, 33],
  ['berlin', 'Westkreuz', 'Schönhauser Allee', 'S41', 'clockwise', 20, 30],
  ['leipzig', 'Leipzig Markt', 'Halle (Saale) Hauptbahnhof', 'S 5', 'Halle-Trotha', 28, 46],
  ['leipzig', 'Leipzig Hauptbahnhof', 'Leipzig Messe', 'S 5', 'Halle-Trotha', 12, 26],
  ['london', 'Bank', 'Stratford', 'Central', 'Epping', 11, 17],
  ['london', 'Brixton', 'Walthamstow Central', 'Victoria', 'Walthamstow Central', 28, 38],
  ['london', 'Marble Arch', 'Bond Street', 'Central', 'Epping', 2, 6],
  ['paris', 'Châtelet', 'La Défense - Grande Arche', 'A', 'Saint-Germain-en-Laye', 15, 25],
  ['paris', 'Montparnasse-Bienvenüe', 'République', '4 11', 'Porte de Clignancourt', 15, 26],
  ['tokyo', 'Shibuya', 'Ginza', 'G', 'Asakusa', 14, 20],
  ['tokyo', 'Ueno', 'Ikebukuro', 'JY', 'anticlockwise', 15, 21],
  ['new-york', 'Van Cortlandt Park–242nd Street', 'South Ferry', '1', 'South Ferry', 52, 66],
  ['new-york', 'Times Square–42nd Street', 'Coney Island–Stillwell Avenue', 'N', 'Coney Island–Stillwell Avenue', 48, 66],
  ['vienna', 'Stephansplatz', 'Schönbrunn', 'U1 U4', 'Oberlaa', 14, 24],
  ['tashkent', 'Chorsu', 'Alisher Navoiy', '2', '', 4, 11],
  ['minsk', 'Niamiha', 'Instytut Kultury', '2 1', 'Mahilioŭskaja', 10, 18],
  ['lausanne', 'Ouchy-Olympique', 'Croisettes', 'm2', 'Croisettes', 18, 26],
  ['glasgow', 'Cessnock', 'Kelvinhall', 'Subway', 'clockwise', 6, 13],
  ['sofia', 'Serdika', 'Sofia Airport', 'M4', 'Sofia Airport', 24, 37],
  ['genoa', 'Brin', 'Brignole', 'Metropolitana', 'Brignole', 15, 25],
  ['budapest', 'Deák Ferenc tér', 'Kelenföld vasútállomás', 'M3 M4', 'Kőbánya-Kispest', 15, 24],
  ['dubai', 'Al Furjan', 'Jumeirah Golf Estates', 'Red', '', 3, 9],
  ['helsinki', 'Rautatientori', 'Matinkylä', 'M1', 'Kivenlahti', 20, 30],
  ['moscow', 'Комсомольская', 'Парк культуры', '1', 'Потапово', 12, 18],
  ['moscow', 'Киевская', 'Китай-город', '5 7', 'clockwise', 14, 22],
  ['seoul', '강남', '홍대입구', '2', 'clockwise', 36, 50],
  ['shanghai', '人民广场', '浦东1号2号航站楼', '2', '', 55, 80],
  ['toronto', 'Finch', 'Kennedy', '1 2', 'Vaughan Metropolitan Centre', 45, 58],
  ['sydney', 'Central', 'Parramatta', 'T1', '', 27, 40],
  ['sydney', 'Chatswood', 'Parramatta', 'M1 T1', 'Bankstown', 45, 60],
  ['cleveland', 'Tower City', 'Airport', 'Red', 'Airport', 28, 42],
];
describe.skipIf(!CASES.every(([id]) => existsSync(`data/networks/${id}.json`)))('production-fixture real journeys (full dataset required)', () => {
  it.each(CASES)('%s: %s to %s on %s', (id, from, to, lines, towards, min, max) => {
    const r = router(id), j = r.plan(at(r, from), at(r, to)).journeys[0], ref = (x: string) => r.net.lines.find((l) => l.id === x)!.ref, legs = rides(j.legs);
    const want = lines.startsWith('S ') ? [lines] : lines.split(' ');
    expect(legs).toHaveLength(want.length);
    want.forEach((w, i) => expect([legs[i].lineId, ...legs[i].also].map(ref)).toContain(w));
    if (/clockwise$/.test(towards)) expect(legs[0].loop).toBe(towards);
    else if (towards) expect(legs[0].towards.flatMap((x) => names(r, x))).toContain(fold(towards));
    expect(j.seconds / 60).toBeGreaterThanOrEqual(min); expect(j.seconds / 60).toBeLessThanOrEqual(max);
  });
  it.each([
    ['hong-kong', 'Hong Kong', 'Central', 'in-station'], ['tokyo', 'Korakuen', 'Kasuga', 'in-station'], ['tokyo', 'Mitsukoshimae', 'Shin-Nihombashi', 'in-station'], ['paris', 'Cluny-La Sorbonne', 'Saint-Michel Notre-Dame', 'in-station'],
    ['bangkok', 'Si Lom', 'Sala Daeng', 'street'], ['fukuoka', 'Tenjin', 'Tenjin-Minami', 'street'], ['moscow', 'Voykovskaya', 'Baltiyskaya', 'street'], ['washington-d-c', 'Farragut West', 'Farragut North', 'street'], ['london', 'Seven Sisters', 'South Tottenham', 'street'],
  ])('%s: knows the interchange between %s and %s', (id, a, b, kind) => {
    const r = router(id), x = at(r, a), y = at(r, b); expect(r.net.transfers.find((t) => (t.from === x && t.to === y) || (t.from === y && t.to === x))?.kind).toBe(kind);
  });
  it('changes from the Airport Express to the Island line in Hong Kong', () => {
    const r = router('hong-kong'), j = r.plan(at(r, 'Airport'), at(r, 'Causeway Bay')).journeys[0], legs = rides(j.legs);
    expect(legs.map((l) => r.net.lines.find((x) => x.id === l.lineId)!.ref)).toEqual(['AEL', 'ISL']); expect(j.seconds / 60).toBeGreaterThan(30); expect(j.seconds / 60).toBeLessThan(55);
  });
  it('offers a slower journey with fewer changes', () => {
    // Riding round on the circle line takes longer than cutting through, and saves the change.
    const r = router('moscow'), all = r.plan(at(r, 'Киевская'), at(r, 'Таганская')).journeys, n = (j: (typeof all)[number]) => rides(j.legs).length;
    expect(Math.min(...all.map(n))).toBe(1); expect(all.find((j) => n(j) === 1)!.seconds).toBeGreaterThanOrEqual(all[0].seconds);
  });
  it('takes the shorter way round a circle, in both directions', () => {
    for (const [city, a, b, line] of [['moscow', 'Комсомольская', 'Курская', '5'], ['seoul', '시청', '충정로', '2'], ['glasgow', 'Hillhead', 'Kelvinbridge', '']]) {
      const r = router(city), one = rides(r.plan(at(r, a), at(r, b)).journeys[0].legs), back = rides(r.plan(at(r, b), at(r, a)).journeys[0].legs);
      expect([one.length, back.length, one[0].stations.length, back[0].stations.length], city).toEqual([1, 1, 2, 2]); if (line) expect(one[0].lineId).toBe(line);
      expect(new Set([one[0].loop, back[0].loop]), city).toEqual(new Set(['clockwise', 'anticlockwise']));
    }
  });
  it('has the times and gaps that the Almaty metro states', () => {
    const r = router('almaty'), j = r.plan(at(r, 'Raiymbek batyr'), at(r, 'Qalqaman')).journeys[0], leg = rides(j.legs)[0];
    expect(leg.stations).toHaveLength(12); expect(leg.seconds / 60).toBeGreaterThan(29); expect(leg.seconds / 60).toBeLessThan(33); expect(leg.waitSec).toBe(310);
  });
  it('knows one-way sections: line 10 in Auteuil, Paris', () => {
    const r = router('paris'), go = (a: string, b: string) => rides(r.plan(at(r, a), at(r, b)).journeys[0].legs);
    expect(go('Javel - André Citroën', "Église d'Auteuil").length).toBe(1);
    // Trains towards Austerlitz do not call at Église d'Auteuil, so the way there from Boulogne is a change further on.
    expect(go('Boulogne - Jean Jaurès', "Église d'Auteuil").length).toBe(2);
  });
  it('does not send anyone through a closed section', () => {
    const v = router('vienna'); expect(v.plan(at(v, 'Karlsplatz'), at(v, 'Flughafen Wien')).error).toBe('disconnected'); expect(v.net.notices?.length).toBeGreaterThan(0);
    const c = router('cleveland'); expect(c.linesAt([...c.stations.values()].find((s) => s.names.local === 'Settlers Landing')?.id ?? 'none')).toEqual([]);
  });
});
describe('every network', () => {
  const all = readdirSync('data/networks').map((f) => f.replace('.json', ''));
  it('needs no change to stay on a circular train', () => {
    const wrong: string[] = [];
    for (const id of all) { const r = new Router(JSON.parse(readFileSync(`data/networks/${id}.json`, 'utf8')) as NetworkDoc); for (const s of r.net.services) { if (s.status !== 'open' || s.stations.length < 8 || s.stations[0] !== s.stations.at(-1)) continue; const j = r.plan(s.stations.at(-3)!, s.stations[2]).journeys[0]; if (j && rides(j.legs).length > 1 && rides(j.legs).every((l) => l.lineId === s.lineId)) wrong.push(`${id} ${s.lineId}`); } }
    expect(wrong).toEqual([]);
  });
  it.skipIf(!['paris','boston','new-york'].every(id => existsSync(`data/networks/${id}.json`)))('uses transfers declared by the operator as interchanges and not as guesses', () => {
    for (const [city, a, b] of [['paris', 'Châtelet', 'Châtelet - Les Halles'], ['boston', 'Downtown Crossing', 'Park Street'], ['new-york', 'Junius Street', 'Livonia Avenue']]) {
      const n = JSON.parse(readFileSync(`data/networks/${city}.json`, 'utf8')), at = (x: string) => new Set(n.stations.filter((s: any) => Object.values(s.names).includes(x)).map((s: any) => s.id)), A = at(a), B = at(b);
      expect(n.transfers.find((t: any) => (A.has(t.from) && B.has(t.to)) || (A.has(t.to) && B.has(t.from))), city).toMatchObject({ kind: 'in-station', evidence: 'mapped' });
    }
  });
});
