/**
 * Compares our journeys with operators' own planners. Network access needed, a handful of requests, one at a time.
 *   npx tsx scripts/check-planners.ts            writes data/catalog/planner-check.json
 * TfL's Journey Planner API (London) and Entur's (Oslo) are open. Ours are timetable-based totals with an average
 * wait; the planners give real departures, so a few minutes' difference is expected.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Router, type RideLeg } from '../src/core/routing.ts';
import type { NetworkDoc } from '../src/core/schema.ts';
import { fold } from '../src/core/text.ts';

const UA = { 'user-agent': 'nox-metro-data-pipeline/1.0' }, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LONDON = [['Bank', 'Stratford'], ['Heathrow Terminal 5', "King's Cross St Pancras"], ['Oxford Circus', 'Wimbledon'], ['Brixton', 'Walthamstow Central'], ['Morden', 'High Barnet'], ['Richmond', 'Barking'], ['Greenwich', 'Bank'], ['Chesham', 'Baker Street'], ['Mill Hill East', 'Waterloo'], ['Kensington Olympia', 'Clapham Junction']];
const OSLO = [['Majorstuen', 'Tøyen'], ['Frognerseteren', 'Jernbanetorget'], ['Vestli', 'Nationaltheatret'], ['Bergkrystallen', 'Storo'], ['Kolsås', 'Mortensrud']];
/** Next Wednesday at 11:00, an ordinary daytime. */
const day = (() => { const d = new Date(); do d.setDate(d.getDate() + 1); while (d.getDay() !== 3 || (d.getMonth() === 11 && d.getDate() > 22) || (d.getMonth() === 0 && d.getDate() < 7)); return d.toISOString().slice(0, 10); })();
interface Result { network: string; from: string; to: string; ours: { min: number; lines: string[] }; planner: { min: number; lines: string[] }; name: string; day: string; sameLines: boolean }
const load = (id: string) => new Router(JSON.parse(readFileSync(`data/networks/${id}.json`, 'utf8')) as NetworkDoc);
const at = (r: Router, name: string) => [...r.stations.values()].filter((s) => s.status === 'open' && [s.names.local, s.names.en ?? '', ...s.altNames].some((x) => fold(x) === fold(name))).sort((a, b) => r.linesAt(b.id).length - r.linesAt(a.id).length)[0];
const out: Result[] = [];
async function tfl(r: Router, from: string, to: string) {
  const a = at(r, from), b = at(r, to), p = (s: typeof a) => `${s.coord[1]},${s.coord[0]}`;
  const u = `https://api.tfl.gov.uk/Journey/JourneyResults/${p(a)}/to/${p(b)}?mode=tube,dlr,overground,elizabeth-line,walking&date=${day.replaceAll('-', '')}&time=1100&timeIs=Departing&journeyPreference=LeastTime`;
  const j = await (await fetch(u, { headers: UA })).json() as { journeys?: { duration: number; legs: { duration: number; mode: { id: string }; routeOptions: { name: string }[] }[] }[] };
  // Coordinates add a walk from the street at both ends, which we leave out.
  return (j.journeys ?? []).map((x) => { const l = [...x.legs]; if (l[0].mode.id === 'walking') l.shift(); if (l.at(-1)?.mode.id === 'walking') l.pop(); return { min: l.reduce((s, y) => s + y.duration, 0), lines: l.filter((y) => y.mode.id !== 'walking').map((y) => y.routeOptions[0]?.name ?? '') }; }).sort((x, y) => x.min - y.min)[0];
}
async function entur(r: Router, from: string, to: string) {
  const p = (s: ReturnType<typeof at>) => `{coordinates:{latitude:${s.coord[1]},longitude:${s.coord[0]}}}`;
  const q = `{trip(from:${p(at(r, from))},to:${p(at(r, to))},dateTime:"${day}T11:00:00+01:00",numTripPatterns:6,modes:{accessMode:foot,egressMode:foot,transportModes:[{transportMode:metro}]}){tripPatterns{legs{mode duration line{publicCode}}}}}`;
  const j = await (await fetch('https://api.entur.io/journey-planner/v3/graphql', { method: 'POST', headers: { ...UA, 'content-type': 'application/json', 'ET-Client-Name': 'noxmetro-datapipeline' }, body: JSON.stringify({ query: q }) })).json() as { data?: { trip: { tripPatterns: { legs: { mode: string; duration: number; line?: { publicCode: string } }[] }[] } } };
  return (j.data?.trip.tripPatterns ?? []).map((x) => { const l = [...x.legs]; if (l[0]?.mode === 'foot') l.shift(); if (l.at(-1)?.mode === 'foot') l.pop(); return { min: Math.round(l.reduce((s, y) => s + y.duration, 0) / 60), lines: l.flatMap((y) => (y.line ? [y.line.publicCode] : [])) }; }).filter((x) => x.lines.length).sort((x, y) => x.min - y.min)[0];
}
for (const [id, pairs, ask, name] of [['london', LONDON, tfl, 'TfL Journey Planner'], ['oslo', OSLO, entur, 'Entur']] as const) {
  const r = load(id);
  for (const [from, to] of pairs) {
    const a = at(r, from), b = at(r, to); if (!a || !b) { console.log(`${id}: no station ${a ? to : from}`); continue; }
    let real; try { real = await ask(r, from, to); } catch (e) { console.log(id, from, to, String(e)); }
    await wait(1200);
    if (!real) { console.log(`${id}: no answer for ${from} to ${to}`); continue; }
    const js = r.plan(a.id, b.id).journeys, ref = (l: RideLeg) => [...new Set([l.lineId, ...l.also].map((x) => r.net.lines.find((y) => y.id === x)!).map((y) => (id === 'london' && y.mode === 'light_rail' ? 'DLR' : y.ref)))], rides = (j: (typeof js)[0]) => j.legs.filter((l): l is RideLeg => l.kind === 'ride');
    const fits = (j: (typeof js)[0]) => rides(j).length === real.lines.length && rides(j).every((l, i) => ref(l).some((x) => fold(real.lines[i]).includes(fold(x))));
    const j = js.find(fits) ?? js[0];
    // Riding and changing only: the first wait depends on the clock.
    out.push({ network: id, from, to, ours: { min: Math.round((j.seconds - rides(j)[0].waitSec) / 60), lines: rides(j).map((l) => ref(l).join(' or ')) }, planner: real, name, day, sameLines: fits(j) });
    const o = out.at(-1)!; console.log(`${id}: ${from} to ${to}: ours ${o.ours.min} min ${o.ours.lines.join(' + ')} | planner ${o.planner.min} min ${o.planner.lines.join(' + ')}${o.sameLines ? '' : '  DIFFERENT LINES'}`);
  }
}
writeFileSync('data/catalog/planner-check.json', JSON.stringify(out, null, 1) + '\n');
