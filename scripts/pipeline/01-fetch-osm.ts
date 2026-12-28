/**
 * Step 1. Discover rapid-transit networks and download their raw OpenStreetMap data.
 *
 * Discovery index: the public output of the "subways" validator (Apache-2.0 code, ODbL data), which lists
 * 320+ networks and the ordered stations of every route relation. Names, accessibility, entrances and
 * operator details are then fetched from OpenStreetMap itself through the Overpass API, by element id.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import type { ValidatorCity } from './types.ts';
import { CACHE, cachedFetch, chunk, overpass, pool, writeJson, type OsmElement } from './lib.ts';

const BASE = 'https://cdn.organicmaps.app/subway';
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

const index = (await cachedFetch(`${BASE}/index.html`, 'validator/index.html')).toString();
const pages = [...new Set([...index.matchAll(/href="([a-z-]+\.html)"/g)].map((m) => m[1]))].filter((p) => p !== 'render.html');
const html = await pool(pages, 5, async (p) => (await cachedFetch(`${BASE}/${p}`, `validator/${p}`)).toString());

const lines = (b: string) => b.split(/<br\s*\/?>|\n/).map((s) => s.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').trim()).filter(Boolean);
const cities: ValidatorCity[] = [];
pages.forEach((page, i) => {
  const rows = html[i].split(/<tr[^>]*>\s*<td[^>]*class="[^"]*bold/).slice(1);
  for (const r of rows) {
    const slug = /href="([^"]+)\.yaml"/.exec(r)?.[1];
    if (!slug) continue;
    const text = r.replace(/<br\s*\/?>/g, '\n');
    const name = /^[^>]*>\s*([^<]+?)\s*</.exec(r)?.[1] ?? slug;
    const pair = (k: string): [number, number] => {
      const m = new RegExp(`\\b${k}:\\s*(\\d+)\\s*/\\s*(\\d+)`).exec(text.replace(/<[^>]+>/g, ' '));
      return m ? [Number(m[1]), Number(m[2])] : [0, 0];
    };
    const errBlock = /<div class="errors">[\s\S]*?<\/div>([\s\S]*?)<\/div>/.exec(r)?.[1] ?? '';
    const warnBlock = /<div class="warnings">[\s\S]*?<\/div>([\s\S]*?)<\/div>/.exec(r)?.[1] ?? '';
    cities.push({
      slug, name, countryPage: page.replace('.html', ''),
      found: { sub: pair('sub'), lr: pair('lr'), st: pair('st'), int: pair('int') },
      errors: lines(errBlock), warnings: lines(warnBlock).length,
    });
  }
});
log(`${pages.length} countries, ${cities.length} networks in the discovery index`);

await pool(cities, 5, async (c) => {
  await cachedFetch(`${BASE}/${encodeURI(c.slug)}.yaml`, `validator/${c.slug}.yaml`);
  await cachedFetch(`${BASE}/${encodeURI(c.slug)}.geojson`, `validator/${c.slug}.geojson`);
});
writeJson(join(CACHE, 'stage/validator-cities.json'), cities);

const st = { n: new Set<number>(), w: new Set<number>(), r: new Set<number>() };
const routes = new Set<number>();
for (const c of cities) {
  const y = YAML.parse(readFileSync(join(CACHE, `validator/${c.slug}.yaml`), 'utf8'), { uniqueKeys: false });
  for (const s of y.stations ?? []) {
    const m = /\(([nwr])(\d+)\)$/.exec(s);
    if (m) st[m[1] as 'n'].add(Number(m[2]));
  }
  for (const g of y.transfers ?? []) for (const s of g ?? []) {
    const m = /\((r)(\d+)\)$/.exec(s);
    if (m) st.r.add(Number(m[2]));
  }
  for (const r of y.routes ?? []) for (const k of Object.keys(r.itineraries ?? {})) routes.add(Number(k.slice(1)));
}
log(`stations: ${st.n.size} nodes, ${st.w.size} ways, ${st.r.size} stop areas; ${routes.size} route relations`);

const jobs: [string, string][] = [];
const srt = (s: Set<number>) => [...s].sort((a, b) => a - b);
const AREA_OUT = '.a out body;node(r.a)["railway"~"^(station|halt|tram_stop|subway_entrance|train_station_entrance)$"];out body;';
for (const ids of chunk(srt(st.n), 2500)) jobs.push(['nodes', `[out:json][timeout:150];node(id:${ids});out body;`]);
for (const ids of chunk(srt(st.w), 1500)) jobs.push(['ways', `[out:json][timeout:150];way(id:${ids});out tags center;`]);
for (const ids of chunk(srt(st.r), 700)) jobs.push(['areas', `[out:json][timeout:150];rel(id:${ids})->.a;${AREA_OUT}`]);
for (const ids of chunk(srt(st.n), 1200))
  jobs.push(['node-areas', `[out:json][timeout:150];node(id:${ids})->.n;rel(bn.n)["public_transport"="stop_area"]->.a;${AREA_OUT}`]);
for (const ids of chunk(srt(routes), 500))
  jobs.push(['routes', `[out:json][timeout:150];rel(id:${ids})->.a;.a out tags;rel(br.a)["type"="route_master"];out body;`]);

let done = 0;
const failed: string[] = [];
const all = new Map<string, OsmElement>();
await pool(jobs, 3, async ([label, q], i) => {
  try {
    for (const e of await overpass(q, label)) {
      const k = e.type[0] + e.id;
      const prev = all.get(k);
      all.set(k, prev ? { ...prev, ...e, tags: e.tags ?? prev.tags, members: e.members ?? prev.members } : e);
    }
    log(`${++done}/${jobs.length} ${label}`);
  } catch (e) {
    failed.push(`${label}#${i}: ${e}`);
    log(`FAILED ${label}#${i}`, String(e));
  }
});
// Some stations are mapped as an area (a multipolygon relation) that has no station node inside. Ask for the centre of those.
const areaOnly = srt(st.r).filter((id) => !(all.get(`r${id}`)?.members ?? []).some((m) => all.get(m.type[0] + m.ref)?.lon !== undefined && all.get(m.type[0] + m.ref)?.tags?.railway !== 'subway_entrance'));
for (const ids of chunk(areaOnly, 300)) {
  try { for (const e of await overpass(`[out:json][timeout:150];rel(id:${ids});out tags center;`, 'area-centres')) all.set(`r${e.id}`, { ...all.get(`r${e.id}`), ...e, members: all.get(`r${e.id}`)?.members }); log(`${areaOnly.length} stations mapped as areas`); }
  catch (e) { failed.push(`area-centres: ${e}`); }
}
writeJson(join(CACHE, 'stage/osm-elements.json'), [...all.values()], false);
log(`wrote ${all.size} OSM elements`);
if (failed.length) {
  console.error(`${failed.length} queries failed. Run the step again: finished queries are cached.\n` + failed.join('\n'));
  process.exit(1);
}
