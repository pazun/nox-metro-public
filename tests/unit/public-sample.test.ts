import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { Router } from '../../src/core/routing.ts';
import { catalogEntry } from '../../src/core/catalog.ts';

const files = readdirSync('data/networks').filter(f => f.endsWith('.json'));
it('ships a useful, source-allowlisted public sample with no operator timetable extracts', () => {
  expect(files).toHaveLength(31);
  for (const file of files) {
    const n = JSON.parse(readFileSync(`data/networks/${file}`, 'utf8')) as NetworkDoc;
    expect(n.sources.map(s => [s.id, s.license]).sort()).toEqual([['osm', 'ODbL-1.0'], ['validator', 'ODbL-1.0'], ['wikidata', 'CC0-1.0']]);
    expect(n.segments.every(s => s.basis === 'estimated')).toBe(true);
    expect(n.lines.every(l => !l.check || l.check.level === 'automatic')).toBe(true);
    expect(existsSync(`data/timetables/${file}`)).toBe(false);
    expect(catalogEntry({ network: n }, n.coverage.updated ?? '').publishedTimes).toBe(0);
  }
});
it('plans actual journeys on the included example network', () => {
  const n = JSON.parse(readFileSync('data/networks/seville.json', 'utf8')) as NetworkDoc;
  const station = (name: string) => n.stations.find(s => s.names.local === name)!.id;
  const r = new Router(n);
  for (const [a, b] of [['Ciudad Expo','Montequinto'], ['Montequinto','Ciudad Expo']]) {
    const journeys = r.plan(station(a), station(b)).journeys;
    expect(journeys.length).toBeGreaterThan(0);
    expect(journeys[0].seconds).toBeGreaterThan(0);
  }
});
