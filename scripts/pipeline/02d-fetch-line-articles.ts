/**
 * Step 2d. For every line, find its item on Wikidata and its article on Wikipedia, and keep two facts for comparison:
 * the published line colour, and the order of stations in the article's station table. Both are written by hand by
 * people who do not work from OpenStreetMap. Only the comparison result is stored in data/, never the article text.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { alike, plain } from '../../src/core/compare.ts';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { fold } from '../../src/core/text.ts';
import type { WdStation } from './02c-fetch-neighbours.ts';
import { CACHE, cachedFetch, chunk, readJson, sleep, writeJson } from './lib.ts';

/** Rows of the article's tables, top to bottom. Each row keeps the texts of its cells, left to right. */
export interface LineArticle { network: string; line: string; item?: string; wiki?: string; title?: string; url?: string; colors: string[]; tables: string[][][][] }
interface Item { labels?: Record<string, { value: string }>; sitelinks?: Record<string, { title: string }>; claims?: Record<string, { rank: string; mainsnak: { datavalue?: { value: unknown } } }[]> }
const S = join(CACHE, 'stage'), W = readJson<Record<string, WdStation>>(join(S, 'neighbours.json')), only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const nets = readdirSync(join(S, 'networks')).sort().map((f) => readJson<NetworkDoc>(join(S, 'networks', f))).filter((n) => !only.length || only.includes(n.id));
const osm = Object.fromEntries(readJson<{ type: string; id: number; tags?: Record<string, string> }[]>(join(S, 'osm-elements.json')).filter((e) => e.type === 'relation').map((e) => [`r${e.id}`, e]));
const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 14);
/** Wikimedia allows clients without an account about ten requests a minute, so new requests are spaced out. */
const api = async <T>(host: string, q: Record<string, string>, dir: string): Promise<T> => { const u = `https://${host}/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...q })}`; if (!existsSync(join(CACHE, dir, `${hash(u)}.json`))) await sleep(6000); return JSON.parse((await cachedFetch(u, `${dir}/${hash(u)}.json`, { maxAgeDays: 45, retries: 5 })).toString()) as T; };

const wanted: { net: NetworkDoc; line: NetworkDoc['lines'][number]; stations: Set<string>; items: string[] }[] = [];
for (const net of nets) {
  const at = new Map(net.stations.map((s) => [s.id, s]));
  for (const line of net.lines.filter((l) => l.status === 'open')) {
    const stations = new Set(net.services.filter((s) => s.lineId === line.id && s.status === 'open').flatMap((s) => s.stations)), votes = new Map<string, number>();
    for (const id of stations) for (const q of W[at.get(id)?.wikidata ?? '']?.lines ?? []) votes.set(q, (votes.get(q) ?? 0) + 1);
    const tagged = line.sourceIds.flatMap((x) => { const t = osm[x.replace('osm:', '')]?.tags; return [t?.wikidata]; }).filter((x): x is string => /^Q\d+$/.test(x ?? ''));
    wanted.push({ net, line, stations, items: [...new Set([...tagged, ...[...votes].filter(([, n]) => n >= stations.size * 0.3).sort((a, b) => b[1] - a[1]).map(([q]) => q)])].slice(0, 6) });
  }
}
const items: Record<string, Item> = {};
for (const part of chunk([...new Set(wanted.flatMap((w) => w.items))].sort(), 50)) Object.assign(items, (await api<{ entities: Record<string, Item> }>('www.wikidata.org', { action: 'wbgetentities', ids: part.join('|'), props: 'labels|sitelinks|claims' }, 'wikidata')).entities);
const colorsOf = (i?: Item) => (i?.claims?.P465 ?? []).filter((c) => c.rank !== 'deprecated').map((c) => c.mainsnak.datavalue?.value).filter((v): v is string => typeof v === 'string' && /^[0-9a-f]{6}$/i.test(v)).map((v) => '#' + v.toLowerCase());
/** The words a reader would see in one cell of wikitext, including names passed to station link templates. */
function cellTexts(c: string): string[] {
  const t = c.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '').replace(/<[^>]+>/g, ' ').replace(/'{2,}/g, '').replace(/\[\[(?:File|Image|文件|ファイル):[^\]]*\]\]/gi, ''), out: string[] = [];
  const short = (x: string) => x.replace(/[ _]?[(（].*[)）]$/, '').replace(/ (metro |subway |railway |mrt |lrt |monorail |tube )?station$/i, '').replace(/#.*$/, '').trim();
  for (const [, a, b] of t.matchAll(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g)) out.push(...(b ? [b] : []), short(a));
  for (const [, b] of t.matchAll(/\{\{([^{}]+)\}\}/g)) { const p = b.split('|').slice(1).map((x) => x.replace(/^\s*\w+\s*=\s*/, '').trim()); out.push(...p.filter((x) => !(p.length > 1 && /^([A-Z]{2,6}|.* (Metro|Subway|Transit))$/.test(x))).map(short)); }
  out.push(short(t.replace(/\{\{[^{}]*\}\}/g, ' ').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/^[^|\[{]*\b(?:style|rowspan|colspan|align|bgcolor|scope|class)\s*=[^|]*\|/, '').replace(/\s+/g, ' ')));
  return [...new Set(out.map((x) => x.replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()))].filter((x) => x && x.length < 70);
}
function tablesOf(w: string): string[][][][] {
  const out: string[][][][] = [];
  for (const [, body] of w.matchAll(/\{\|((?:(?!\{\|)[\s\S])*?)\n\s*\|\}/g)) {
    // Grey rows are stations that are not in use.
    const rows = body.split(/\n\s*\|-+/).filter((r) => !/^[^\n]*(bgcolor|background)[^\n]*(gr[ae]y|#(ccc|ddd|eee|d3d3d3|dcdcdc))/i.test(r)).map((r) => r.split(/\n\s*[|!]|\|\||!!/).slice(1).map(cellTexts).filter((c) => c.length)).filter((r) => r.length);
    if (rows.length > 2) out.push(rows);
  }
  // Some articles build the list from row templates, one per station, or as a bulleted list.
  const rows = w.split('\n').filter((l) => /^\s*(\{\{[^{}]*(station|row|stn|駅|站)[^{}]*\|)|^[*#]/i.test(l)).map((l) => [cellTexts(l)]).filter((r) => r[0].length); if (rows.length > 2) out.push(rows);
  return out;
}
const home: Record<string, string> = { CN: 'zh', TW: 'zh', HK: 'zh', JP: 'ja', KR: 'ko', RU: 'ru', UA: 'uk', BY: 'ru', KZ: 'ru', DE: 'de', AT: 'de', CH: 'de', FR: 'fr', ES: 'es', MX: 'es', AR: 'es', CL: 'es', CO: 'es', VE: 'es', PE: 'es', BR: 'pt', PT: 'pt', IT: 'it', TR: 'tr', IR: 'fa', PL: 'pl', NL: 'nl', EG: 'ar' };
/** Wikitext by "wiki|title", twenty articles to a request. */
const pages = new Map<string, { title: string; text: string }>();
async function load(titles: Set<string>) {
  const by = new Map<string, string[]>(); for (const t of titles) if (!pages.has(t)) { const [w, x] = t.split('|'); by.set(w, [...(by.get(w) ?? []), x]); }
  for (const [w, l] of by) for (const part of chunk(l.sort(), 20)) {
    const r = await api<{ query?: { normalized?: { from: string; to: string }[]; redirects?: { from: string; to: string }[]; pages?: { title: string; missing?: boolean; revisions?: { slots: { main: { content?: string } } }[] }[] } }>(`${w}.wikipedia.org`, { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', redirects: '1', titles: part.join('|') }, 'wikipedia');
    const to = new Map([...(r.query?.normalized ?? []), ...(r.query?.redirects ?? [])].map((x) => [x.from, x.to])), end = (t: string) => { for (let i = 0; i < 4 && to.has(t); i++) t = to.get(t)!; return t; }, got = new Map((r.query?.pages ?? []).map((p) => [p.title, p.revisions?.[0]?.slots.main.content ?? '']));
    if (process.argv.includes('--verbose')) console.log(w, part.length);
    for (const t of part) { const title = end(t), text = got.get(title); if (text) pages.set(`${w}|${t}`, { title, text }); }
  }
}
const jobs = wanted.map(({ net, line, stations, items: ids }) => {
  const names = [...stations].map((id) => { const s = net.stations.find((x) => x.id === id)!; return [...new Set([...Object.values(s.names), ...s.altNames].map(plain))]; });
  const ref = fold(line.ref), mine = (q: string) => { const l = Object.values(items[q]?.labels ?? {}).map((x) => fold(x.value)); return l.some((x) => x.split(/[^\p{L}\p{N}]+/u).includes(ref) || Object.values(line.names).some((n) => alike(plain(n), plain(x)) > 0.8)); };
  const good = ids.filter(mine), local = home[net.country], tries: { key: string; q?: string }[] = [], metro = net.names.en ?? net.names.local;
  for (const q of good.slice(0, 2)) for (const w of ['en', local]) if (w && items[q].sitelinks?.[`${w}wiki`]) tries.push({ key: `${w}|${items[q].sitelinks![`${w}wiki`].title}`, q });
  if (!good.length) for (const t of [`Line ${line.ref} (${metro})`, line.names.en, `${line.names.en} (${metro})`]) if (t && !t.includes('|')) tries.push({ key: `en|${t}` });
  return { net, line, names, good, tries, colors: [...new Set(good.slice(0, 2).flatMap((q) => colorsOf(items[q])))] };
});
await load(new Set(jobs.flatMap((j) => j.tries.map((t) => t.key))));
const out: LineArticle[] = jobs.map(({ net, line, names, good, tries, colors }) => {
  let best: LineArticle = { network: net.id, line: line.id, ...(good[0] && { item: good[0] }), colors, tables: [] }, top = 0;
  for (const { key, q } of tries) {
    const p = pages.get(key); if (!p) continue;
    const has = (n: string[], t: string[][][]) => t.some((r) => r.some((c) => c.some((x) => n.includes(plain(x))))), tables = tablesOf(p.text).filter((t) => names.filter((n) => has(n, t)).length >= Math.max(2, names.length * 0.15)), n = names.filter((x) => tables.some((t) => has(x, t))).length, w = key.split('|')[0];
    if (n > top) { top = n; best = { ...best, ...(q && { item: q }), wiki: w, title: p.title, url: `https://${w}.wikipedia.org/wiki/${encodeURIComponent(p.title.replaceAll(' ', '_'))}`, tables }; }
  }
  return best;
});
const file = join(S, 'line-articles.json'), keep = only.length ? readJson<LineArticle[]>(file).filter((x) => !only.includes(x.network)) : [];
writeJson(file, [...keep, ...out].sort((a, b) => a.network.localeCompare(b.network) || a.line.localeCompare(b.line)), false);
console.log({ lines: out.length, item: out.filter((x) => x.item).length, article: out.filter((x) => x.tables.length).length, color: out.filter((x) => x.colors.length).length });
