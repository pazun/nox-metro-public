import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../src/core/import/csv.ts';
import { buildGtfs, readGtfs } from '../../src/core/import/gtfs.ts';
import { guessMapping, importTable, readTable } from '../../src/core/import/table.ts';
import { migrate, segKey } from '../../src/core/schema.ts';
import { parseBundle, validate } from '../../src/core/validate.ts';
import { bundleOf, cross } from './fixtures.ts';

const O = { id: 'demo', city: { local: 'Demo' }, country: 'XX' };
describe('spreadsheet import', () => {
  it('reads quotes, semicolons, line breaks and a BOM', () => { expect(parseCsv('\ufeffa;b\r\n"x;1";"say ""hi""\nthere"\r\n\r\n')).toEqual([{ a: 'x;1', b: 'say "hi"\nthere' }]); });
  it('builds lines, returns, times and interchanges', () => {
    const { columns, rows } = readTable('Line,Colour,Station,English,Lat,Lon,Minutes to next\nA,#e42313,Парк,Park,50.00,10.00,2\nA,,Центр,Centre,50.01,10.00,3\nA,,Вокзал,Station,50.02,10.00,\nB,00aa55,Рынок,Market,50.01,9.99,\nB,,Центр,Centre,50.01,10.00,\n');
    const map = { ...guessMapping(columns), minutes: 'Minutes to next' }; expect(map).toMatchObject({ line: 'Line', color: 'Colour', station: 'Station', name_en: 'English' });
    const r = importTable(rows, map, { ...O, source: 'Timetable 2026' }); expect(r.issues).toEqual([]); expect(r.stats).toMatchObject({ lines: 2, stations: 4, services: 4, publishedTimes: 4 });
    const n = r.bundle.network; expect(n.lines[1].color).toBe('#00aa55'); expect(n.stations.find((s) => s.names.en === 'Centre')!.id).toBe('centre'); expect(n.segments.find((s) => s.from === 'park')).toMatchObject({ seconds: 120, basis: 'published', source: 'import' }); expect(n.segments.find((s) => s.from === 'market')!.basis).toBe('estimated'); expect(validate(n).ok).toBe(true);
  });
  it('orders by sequence, keeps one-way runs, and marks guessed positions', () => {
    const r = importTable(readTable('line,station,lat,lon,order,oneway\n1,C,0.02,1,3,yes\n1,A,0.01,1,1,yes\n1,B,,,2,yes\n').rows, guessMapping(['line', 'station', 'lat', 'lon', 'order', 'oneway']), O), n = r.bundle.network;
    expect(n.services).toHaveLength(1); expect(n.services[0].stations).toEqual(['a', 'b', 'c']); const b = n.stations.find((s) => s.id === 'b')!; expect(b.coordBasis).toBe('estimated'); expect(b.coord[1]).toBeCloseTo(0.015); expect(r.issues[0].message).toContain('no usable coordinates');
  });
  it('reports missing columns and bad rows', () => { expect(importTable([], { line: 'l' }, O).issues[0].message).toContain('Station name'); const r = importTable([{ l: '1', s: '', a: '1', o: '1' }], { line: 'l', station: 's', lat: 'a', lon: 'o' }, O); expect(r.issues[0]).toMatchObject({ severity: 'error', row: 2 }); });
});
describe('GTFS import', () => {
  const trip = (id: string, route: string, dir: number, stops: string[], start: number) => ({ row: `${route},WD,${id},${dir},sh${dir}`, times: stops.map((s, i) => `${id},${String(start + Math.floor((i * 2) / 60)).padStart(2, '0')}:${String((i * 2) % 60).padStart(2, '0')}:00,${String(start).padStart(2, '0')}:${String(i * 2).padStart(2, '0')}:20,${s},${i + 1}`) });
  const T = [...[8, 9, 10, 11, 12, 13, 14, 15].flatMap((h) => [trip(`e${h}`, 'M1', 0, ['A1', 'B1', 'C1'], h), trip(`w${h}`, 'M1', 1, ['C2', 'B2', 'A2'], h)]), trip('short', 'M1', 0, ['A1', 'B1'], 7), trip('t', 'T9', 0, ['C1', 'D'], 9)];
  const zip = zipSync(Object.fromEntries(Object.entries({
    'agency.txt': 'agency_id,agency_name\n1,Demo Transit\n', 'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type,route_color\nM1,1,M1,Blue line,1,0033AA\nT9,1,9,"Tram, nine",0,\nBUS,1,5,Bus,3,\n',
    'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20260101,20261231\n', 'trips.txt': `route_id,service_id,trip_id,direction_id,shape_id\n${T.map((t) => t.row).join('\n')}\n`,
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding\nA,Alpha,50,10,1,,1\nB,Beta,50.01,10.01,1,,2\nC,Gamma,50.02,10.02,1,,\nA1,Alpha,50,10,0,A,\nA2,Alpha,50,10,0,A,\nB1,Beta,50.01,10.01,0,B,\nB2,Beta,50.01,10.01,0,B,\nC1,Gamma,50.02,10.02,0,C,\nC2,Gamma,50.02,10.02,0,C,\nD,Delta,50.03,10.04,0,,\n',
    'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence\r\n${T.flatMap((t) => t.times).join('\r\n')}`, 'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nsh0,50,10,1\nsh0,50.01,10.0,2\nsh0,50.01,10.01,3\nsh0,50.02,10.02,4\nsh1,50.02,10.02,1\nsh1,50,10,2\n',
  }).map(([k, v]) => [k, strToU8(v)])));
  it('lists rail routes and suggests the metro', () => { const f = readGtfs(zip); expect(f.publisher).toBe('Demo Transit'); expect(f.routes.map((r) => [r.id, r.mode, r.suggested])).toEqual([['M1', 'metro', true], ['T9', 'light_rail', false]]); expect(f.skipped).toBe(1); });
  it('builds stations from platforms, patterns, median times and headway', () => {
    const r = buildGtfs(readGtfs(zip), ['M1'], O), n = r.bundle.network; expect(r.stats).toMatchObject({ lines: 1, stations: 3, services: 2 }); expect(n.services[0].stations).toEqual(['a', 'b', 'c']);
    expect(n.segments.find((s) => s.from === 'a' && s.to === 'b')).toMatchObject({ seconds: 120, basis: 'published' }); expect(n.lines[0]).toMatchObject({ color: '#0033aa', headwaySec: 3600, headwayBasis: 'published' }); expect(n.stations.map((s) => s.wheelchair)).toEqual(['yes', 'no', 'unknown']); expect(r.bundle.geometry.shapes[segKey('m1', 'a', 'b')].length).toBeGreaterThan(12); expect(validate(n).ok).toBe(true);
  });
  it('explains broken files', () => { expect(() => readGtfs(strToU8('nope'))).toThrow(/not a readable zip/); expect(() => readGtfs(zipSync({ 'stops.txt': strToU8('a') }))).toThrow(/routes.txt/); });
});
describe('portable JSON', () => {
  it('round-trips and refuses newer or broken files', () => {
    const b = bundleOf(cross()); expect(parseBundle(JSON.parse(JSON.stringify(b))).bundle).toEqual(b); expect(() => migrate({ network: { schemaVersion: 99 } })).toThrow(/schema 99/);
    const bad = JSON.parse(JSON.stringify(b)); bad.network.lines[0].color = 'blue'; expect(parseBundle(bad).issues[0].message).toContain('hex colour');
  });
});
