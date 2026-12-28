/** Step 6. Merge published times into the networks, validate everything and write the committed dataset in data/. */
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { calibrate, type LineTime } from '../../src/core/calibrate.ts';
import { catalogEntry } from '../../src/core/catalog.ts';
import type { CatalogEntry, GeometryDoc, LayoutDoc, NetworkDoc, Notice } from '../../src/core/schema.ts';
import { cleanLineName, englishLineName, isLatin } from '../../src/core/text.ts';
import { validate } from '../../src/core/validate.ts';
import { assess, type Article, type Independent, type Official, type Review } from './evidence.ts';
import { chooseColor, colorDistance } from './colors.ts';
import type { PublishedTimes } from './04-published-times.ts';
import { CACHE, DATA, readJson, writeFile, writeJson } from './lib.ts';

const S = join(CACHE, 'stage');
/** One array item per line keeps files compact and diffs readable. */
export function compact(doc: Record<string, unknown>): string {
  const v = (x: unknown): string => (Array.isArray(x) && x.length && typeof x[0] === 'object' ? `[\n${x.map((i) => JSON.stringify(i)).join(',\n')}\n]` : JSON.stringify(x));
  return `{\n${Object.entries(doc).filter(([, x]) => x !== undefined).map(([k, x]) => `${JSON.stringify(k)}:${k === 'shapes' ? `{\n${Object.entries(x as object).map(([a, b]) => `${JSON.stringify(a)}:${JSON.stringify(b)}`).join(',\n')}\n}` : v(x)}`).join(',\n')}\n}\n`;
}
const times = existsSync(join(S, 'times')) ? readdirSync(join(S, 'times')).sort().map((f) => readJson<PublishedTimes>(join(S, 'times', f))).map((t) => ({ id: t.network, t })) : [];
const said = new Map<string, string[]>(); if (existsSync(join(S, 'line-articles.json'))) for (const a of readJson<{ network: string; line: string; colors?: string[] }[]>(join(S, 'line-articles.json'))) if (a.colors?.length) said.set(`${a.network}|${a.line}`, a.colors);
const systems = new Map(readJson<{ id: string; lines?: Record<string, { color?: string }> }[]>(join(DATA, 'catalog/systems.json')).map((s) => [s.id, s])), recolored = { operator: 0, article: 0 }, clash: string[] = [];
const official = readJson<(Official & { colors?: Record<string, string> })[]>(join(DATA, 'catalog/official-check.json')), independent = new Map(readJson<Independent[]>(join(DATA, 'catalog/independent-check.json')).map((x) => [x.network, x])), reviews = readJson<Review[]>(join(DATA, 'catalog/reviews.json')), articleFile = join(DATA, 'catalog/article-check.json'), articles = existsSync(articleFile) ? readJson<Article[]>(articleFile) : [], today = new Date().toISOString().slice(0, 10);
const lineGaps = readJson<{ network: string; line: string; seconds: number; note: string; source: string; checked: string }[]>(join(DATA, 'catalog/line-headways.json'));
const lineTimes = readJson<LineTime[]>(join(DATA, 'catalog/line-times.json')), fitted: Record<string, string> = {};
interface Row extends CatalogEntry { issues: { errors: number; warnings: number } }
const linesAt = { official: 0, 'cross-checked': 0, automatic: 0 };
const notices = readJson<({ network: string } & Notice)[]>(join(DATA, 'catalog/notices.json'));
const entries: Row[] = [], bad: string[] = [];
const ids = readJson<{ id: string }[]>(join(DATA, 'catalog/systems.json')).map((s) => s.id).filter((id) => existsSync(join(S, `networks/${id}.json`))).sort();
const keep = new Set(ids);
for (const d of ['networks', 'geometry', 'layouts']) if (existsSync(join(DATA, d))) for (const f of readdirSync(join(DATA, d))) if (!keep.has(f.replace('.json', ''))) rmSync(join(DATA, d, f));
for (const id of ids) {
  const net = readJson<NetworkDoc>(join(S, `networks/${id}.json`)), layout = readJson<LayoutDoc>(join(S, `layouts/${id}.json`)), geo = readJson<GeometryDoc>(join(S, `geometry/${id}.json`));
  for (const { t } of times.filter((x) => x.id === id)) {
    const src = `gtfs-${t.feed}`;
    if (!t.segments.length) continue;
    const m = new Map(t.segments.map((s) => [`${s[0]}|${s[1]}|${s[2]}`, s[3]]));
    for (const s of net.segments) { const v = m.get(`${s.lineId}|${s.from}|${s.to}`); if (v) { s.seconds = v; s.basis = 'published'; s.source = src; } }
    const rare = new Map(t.rare.map((s) => [`${s[0]}|${s[1]}|${s[2]}`, s[3]])); for (const s of net.segments) { const v = rare.get(`${s.lineId}|${s.from}|${s.to}`); if (v) s.headwaySec = v; }
    for (const l of net.lines) if (t.headways[l.id]) { l.headwaySec = t.headways[l.id]; l.headwayBasis = 'published'; }
    net.sources.push({ id: src, title: `${t.publisher}: GTFS timetable`, url: t.url, license: t.license, retrieved: t.retrieved, note: 'Running times and weekday daytime headways' });
  }
  for (const l of net.lines) {
    // A direction of travel is not a line name. The code takes over when nothing else is left.
    const names = Object.fromEntries(Object.entries(l.names).flatMap(([k, v]) => { const c = cleanLineName(v); return c ? [[k, c]] : []; }));
    const latin = isLatin(l.ref) ? {} : { ...(names.en && { en: names.en }) };
    l.names = { ...latin, ...names, local: names.local ?? l.ref };
    const en = englishLineName(l.names, l.ref); if (en) l.names.en = en;
  }
  for (const t of lineTimes.filter((x) => x.network === id)) {
    const r = calibrate(net, t); fitted[`${id} ${t.line}`] = r ? `${r.before} to ${t.minutes} min` : 'DOES NOT FIT'; if (!r) continue;
    const l = net.lines.find((x) => x.id === t.line)!; net.sources.push({ id: `time-${t.line}`, title: `End-to-end time of ${l.names.en ?? l.names.local}`, url: t.source, license: 'Facts, with attribution', retrieved: t.checked, note: `${t.minutes} minutes from ${t.from} to ${t.to}. The times between stations are estimates that add up to it.` });
  }
  // Gaps between trains that an operator states, for lines without a timetable of their own.
  for (const h of lineGaps.filter((x) => x.network === id)) {
    const l = net.lines.find((x) => x.id === h.line); if (!l) throw new Error(`line-headways.json: ${id} has no line ${h.line}`); if (l.headwayBasis === 'published') continue;
    l.headwaySec = h.seconds; l.headwayBasis = 'published'; net.sources.push({ id: `gap-${h.line}`, title: `Time between trains of ${l.names.en ?? l.names.local}`, url: h.source, license: 'Facts, with attribution', retrieved: h.checked, note: h.note });
  }
  for (const l of net.lines) {
    if (systems.get(id)?.lines?.[l.id]?.color) continue;
    const op = official.find((o) => o.network === id && o.colors?.[l.id])?.colors?.[l.id], art = said.get(`${id}|${l.id}`) ?? [], c = chooseColor(l.color, op, art);
    if (c.from !== 'osm') { recolored[c.from]++; l.color = c.color; } else if ([op, ...art].filter(Boolean).length && [op, ...art].every((x) => !x || colorDistance(x, l.color) > 45)) clash.push(`${id} ${l.id} ${l.color} operator ${op ?? '-'} article ${art.join(',') || '-'}`);
  }
  const notes = notices.filter((n) => n.network === id && (!n.until || n.until >= today)); if (notes.length) net.notices = notes.map(({ text, source, until, checked }) => ({ text, source, until, checked }));
  const ev = assess(net, official, independent.get(id), reviews, today, articles);
  for (const l of net.lines) { const c = ev.checks.get(l.id); if (c) { l.check = c; linesAt[c.level]++; } }
  net.coverage = { ...net.coverage, status: ev.status, checks: [...ev.coverage, ...net.coverage.checks], gaps: [...ev.gaps, ...net.coverage.gaps] };
  if ([...ev.checks.values()].some((c) => c.level === 'official')) for (const o of official.filter((x) => x.network === id && x.lines.length)) if (!net.sources.some((x) => x.id === `gtfs-${o.feed}`)) net.sources.push({ id: `gtfs-${o.feed}`, title: `${o.publisher}: published lines and stations`, url: o.url, license: o.license, retrieved: o.retrieved, note: 'Used to check stations, order and directions' });
  const pub = net.segments.filter((s) => s.basis === 'published').length;
  if (pub < net.segments.length) net.coverage.gaps.unshift(pub ? `${Math.round((1 - pub / net.segments.length) * 100)}% of running times are estimated from track length.` : 'All running times are estimated from track length; no official timetable feed is connected yet.');
  const r = validate(net, layout);
  if (!r.ok) { bad.push(id); console.log(id, r.issues.filter((i) => i.severity === 'error').slice(0, 4).map((i) => i.message)); }
  writeFile(join(DATA, `networks/${id}.json`), compact(net as never)); writeFile(join(DATA, `layouts/${id}.json`), compact(layout as never)); writeFile(join(DATA, `geometry/${id}.json`), compact(geo as never));
  entries.push({ ...catalogEntry({ network: net }, net.coverage.updated ?? ''), issues: { errors: r.errors, warnings: r.warnings } });
}
writeJson(join(DATA, 'catalog.json'), entries);
const sum = (f: (e: Row) => number) => entries.reduce((s, e) => s + f(e), 0);
console.log({ fitted, recolored, colourConflicts: clash });
console.log({ networks: entries.length, metro: entries.filter((e) => e.hasMetro).length, countries: new Set(entries.map((e) => e.country)).size, lines: sum((e) => e.counts.lines), stations: sum((e) => e.counts.stations), interchanges: sum((e) => e.counts.interchanges), status: Object.fromEntries(['official', 'cross-checked', 'automatic', 'incomplete'].map((x) => [x, entries.filter((e) => e.coverage.status === x).length])), officialLines: entries.length && linesAt.official, crossCheckedLines: linesAt['cross-checked'], automaticLines: linesAt.automatic, withPublishedTimes: entries.filter((e) => e.publishedTimes > 0).length, invalid: bad });
if (bad.length) process.exit(1);
