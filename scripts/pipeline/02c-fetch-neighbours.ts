/**
 * Step 2c. Ask Wikidata which stations are next to each other (P197), which line they are on (P81), and whether a
 * station is closed or not open yet. It is written independently of the OpenStreetMap routes, so agreement means something.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { CACHE, cachedFetch, chunk, pool, readJson, sleep, writeJson } from './lib.ts';

export interface WdStation { label?: string; next: string[]; lines: string[]; closed?: string; opened?: string; state?: string; c?: [number, number] }
const S = join(CACHE, 'stage'), ids = new Set<string>();
for (const f of readdirSync(join(S, 'networks'))) for (const s of readJson<NetworkDoc>(join(S, 'networks', f)).stations) if (/^Q\d+$/.test(s.wikidata ?? '')) ids.add(s.wikidata!);
interface B { [k: string]: { value: string } | undefined }
const sparql = async (q: string): Promise<B[]> => {
  const name = `wikidata/next-${createHash('sha1').update(q).digest('hex').slice(0, 14)}.json`;
  for (let a = 0; ; a++) { try { return JSON.parse((await cachedFetch('https://query.wikidata.org/sparql', name, { maxAgeDays: 45, body: 'query=' + encodeURIComponent(q), headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/sparql-results+json' }, retries: 1, timeoutMs: 70_000 })).toString()).results.bindings; } catch (e) { if (a > 4) throw e; await sleep(8000 * (a + 1)); } }
};
const q = (v?: { value: string }) => v?.value.split('/').pop() ?? '', out: Record<string, WdStation> = {};
const add = (set: string[], v: string) => { if (v && !set.includes(v)) set.push(v); };
async function load(list: string[]) {
  await pool(chunk(list, 250), 3, async (part) => {
    const V = `VALUES ?s { ${part.map((x) => 'wd:' + x).join(' ')} }`;
    for (const r of await sparql(`SELECT ?s ?n WHERE { ${V} ?s wdt:P197 ?n }`)) { const o = (out[q(r.s)] ??= { next: [], lines: [] }); add(o.next, q(r.n)); }
    for (const r of await sparql(`SELECT ?s ?l ?end ?end2 ?start ?state ?c ?label WHERE { ${V} OPTIONAL{?s wdt:P81 ?l} OPTIONAL{?s wdt:P576 ?end} OPTIONAL{?s wdt:P3999 ?end2} OPTIONAL{?s wdt:P1619 ?start} OPTIONAL{?s wdt:P5817 ?state} OPTIONAL{?s wdt:P625 ?c} OPTIONAL{?s rdfs:label ?label FILTER(LANG(?label)="en")} }`)) {
      const o = (out[q(r.s)] ??= { next: [], lines: [] }); add(o.lines, q(r.l)); if (r.label) o.label = r.label.value; const e = (r.end ?? r.end2)?.value; if (e) o.closed = e.slice(0, 10); if (r.start) o.opened = r.start.value.slice(0, 10); if (r.state) o.state = q(r.state);
      const m = r.c?.value.match(/Point\(([-\d.]+) ([-\d.]+)\)/); if (m) o.c = [+(+m[1]).toFixed(5), +(+m[2]).toFixed(5)];
    }
  });
}
await load([...ids].sort());
// Neighbours we do not have yet: they may be missing, closed or unopened stations.
const extra = [...new Set(Object.values(out).flatMap((o) => o.next))].filter((x) => /^Q\d+$/.test(x) && !ids.has(x)).sort();
await load(extra);
writeJson(join(S, 'neighbours.json'), out, false);
console.log({ asked: ids.size, known: Object.keys(out).length, links: Object.values(out).reduce((s, o) => s + o.next.length, 0), extra: extra.length, cached: existsSync(join(S, 'neighbours.json')) });
