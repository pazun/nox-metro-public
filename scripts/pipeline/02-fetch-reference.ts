/**
 * Step 2. Independent references used to cross-check the catalogue:
 *  - Wikipedia "List of metro systems" (CC BY-SA 4.0): which systems count as metros, station counts, opening years
 *  - Wikidata (CC0): operator, website and native name of each system
 */
import { join } from 'node:path';
import { parse, type HTMLElement } from 'node-html-parser';
import { CACHE, cachedFetch, chunk, writeJson } from './lib.ts';

import type { WikiMetro } from './types.ts';
const html = (await cachedFetch('https://en.wikipedia.org/api/rest_v1/page/html/List_of_metro_systems', 'wikipedia/list-of-metro-systems.html')).toString();
const root = parse(html);
/** Expand a wikitable into a dense grid, honouring rowspan and colspan. */
function grid(t: HTMLElement): HTMLElement[][] {
  const out: HTMLElement[][] = [];
  const carry: { cell: HTMLElement; left: number }[] = [];
  for (const tr of t.querySelectorAll('tr')) {
    const cells = tr.childNodes.filter((c) => ['TD', 'TH'].includes((c as HTMLElement).tagName)) as HTMLElement[];
    const row: HTMLElement[] = [];
    let c = 0;
    const take = () => { while (carry[c]?.left > 0) { row[c] = carry[c].cell; carry[c].left--; c++; } };
    for (const cell of cells) {
      take();
      const rs = Number(cell.getAttribute('rowspan') ?? 1), cs = Number(cell.getAttribute('colspan') ?? 1);
      for (let k = 0; k < cs; k++) { row[c] = cell; carry[c] = { cell, left: rs - 1 }; c++; }
    }
    take();
    out.push(row);
  }
  return out;
}
const clean = (e?: HTMLElement) => {
  if (!e) return '';
  const c = parse(e.innerHTML);
  c.querySelectorAll('sup,style,.reference,.sortkey').forEach((x) => x.remove());
  return c.textContent.replace(/&nbsp;|\u00a0/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
};
const num = (s: string) => { const m = /[\d,]+(\.\d+)?/.exec(s); return m ? Number(m[0].replace(/,/g, '')) : undefined; };
const tables = root.querySelectorAll('table.wikitable');
const main = tables.find((t) => /Service/.test(t.querySelector('tr')?.textContent ?? '') && /City/.test(t.querySelector('tr')?.textContent ?? ''))!;
const metros: WikiMetro[] = grid(main).slice(1).filter((r) => r.length >= 7).map((r) => ({
  name: clean(r[0]), article: decodeURIComponent((r[0].querySelector('a')?.getAttribute('href') ?? '').replace('./', '').split('#')[0]).replace(/_/g, ' '),
  city: clean(r[1]), country: clean(r[2]), opened: num(clean(r[3])), stations: num(clean(r[5])), lengthKm: num(clean(r[6])),
}));
const uc = tables.find((t) => /Construction/.test(t.querySelector('tr')?.textContent ?? ''));
const construction = uc ? grid(uc).slice(1).filter((r) => r.length >= 4).map((r) => ({ name: clean(r[0]), city: clean(r[1]), country: clean(r[2]), projected: clean(r[4]) })) : [];

for (const part of chunk(metros.filter((m) => m.article), 120)) {
  const q = `SELECT ?t ?i ?site (GROUP_CONCAT(DISTINCT ?opl;separator="|") AS ?ops) (GROUP_CONCAT(DISTINCT ?lab;separator="|") AS ?labs) WHERE {
 VALUES ?t {${part.map((m) => JSON.stringify(m.article) + '@en').join(' ')}}
 ?a schema:name ?t; schema:isPartOf <https://en.wikipedia.org/>; schema:about ?i.
 OPTIONAL { ?i wdt:P856 ?site } OPTIONAL { ?i wdt:P137 ?op. ?op rdfs:label ?opl. FILTER(lang(?opl)="en") }
 OPTIONAL { ?i rdfs:label ?l. BIND(CONCAT(lang(?l),"=",STR(?l)) AS ?lab) }
} GROUP BY ?t ?i ?site`;
  const key = part[0].article.replace(/\W/g, '') + part.length;
  const j = JSON.parse((await cachedFetch('https://query.wikidata.org/sparql?format=json', `wikidata/systems-${key}.json`, {
    body: 'query=' + encodeURIComponent(q), headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/sparql-results+json' },
  })).toString());
  for (const b of j.results.bindings) for (const m of part.filter((m) => m.article === b.t.value)) {
    if (m.qid) continue;
    m.qid = b.i.value.split('/').pop();
    m.website = b.site?.value;
    m.operators = b.ops?.value ? b.ops.value.split('|') : [];
    m.labels = Object.fromEntries((b.labs?.value ?? '').split('|').filter(Boolean).map((x: string) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]));
  }
}
writeJson(join(CACHE, 'stage/wikipedia-metros.json'), { retrieved: new Date().toISOString().slice(0, 10), metros, construction });
console.log(`${metros.length} metro systems, ${construction.length} under construction, ${metros.filter((m) => m.qid).length} matched to Wikidata`);
console.log(metros.filter((m) => !m.stations || !m.city || !m.country || m.city === m.country).map((m) => m.name));
