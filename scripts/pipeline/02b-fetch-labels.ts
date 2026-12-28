/**
 * Step 2b. Multilingual city names and station facts from Wikidata (CC0), and stations that are mapped as
 * under construction or proposed in OpenStreetMap. Unopened stations are shown but never routed through.
 */
import { join } from 'node:path';
import { haversine } from '../../src/core/geo.ts';
import type { LonLat, Names } from '../../src/core/schema.ts';
import { COUNTRIES } from './countries.ts';
import { CACHE, cachedFetch, chunk, DATA, overpass, pool, readJson, writeJson, type OsmElement } from './lib.ts';
import type { SystemDef } from './types.ts';

const LANGS = ['en', 'ru', 'uk', 'kk', 'zh', 'ja', 'ko', 'ar', 'fa', 'he', 'hi', 'es', 'fr', 'de', 'it', 'pt', 'tr', 'pl', 'el', 'ka', 'hy'];
const sparql = async (q: string, name: string) => JSON.parse((await cachedFetch('https://query.wikidata.org/sparql?format=json', `wikidata/${name}.json`, {
  body: 'query=' + encodeURIComponent(q), headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/sparql-results+json' }, retries: 5,
})).toString()).results.bindings as Record<string, { value: string; 'xml:lang'?: string }>[];

const systems = readJson<SystemDef[]>(join(DATA, 'catalog/systems.json'));
const cities: Record<string, Names> = {};
for (const [i, part] of chunk(systems, 60).entries()) {
  const langs = [...new Set([...LANGS, ...part.map((s) => COUNTRIES[s.country][1])])];
  const rows = await sparql(`SELECT ?t ?l WHERE { VALUES ?t {${[...new Set(part.map((s) => s.cityArticle))].map((t) => JSON.stringify(t) + '@en').join(' ')}}
    ?a schema:name ?t; schema:isPartOf <https://en.wikipedia.org/>; schema:about ?i. ?i rdfs:label ?l. FILTER(lang(?l) IN (${langs.map((l) => `"${l}"`).join(',')})) }`, `cities-${i}`);
  for (const s of part) {
    const L = Object.fromEntries(rows.filter((r) => r.t.value === s.cityArticle).map((r) => [r.l['xml:lang']!, r.l.value]));
    if (!Object.keys(L).length) console.log('no Wikidata labels for', s.id, s.cityArticle);
    const home = COUNTRIES[s.country][1], n: Names = { local: L[home] ?? s.city, en: s.city };
    for (const [k, v] of Object.entries(L)) if (k !== 'en' && k !== home && v !== s.city) n[k] = v;
    cities[s.id] = n;
  }
}
writeJson(join(CACHE, 'stage/city-names.json'), cities);

const osm = readJson<OsmElement[]>(join(CACHE, 'stage/osm-elements.json'));
const q = [...new Set(osm.filter((e) => /^(station|halt)$/.test(e.tags?.railway ?? '') || e.tags?.station).map((e) => e.tags?.wikidata).filter((x): x is string => /^Q\d+$/.test(x ?? '')))].sort();
const facts: Record<string, { opened?: string; labels?: Record<string, string> }> = {};
const parts = chunk(q, 1500);
console.log(`${q.length} stations link to Wikidata, ${parts.length} queries`);
await pool(parts, 3, async (p, i) => {
  const rows = await sparql(`SELECT ?i (MIN(?d) AS ?open) (SAMPLE(?e) AS ?en) WHERE { VALUES ?i {${p.map((x) => 'wd:' + x).join(' ')}} OPTIONAL { ?i wdt:P1619 ?d } OPTIONAL { ?i rdfs:label ?e. FILTER(lang(?e)="en") } } GROUP BY ?i`, `stations-${i}-${p[0]}`);
  for (const r of rows) {
    const id = r.i.value.split('/').pop()!, d = r.open?.value.slice(0, 10);
    facts[id] = { ...(d && { opened: d.replace(/-01-01$/, '') }), ...(r.en && { labels: { en: r.en.value } }) };
  }
});
writeJson(join(CACHE, 'stage/station-facts.json'), facts);

const fut = await overpass(`[out:json][timeout:170];(
 node["railway"="construction"]["construction"~"^(station|subway|halt)$"]["name"];
 node["construction:railway"="station"]["name"];node["construction:station"~"subway|light_rail|monorail"]["name"];
 node["proposed:railway"="station"]["name"]["proposed:station"~"subway|light_rail|monorail"];node["railway"="proposed"]["proposed"="station"]["name"]["station"~"subway|light_rail|monorail"];
);out body;`, 'future');
const pts = systems.map((s) => ({ s, pts: [] as LonLat[] }));
for (const { s, pts: P } of pts) for (const src of s.sources) for (const f of readJson<any>(join(CACHE, `validator/${src}.geojson`)).features) if (f.geometry.type === 'Point') P.push(f.geometry.coordinates);
const out: Record<string, unknown[]> = {};
for (const e of fut) {
  const c: LonLat = [e.lon!, e.lat!], t = e.tags!;
  const rail = /subway|light_rail|monorail/.test([t.station, t['construction:station'], t['proposed:station'], t.construction, t.subway && 'subway', t['construction:subway'] && 'subway'].join());
  if (!rail) continue;
  let best: [number, string] = [15000, ''];
  for (const { s, pts: P } of pts) for (const p of P) if (Math.abs(p[1] - c[1]) < 0.14) { const d = haversine(p, c); if (d < best[0]) best = [d, s.id]; }
  if (best[1]) (out[best[1]] ??= []).push({ id: 'n' + e.id, tags: t, coord: c, status: t['proposed:railway'] || t.railway === 'proposed' ? 'planned' : 'construction' });
}
writeJson(join(CACHE, 'stage/future-stations.json'), out);
console.log(`${Object.keys(cities).length} cities, ${Object.keys(facts).length} station facts, ${Object.values(out).flat().length} future stations in ${Object.keys(out).length} networks`);
