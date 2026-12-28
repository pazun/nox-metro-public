/**
 * Step 3. Turn raw OpenStreetMap data into NetworkDoc + GeometryDoc files.
 * Nothing is invented here: every line, call and mapped transfer comes from a route relation or stop area.
 * Running times are estimates unless step 4 replaces them with published ones.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pinyin } from 'pinyin-pro';
import YAML from 'yaml';
import { alike, plain as bare } from '../../src/core/compare.ts';
import { estimateRunSec, estimateWalkSec } from '../../src/core/estimate.ts';
import { haversine } from '../../src/core/geo.ts';
import { ASSIGNED } from '../../src/core/palette.ts';
import { NetworkDoc, GeometryDoc, segKey, type Line, type LonLat, type Mode, type Names, type Segment, type Service, type Station, type Transfer } from '../../src/core/schema.ts';
import { cleanLineName, fold, isLatin } from '../../src/core/text.ts';
import { COUNTRIES } from './countries.ts';
import { corrections, correctRuns } from './corrections.ts';
import { TrackIndex } from './geometry.ts';
import { CACHE, DATA, readJson, slugify, writeJson, type OsmElement } from './lib.ts';
import type { SystemDef, ValidatorCity, WikiMetro } from './types.ts';

const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const systems = readJson<SystemDef[]>(join(DATA, 'catalog/systems.json')).filter((s) => !only.length || only.includes(s.id));
const vcities = new Map(readJson<ValidatorCity[]>(join(CACHE, 'stage/validator-cities.json')).map((c) => [c.slug, c]));
const osm = new Map(readJson<OsmElement[]>(join(CACHE, 'stage/osm-elements.json')).map((e) => [e.type[0] + e.id, e]));
const wiki = readJson<{ retrieved: string; metros: WikiMetro[] }>(join(CACHE, 'stage/wikipedia-metros.json'));
const optional = <T>(f: string, d: T): T => (existsSync(join(CACHE, 'stage', f)) ? readJson<T>(join(CACHE, 'stage', f)) : d);
const cityNames = optional<Record<string, Names>>('city-names.json', {});
const stationFacts = optional<Record<string, { opened?: string; labels?: Record<string, string> }>>('station-facts.json', {});
const future = optional<Record<string, { id: string; tags: Record<string, string>; coord: LonLat; status: 'construction' | 'planned' }[]>>('future-stations.json', {});
const snapshot = new Date(statSync(join(CACHE, 'validator/index.html')).mtimeMs).toISOString().slice(0, 10);

/** stop area -> member ids, and member -> stop areas */
const areasOf = new Map<string, OsmElement[]>();
const masterOf = new Map<number, OsmElement>();
for (const e of osm.values()) {
  if (e.type !== 'relation' || !e.members) continue;
  if (e.tags?.type === 'route_master') for (const m of e.members) if (m.type === 'relation') masterOf.set(m.ref, e);
  if (e.tags?.public_transport === 'stop_area') for (const m of e.members) { const k = m.type[0] + m.ref; areasOf.set(k, [...(areasOf.get(k) ?? []), e]); }
}

const LANGS = ['en', 'ru', 'uk', 'kk', 'zh', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'ar', 'fa', 'he', 'hi', 'es', 'fr', 'de', 'it', 'pt', 'tr', 'ka', 'hy', 'el', 'nl', 'fi', 'sv'];
/** Hanyu Pinyin in the way Chinese station signs write it: one word, with the kind of street apart. */
function romanise(s: string): string | null {
  const m = /^(.+?)(大道|大街|路|街|桥)?$/u.exec(s.replace(/站$/u, ''))!; if (!/^[\p{Script=Han}\p{N}]+$/u.test(s)) return null;
  const one = (x: string) => { const w = pinyin(x, { toneType: 'none', type: 'array', v: true }).map((q, i) => (i && /^[aeo]/.test(q) ? `'${q}` : q)).join(''); return w.charAt(0).toUpperCase() + w.slice(1); };
  return m[2] ? `${one(m[1])} ${one(m[2])}` : one(m[1]);
}
let romanised = 0, returned = 0;
const withLatin = (n: Names, home: string): Names => { const r = home.startsWith('zh') && !n.en && !n.latin ? romanise(n.local) : null; return r ? { ...n, latin: r } : n; };
function names(tags: Record<string, string>, fallback: string, homeLang: string): Names {
  const local = plain(tags.name ?? tags[`name:${homeLang}`] ?? fallback);
  const n: Names = { local };
  for (const l of LANGS) { const raw = tags[`name:${l}`]; const v = raw && plain(raw); if (v && v !== local) n[l] = v; }
  if (!n.en) {
    const latin = [tags.int_name, tags[`name:${homeLang}-Latn`], tags[`name:${homeLang}_rm`], tags['name:ja_rm'], tags['name:ja-Latn'], tags['name:zh_pinyin'], tags['name:zh-Latn-pinyin'], tags['name:ko-Latn'], tags['name:ko_rm'], tags['name:latin']].find((v) => v && isLatin(v));
    if (latin && latin !== local && !isLatin(local)) n.latin = latin.trim();
    else if (homeLang.startsWith('zh') && !isLatin(local)) { const r = romanise(local); if (r) { n.latin = r; romanised++; } }
  }
  return n;
}
/** "Hammersmith (Circle and Hammersmith & City lines)" is one platform set of Hammersmith; riders know the plain name. */
const plain = (s: string) => s.trim().replace(/\s+(?:metro|subway|MRT|LRT|underground)\s+station\b/i, '').replace(/\s*\((?:[^()]*\b(?:lines?|line \d+|U-Bahn|S-Bahn|Metro|Subway|MRT|LRT|station|Metrosu|Overground|National Rail|M\d|L\d+)\b[^()]*)\)$/i, '').trim() || s.trim();
const alts = (t: Record<string, string>) => [...new Set(['alt_name', 'alt_name:en', 'official_name', 'short_name', 'old_name', 'loc_name', 'name:signed'].flatMap((k) => (t[k] ?? '').split(';')).map((s) => s.trim()).filter((s) => s && s.length < 80 && s !== t.name))].slice(0, 8);
const wheelchair = (v?: string) => (v === 'yes' || v === 'designated' ? 'yes' : v === 'limited' ? 'limited' : v === 'no' ? 'no' : 'unknown') as Station['wheelchair'];
const isoDate = (v?: string) => (v && /^\d{4}(-\d\d(-\d\d)?)?$/.test(v) ? v : undefined);
function interval(v?: string): number | undefined {
  if (!v) return;
  const h = v.split(/[-;–]/)[0].trim(), m = /^(\d+):(\d\d)(?::(\d\d))?$/.exec(h);
  const s = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : /^\d+(\.\d+)?$/.test(h) ? Number(h) * 60 : 0;
  return s >= 60 && s <= 7200 ? s : undefined;
}
/** "U2: Pankow => Ruhleben" and "千代田線 (代々木上原 ↔ 北綾瀬)" both name one direction; keep only the line's own name. */
function lineName(v: string): string {
  const arrow = '(?:→|⇒|↔|⇄|⇆|<->|<=>|=>|->|←|➜|➞|⟷|⇔|—>|–>|>)';
  let s = v.replace(new RegExp(`\\s*[(（\\[][^()（）\\[\\]]*${arrow}[^()（）\\[\\]]*[)）\\]]`, 'g'), '');
  const m = new RegExp(`^(.{2,}?)\\s*(?::|：|,|\\s[-–—|])\\s*[^:]*${arrow}.*$`).exec(s);
  if (m) s = m[1];
  s = s.replace(/\s*[:：]\s.*\s[-–—]\s.*$/, '').replace(/^NYCS\s*-\s*/, '');
  return s.trim() || v;
}
const MODE: Record<string, Mode> = { subway: 'metro', light_rail: 'light_rail', monorail: 'monorail', train: 'commuter' };
const hex = (c?: unknown) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c ?? '').trim()); return m ? '#' + m[1].toLowerCase() : undefined; };

/** Route relations often carry the operator's exact colour while the master only says "red" or "blue". */
const CSS_NAMED = new Set('ff0000 0000ff 008000 00ff00 ffff00 ffa500 800080 ff00ff 00ffff a52a2a 808080 006400 00008b ffc0cb 8b0000 90ee90 add8e6 87ceeb 000080 008080 ffd700 ee82ee ff69b4 000000 808000 800000 c0c0c0 ff8c00 1e90ff 4169e1 32cd32 228b22 dc143c'.split(' ').map((x) => '#' + x));
const pickColor = (c: (string | undefined)[]) => { const k = c.filter(Boolean) as string[]; return k.find((x) => !CSS_NAMED.has(x)) ?? k[0]; };

interface RawRoute { type: string; ref?: string | number; name?: string; colour?: string; itineraries: Record<string, string[]> }
const summary: Record<string, unknown>[] = [];

for (const sys of systems) {
  const [iso, home] = COUNTRIES[sys.country];
  const seenRel = new Set<string>();
  const routes: (RawRoute & { src: string })[] = [];
  const groupsRaw: string[][] = [];
  const nameOf = new Map<string, string>();
  const gaps: string[] = [];
  const parse = (s: string) => { const m = /^([\s\S]*) \(([nwr]\d+)\)$/.exec(s); if (!m) return null; if (!nameOf.has(m[2])) nameOf.set(m[2], m[1]); return m[2]; };
  for (const src of sys.sources) {
    const y = YAML.parse(readFileSync(join(CACHE, `validator/${src}.yaml`), 'utf8'), { uniqueKeys: false });
    (y.stations ?? []).forEach(parse);
    for (const g of y.transfers ?? []) groupsRaw.push((g ?? []).map(parse).filter(Boolean) as string[]);
    for (const r of (y.routes ?? []) as RawRoute[]) {
      const it = Object.fromEntries(Object.entries(r.itineraries ?? {}).filter(([k]) => !seenRel.has(k)));
      Object.keys(it).forEach((k) => seenRel.add(k));
      if (Object.keys(it).length) routes.push({ ...r, itineraries: it, src });
    }
  }
  // A transfer group names stop areas; resolve each to the station element used in the itineraries.
  const used = new Set(routes.flatMap((r) => Object.values(r.itineraries).flat()).map((s) => parse(s)!).filter(Boolean));
  const resolve = (k: string): string[] => (used.has(k) ? [k] : (osm.get(k)?.members ?? []).map((m) => m.type[0] + m.ref).filter((m) => used.has(m)));
  const coordOf = (k: string): LonLat | undefined => {
    const e = osm.get(k);
    if (!e) return;
    if (e.type === 'node') return [e.lon!, e.lat!];
    if (e.center) return [e.center.lon, e.center.lat];
    const pts = (e.members ?? []).map((m) => osm.get(m.type[0] + m.ref)).filter((x) => x?.lon !== undefined && x.tags?.railway !== 'subway_entrance');
    return pts.length ? [pts.reduce((s, p) => s + p!.lon!, 0) / pts.length, pts.reduce((s, p) => s + p!.lat!, 0) / pts.length] : undefined;
  };
  const missing = [...used].filter((k) => !coordOf(k));
  if (missing.length) gaps.push(`${missing.length} station(s) have no coordinates in the source and were left out: ${missing.slice(0, 5).map((k) => nameOf.get(k)).join(', ')}`);
  const bad = new Set(missing);

  // Union-find over transfer groups.
  const parent = new Map<string, string>([...used].map((k) => [k, k]));
  const find = (k: string): string => { let r = k; while ((parent.get(r) ?? r) !== r) r = parent.get(r)!; parent.set(k, r); return r; };
  for (const g of groupsRaw) { const m = g.flatMap(resolve); for (const k of m.slice(1)) parent.set(find(k), find(m[0])); }
  // The same place can be mapped once per operator. Elements that share a stop area belong together.
  for (const k of used) for (const a of areasOf.get(k) ?? []) for (const m of a.members!) { const mk = m.type[0] + m.ref; if (mk !== k && used.has(mk)) parent.set(find(mk), find(k)); }

  // Merge elements of one interchange that carry the same name: riders see one station.
  const stationOf = new Map<string, string>();
  const members = new Map<string, string[]>();
  const nm = (k: string) => fold(plain(osm.get(k)?.tags?.name ?? nameOf.get(k) ?? k)).replace(/\b(u|s|m)\b|\bstation\b/g, '').trim();
  for (const k of [...used].sort()) {
    if (bad.has(k)) continue;
    const c = coordOf(k)!;
    const mate = [...members].find(([sid, ms]) => find(sid) === find(k) && ms.some((m) => nm(m) === nm(k) && haversine(coordOf(m)!, c) < 450));
    if (mate) { mate[1].push(k); stationOf.set(k, mate[0]); } else { members.set(k, [k]); stationOf.set(k, k); }
  }

  const stations: Station[] = [], extraAlt = new Map<string, string>();
  for (const [sid, ms] of members) {
    const els = ms.map((m) => osm.get(m)!);
    const tags = Object.assign({}, ...els.map((e) => e.tags ?? {}).reverse()) as Record<string, string>;
    const cs = ms.map((m) => coordOf(m)!);
    const coord: LonLat = [+(cs.reduce((s, c) => s + c[0], 0) / cs.length).toFixed(6), +(cs.reduce((s, c) => s + c[1], 0) / cs.length).toFixed(6)];
    const areas = [...new Set([...ms.flatMap((m) => areasOf.get(m) ?? []), ...els.filter((e) => e.type === 'relation')])];
    const entrances = new Map<number, Station['entrances'][0]>();
    for (const a of areas) for (const m of a.members ?? []) {
      const e = osm.get(m.type[0] + m.ref);
      if (e?.type !== 'node' || !/_entrance$/.test(e.tags?.railway ?? '')) continue;
      const w = wheelchair(e.tags?.wheelchair);
      entrances.set(e.id, { coord: [e.lon!, e.lat!], ...(e.tags?.ref && { ref: e.tags.ref }), ...(e.tags?.name && { name: e.tags.name }), ...(w !== 'unknown' && { wheelchair: w }) });
    }
    const facts = tags.wikidata ? stationFacts[tags.wikidata] : undefined;
    const names_ = names(tags, nameOf.get(sid)!, home);
    if (!names_.en && !isLatin(names_.local) && facts?.labels?.en) names_.en = facts.labels.en.replace(/\s+(metro|subway|railway|MRT|LRT)?\s*station$/i, '').replace(/\s*\(.*\)$/, '');
    // Signs decide. Mappers sometimes translate a name riders only ever see untranslated ("Rome" for Roma Termini). Such a
    // translation goes to the search names when Wikidata's English label keeps the local name. Spelling variants stay.
    const wd = facts?.labels?.en, sign = bare(names_.local);
    if (names_.en && isLatin(names_.local) && alike(bare(names_.en), sign) < 0.4 && (wd ? alike(bare(wd), sign) >= 0.75 : ['DE', 'AT', 'CH', 'CZ', 'IT'].includes(iso))) { extraAlt.set(sid, names_.en); delete names_.en; }
    // Berlin's signs say Friedrichstraße; the S or U in front is only the logo.
    if (iso === 'DE') for (const k of Object.keys(names_)) names_[k] = names_[k]!.replace(/^(S\+U|U\+S|S|U)\s+(?=\p{Lu}\p{Ll})/u, '');
    if (sys.id === 'london') for (const k of Object.keys(names_)) names_[k] = names_[k]!.replace(/ DLR$/, '');
    if (names_.en) names_.en = names_.en.replace(/\s+(railway |metro |subway )?station$/i, '') || names_.en;
    const w = els.map((e) => wheelchair(e.tags?.wheelchair)).concat(areas.map((a) => wheelchair(a.tags?.wheelchair))).find((x) => x !== 'unknown') ?? 'unknown';
    const spread = Math.max(0, ...cs.flatMap((a) => cs.map((b) => haversine(a, b))));
    stations.push({
      id: sid, names: names_, altNames: [...new Set([...alts(tags), ...(extraAlt.has(sid) ? [extraAlt.get(sid)!] : [])])], coord, status: 'open',
      ...(isoDate(tags.start_date) || facts?.opened ? { opened: isoDate(tags.start_date) ?? facts?.opened } : {}),
      ...((tags['railway:ref'] ?? tags.ref) && String(tags['railway:ref'] ?? tags.ref).length < 14 ? { code: tags['railway:ref'] ?? tags.ref } : {}),
      wheelchair: w, ...(w !== 'unknown' && { accessibilitySource: 'osm' }),
      entrances: [...entrances.values()].sort((a, b) => (a.ref ?? '').localeCompare(b.ref ?? '', 'en', { numeric: true })),
      interchangeSec: estimateWalkSec(spread || 60, false), interchangeBasis: 'estimated',
      ...(tags.opening_hours && { openingHours: tags.opening_hours }), ...(tags.website && { website: tags.website }), ...(tags.wikidata && { wikidata: tags.wikidata }),
      sourceIds: ms.map((m) => `osm:${m}`),
    });
  }
  const fixes = corrections().filter((c) => c.network === sys.id);
  for (const c of fixes) if (c.do === 'add-station') stations.push({ id: `nox:${slugify(c.station)}`, names: withLatin({ local: c.station, ...(c.en && { en: c.en }) }, home), altNames: [], coord: c.coord!, status: 'open', wheelchair: 'unknown', entrances: [], interchangeSec: estimateWalkSec(60, false), interchangeBasis: 'estimated', ...(c.wikidata && { wikidata: c.wikidata }), sourceIds: ['corrections'] });
  const called_ = (name: string, among: Station[]) => among.find((s) => s.id === name || [...Object.values(s.names), ...s.altNames].some((n) => fold(n) === fold(name)));
  const byId = new Map(stations.map((s) => [s.id, s]));
  if (!stations.length) { console.log('EMPTY', sys.id); continue; }
  const center: LonLat = [stations.reduce((s, x) => s + x.coord[0], 0) / stations.length, stations.reduce((s, x) => s + x.coord[1], 0) / stations.length];

  // Group route entries into lines.
  const tracks = new TrackIndex(center);
  interface Acc { line: Line; stationSet: Set<string>; shapeKeys: Set<string>; its: [string, string[]][]; duration: Map<string, number>; opTags: string[] }
  const accs: Acc[] = [];
  for (const src of sys.sources) for (const f of readJson<any>(join(CACHE, `validator/${src}.geojson`)).features) {
    if (f.geometry.type !== 'LineString') continue;
    const ref = f.properties.ref ?? '', col = hex(f.properties.stroke) ?? '';
    for (const k of [`${src}|${ref}|${col}`, `${src}|${ref}|*`, `${src}|*|${col}`, `${src}|*|*`]) tracks.add(k, f.geometry.coordinates);
  }
  let assigned = 0;
  const ids = new Set<string>();
  const operators = new Map<string, string>();
  for (const r of routes) {
    const its = Object.entries(r.itineraries).map(([k, l]) => {
      const seq: string[] = [];
      for (const s of l) { const st = stationOf.get(parse(s)!); if (st && seq.at(-1) !== st) seq.push(st); }
      return [k, seq] as [string, string[]];
    }).filter(([, s]) => s.length >= 2);
    if (!its.length) continue;
    const master = its.map(([k]) => masterOf.get(Number(k.slice(1)))).find(Boolean);
    const rel = osm.get(its[0][0]);
    const mt = { ...(rel?.tags ?? {}), ...(master?.tags ?? {}) } as Record<string, string>;
    const color = pickColor([hex(r.colour), ...its.map(([k]) => hex(osm.get(k)?.tags?.colour)), hex(mt.colour)]);
    const mode = MODE[r.type] ?? 'metro';
    const rawName = master?.tags?.name ?? r.name ?? rel?.tags?.name ?? String(r.ref ?? '');
    const local = lineName(rawName);
    const ref = (cleanLineName(String(r.ref ?? mt.ref ?? '')) ?? '').replace(/^(Mauritius Metro Express).*/, 'MME').trim() || (local.length <= 14 ? local : local.split(/\s+/)[0]);
    const set = new Set(its.flatMap(([, s]) => s));
    let acc = accs.find((a) => a.line.mode === mode && fold(a.line.ref) === fold(ref) && (a.line.color === color || !color) && [...set].some((s) => a.stationSet.has(s)));
    if (!acc) {
      const base = slugify(ref) || slugify(mt['name:en'] ?? '') || `line-${accs.length + 1}`;
      let id = base, k = 2;
      while (ids.has(id)) id = `${base}-${k++}`;
      ids.add(id);
      const n: Names = { local };
      for (const l of LANGS) { const v = mt[`name:${l}`]; if (v && lineName(v) !== local) n[l] = lineName(v); }
      const op = (mt.operator ?? mt.network ?? '').split(';')[0].trim();
      const opName = op && (mt['operator:en'] ?? op), known = opName && [...operators].find(([, n]) => n === opName)?.[0], opId = op ? known || slugify(op) || `op-${operators.size + 1}` : undefined;
      if (opId && !operators.has(opId)) operators.set(opId, opName!);
      const hw = interval(mt.interval ?? rel?.tags?.interval);
      acc = {
        line: { id, ref, names: n, mode, status: 'open', color: color ?? ASSIGNED[assigned++ % ASSIGNED.length], ...(!color && { colorAssigned: true }), style: 'solid', ...(opId && { operatorId: opId }), ...(mt.opening_hours && { openingHours: mt.opening_hours }), ...(hw && { headwaySec: hw, headwayBasis: 'published' as const }), sourceIds: [] },
        stationSet: new Set(), shapeKeys: new Set(), its: [], duration: new Map(), opTags: [],
      };
      accs.push(acc);
    }
    set.forEach((s) => acc!.stationSet.add(s));
    for (const [k] of its) { const t = osm.get(k)?.tags ?? {}; acc.shapeKeys.add(`${r.src}|${t.ref ?? ''}|${hex(t.colour) ?? ''}`); acc.shapeKeys.add(`${r.src}|${t.ref ?? r.ref ?? ''}|*`); }
    acc.shapeKeys.add(`${r.src}|*|${hex(r.colour) ?? ''}`); acc.shapeKeys.add(`${r.src}|*|*`);
    acc.its.push(...its);
    const src = master ? `osm:r${master.id}` : `osm:${its[0][0]}`;
    if (!acc.line.sourceIds.includes(src)) acc.line.sourceIds.push(src);
    for (const [k] of its) { const d = interval(osm.get(k)?.tags?.duration); if (d) acc.duration.set(k, d); }
  }

  // Two halves of an interchange are mapped apart, and often only one of them carries the translations.
  const twins = new Map<string, Station[]>(); for (const x of stations) twins.set(x.names.local, [...(twins.get(x.names.local) ?? []), x]);
  for (const xs of twins.values()) if (xs.length > 1) for (const x of xs) for (const y of xs) if (x !== y && haversine(x.coord, y.coord) < 800) x.names = { ...y.names, ...x.names };
  const lines: Line[] = [], services: Service[] = [], segments: Segment[] = [];
  const shapes: Record<string, string> = {};
  let straight = 0;
  for (const c of fixes) {
    if (c.do === 'add-station' || c.do === 'transfer') continue;
    if (c.do === 'rename') { const st = called_(c.station, stations); if (st) { st.altNames = [...new Set([...st.altNames, st.names.local])].filter((x) => x !== '?' && x !== c.name); st.names = withLatin({ ...st.names, local: c.name!, ...(c.en && { en: c.en }) }, home); } else console.log(`UNUSED CORRECTION ${c.network}: rename ${c.station}`); continue; }
    const a = accs.find((x) => x.line.id === c.line); let n = 0;
    if (a) { const own = stations.filter((s) => a.stationSet.has(s.id)), r = correctRuns(c, a.its, (name) => (called_(name, own) ?? called_(name, stations))?.id); a.its = r.runs; n = r.changed; }
    if (!n) console.log(`UNUSED CORRECTION ${c.network} ${c.line}: ${c.do} ${c.station}`);
  }
  for (const a of accs) {
    const ov = sys.lines?.[a.line.id];
    if (ov?.drop) continue;
    if (ov?.name) a.line.names = { ...a.line.names, en: ov.name };
    if (ov?.color) { a.line.color = ov.color; delete a.line.colorAssigned; }
    if (ov?.mode) a.line.mode = ov.mode as Mode;
    if (ov?.ref) a.line.ref = ov.ref;
    const seqs = new Map<string, Service>();
    const push = (stationsSeq: string[], srcId: string, headsign?: string) => {
      const key = stationsSeq.join('>');
      const have = seqs.get(key);
      if (have) { if (!have.sourceIds.includes(srcId)) have.sourceIds.push(srcId); return; }
      seqs.set(key, { id: `${a.line.id}.${seqs.size + 1}`, lineId: a.line.id, stations: stationsSeq, status: 'open', ...(headsign && { headsign }), sourceIds: [srcId] });
    };
    for (const [k, s] of a.its) push(s, `osm:${k}`, undefined);
    const edges = new Set([...seqs.values()].flatMap((s) => s.stations.slice(1).map((x, i) => `${s.stations[i]}>${x}`)));
    const oneWay = [...edges].filter((e) => !edges.has(e.split('>').reverse().join('>')));
    // Trains come back. A run without any way back along its own line is a missing return relation, unless the line is a one-way loop.
    for (const s of [...seqs.values()]) {
      const next = new Map<string, string[]>(); for (const v of seqs.values()) v.stations.forEach((x, i) => { if (i) next.set(v.stations[i - 1], [...(next.get(v.stations[i - 1]) ?? []), x]); });
      const back = (a: string, b: string) => { const seen = new Set([a]), q = [a]; for (let x = q.pop(); x; x = q.pop()) { if (x === b) return true; for (const y of next.get(x) ?? []) if (!seen.has(y)) { seen.add(y); q.push(y); } } return false; };
      if (seqs.size > 1 && !back(s.stations.at(-1)!, s.stations[0])) { push([...s.stations].reverse(), `${s.sourceIds[0]}#reverse`); returned++; }
    }
    const isLoop = [...seqs.values()].some((s) => s.stations[0] === s.stations.at(-1));
    // Older mapping uses one relation for both directions. Only then is the opposite direction added.
    if (oneWay.length === edges.size && a.its.length === 1 && !(isLoop && a.line.mode !== 'metro')) push([...a.its[0][1]].reverse(), `osm:${a.its[0][0]}#reverse`);
    if (isLoop) a.line.loop = true;
    const segs = new Map<string, Segment>();
    for (const sv of seqs.values()) for (let i = 1; i < sv.stations.length; i++) {
      const [f, t] = [sv.stations[i - 1], sv.stations[i]];
      if (segs.has(`${f}|${t}`)) continue;
      const sk = segKey(a.line.id, f, t), [lo, hi] = f < t ? [f, t] : [t, f];
      const A = byId.get(lo)!.coord, B = byId.get(hi)!.coord;
      let meters = haversine(A, B);
      let cut: ReturnType<TrackIndex['slice']> = null;
      for (const key of a.shapeKeys) { cut = tracks.slice(key, A, B); if (cut) break; }
      if (cut) { shapes[sk] ??= cut.shape; meters = cut.meters; } else if (!shapes[sk]) straight++;
      segs.set(`${f}|${t}`, { lineId: a.line.id, from: f, to: t, seconds: estimateRunSec(meters, a.line.mode), meters: Math.round(meters), basis: 'estimated' });
    }
    // Scale the estimate when the mapped route states its total duration.
    for (const [k, total] of a.duration) {
      const s = a.its.find(([x]) => x === k)![1];
      const own = s.slice(1).map((x, i) => segs.get(`${s[i]}|${x}`)!).filter(Boolean);
      const sum = own.reduce((t, x) => t + x.seconds, 0), f = total / sum;
      // Believe it when the average speed is one that trains reach, and it is not wildly off the estimate.
      const speed = own.reduce((t, x) => t + (x.meters ?? 0), 0) / total;
      if (speed > 3.6 && speed < 24 && f > 0.65 && f < 2.1) for (const x of own) if (!x.source) { x.seconds = Math.max(30, Math.round(x.seconds * f)); x.source = 'osm-duration'; }
    }
    lines.push(a.line); services.push(...seqs.values()); segments.push(...segs.values());
  }
  lines.sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }));
  const called = new Set(services.flatMap((s) => s.stations));
  const live = stations.filter((s) => called.has(s.id));

  const transfers: Transfer[] = [];
  const linked = new Set<string>();
  const lineSet = new Map<string, Set<string>>(); for (const s of services) for (const x of s.stations) lineSet.set(x, (lineSet.get(x) ?? new Set()).add(s.lineId));
  const kinds = (x: Station) => new Set([...(lineSet.get(x.id) ?? [])].map((l) => { const y = lines.find((z) => z.id === l)!; return `${y.operatorId ?? ''}|${y.mode}`; }));
  const link = (a: Station, b: Station, evidence: Transfer['evidence'], kind?: Transfer['kind']) => {
    const k = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
    if (linked.has(k)) return;
    linked.add(k);
    const m = Math.round(haversine(a.coord, b.coord)), street = kind ? kind === 'street' : m > 350;
    transfers.push({ from: a.id, to: b.id, seconds: estimateWalkSec(m, street), meters: m, basis: 'estimated', kind: street ? 'street' : 'in-station', evidence, wheelchair: 'unknown' });
  };
  const comp = new Map<string, Station[]>();
  for (const s of live) { const r = find(s.id); comp.set(r, [...(comp.get(r) ?? []), s]); }
  // Declared by the operator and checked by hand: before any guess, so that a guess cannot take its place.
  for (const c of fixes) if (c.do === 'transfer') { const [a, b] = c.between!.map((n) => called_(n, live)); if (a && b) link(a, b, 'mapped', c.walk ?? 'in-station'); else console.log(`UNUSED CORRECTION ${c.network}: transfer ${c.between!.join(' / ')}`); }
  for (const c of comp.values()) for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) link(c[i], c[j], 'mapped');
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j];
    if (Math.abs(a.coord[1] - b.coord[1]) > 0.0035 || find(a.id) === find(b.id)) continue;
    const same = nm(a.id) === nm(b.id) || (a.names.en && b.names.en && fold(a.names.en) === fold(b.names.en));
    // Two stations of one operator and kind with the same name are often apart: New York has five called 23rd Street.
    // Beyond 150 m that is a walk along the street unless somebody mapped an interchange.
    if (same) { const d = haversine(a.coord, b.coord); if (d < 320) link(a, b, 'inferred', d > 150 && [...kinds(a)].some((k) => kinds(b).has(k)) ? 'street' : undefined); }
  }
  // Two operators' stations side by side are often mapped without a common stop area: "Handelskai" and "Wien Handelskai".
  // Stations of different lines count as an interchange within 200 m, or within 500 m when the names agree.
  const joined = new Map<string, string>(), top = (x: string): string => { const p = joined.get(x) ?? x; return p === x ? x : top(p); };
  for (const t of transfers) joined.set(top(t.from), top(t.to));
  const towns = [sys.city, cityNames[sys.id]?.local, ...Object.values(cityNames[sys.id] ?? {})].filter(Boolean).map((x) => bare(x!)), short = (s: Station) => [...new Set([...Object.values(s.names), ...s.altNames].map((x) => { let v = bare(x); for (const t of towns) if (v.startsWith(t) && v.length > t.length + 2) { v = v.slice(t.length); break; } return v; }))];
  const near: { a: Station; b: Station; d: number; named: boolean }[] = [];
  const piece = new Map<string, string>(), part = (x: string): string => { const p = piece.get(x) ?? x; return p === x ? x : part(p); };
  for (const x of services) for (let i = 1; i < x.stations.length; i++) piece.set(part(x.stations[i - 1]), part(x.stations[i])); for (const t of transfers) piece.set(part(t.from), part(t.to));
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const a = live[i], b = live[j]; if (Math.abs(a.coord[1] - b.coord[1]) > 0.0046 || top(a.id) === top(b.id)) continue;
    const d = haversine(a.coord, b.coord); if (d > 500 || [...(lineSet.get(a.id) ?? [])].some((l) => lineSet.get(b.id)?.has(l))) continue;
    // Neighbours with different names are linked as a walk along the street, and only where a map would otherwise strand
    // people: between operators or kinds of railway, or between parts that nothing else connects. Two lines of one metro
    // with separate stations nearby (Rennes and Saint-Placide in Paris) are not an interchange.
    const named = short(a).some((x) => short(b).some((y) => alike(x, y) >= 0.8)), foreign = ![...kinds(a)].some((k) => kinds(b).has(k));
    const apart = foreign || part(a.id) !== part(b.id);
    if (named ? d <= 150 || apart : d <= 200 && apart) near.push({ a, b, d, named });
  }
  for (const { a, b, d, named } of near.sort((x, y) => x.d - y.d)) { if (top(a.id) === top(b.id)) continue; link(a, b, 'inferred', named && d <= 300 ? undefined : 'street'); joined.set(top(a.id), top(b.id)); }
  // A walk through a third station is a detour when the two are close: Paris Gare du Nord is not reached by way of Magenta.
  const liveById = new Map(live.map((x) => [x.id, x])), walkTo = new Map<string, Set<string>>(); for (const t of transfers) for (const [x, y] of [[t.from, t.to], [t.to, t.from]]) walkTo.set(x, (walkTo.get(x) ?? new Set()).add(y));
  for (const [x, ys] of [...walkTo]) for (const m of [...ys]) for (const y of walkTo.get(m) ?? []) if (x < y && !ys.has(y)) { const p = liveById.get(x), q = liveById.get(y); if (p && q && haversine(p.coord, q.coord) < 350 && !transfers.some((t) => (t.from === x && t.to === y) || (t.from === y && t.to === x))) link(p, q, 'inferred', transfers.some((t) => t.kind === 'street' && ((t.from === m && (t.to === x || t.to === y)) || (t.to === m && (t.from === x || t.from === y)))) ? 'street' : undefined); }

  for (const f of future[sys.id] ?? []) if (!byId.has(f.id)) live.push({ id: f.id, names: names(f.tags, f.tags.name, home), altNames: [], coord: f.coord, status: f.status, ...(isoDate(f.tags.opening_date) && { opened: f.tags.opening_date }), wheelchair: 'unknown', entrances: [], sourceIds: [`osm:${f.id}`] });

  // Coverage checks.
  const vc = sys.sources.map((s) => vcities.get(s)!);
  const refs = sys.metros.map((m) => wiki.metros.find((x) => x.name === m)).filter(Boolean) as WikiMetro[];
  const errors = vc.flatMap((v) => v.errors);
  const open = live.filter((s) => s.status === 'open');
  const metroSt = new Set(services.filter((s) => lines.find((l) => l.id === s.lineId)!.mode !== 'commuter').flatMap((s) => s.stations).map((s) => find(s)));
  const checks = [{ id: 'topology', ok: errors.length === 0, text: errors.length ? `The OpenStreetMap subway validator reports ${errors.length} problem(s) in the source data` : 'Passes the OpenStreetMap subway validator' }];
  const expectedLines = vc.reduce((n, v) => n + v.found.sub[1] + v.found.lr[1], 0), gotLines = vc.reduce((n, v) => n + v.found.sub[0] + v.found.lr[0], 0);
  checks.push({ id: 'lines', ok: gotLines >= expectedLines, text: `${gotLines} of ${expectedLines} expected lines found in the source` });
  if (missing.length) checks.push({ id: 'complete', ok: false, text: `${missing.length} station(s) left out because the source gives no position` });
  const wikiCount = refs.reduce((n, r) => n + (r.stations ?? 0), 0);
  if (wikiCount) {
    // Lists count interchanges once or once per line, and include or leave out light rail. Accept the closest reading.
    const sizes = [metroSt.size, new Set(services.filter((s) => lines.find((l) => l.id === s.lineId)!.mode !== 'commuter').flatMap((s) => s.stations)).size, new Set(services.filter((s) => lines.find((l) => l.id === s.lineId)!.mode === 'metro').flatMap((s) => s.stations)).size, open.length].filter(Boolean);
    const near = sizes.sort((a, b) => Math.abs(a - wikiCount) - Math.abs(b - wikiCount))[0];
    const dev = Math.abs(near - wikiCount) / wikiCount, ok = dev <= 0.12;
    checks.push({ id: 'stations', ok, text: `${near} stations here, ${wikiCount} on Wikipedia's list of metro systems (${refs.map((r) => r.name).join(', ')})` });
    if (!ok) gaps.push(`Station count differs from the reference list by ${Math.round(dev * 100)}%.`);
  }
  if (straight) gaps.push(`${straight} section(s) have no mapped track and are drawn straight.`);
  const noEn = open.filter((s) => !isLatin(s.names.local) && !s.names.en && !s.names.latin).length;
  if (noEn) gaps.push(`${noEn} station(s) have no English or romanised name in the source.`);
  const noW = open.filter((s) => s.wheelchair === 'unknown').length;
  if (noW) gaps.push(`${noW} of ${open.length} stations have no step-free access information.`);
  const inferred = transfers.filter((t) => t.evidence === 'inferred').length;
  if (inferred) gaps.push(`${inferred} transfer(s) are inferred from matching names and distance, not mapped.`);
  if (errors.length) gaps.push(...[...new Set(errors)].slice(0, 6).map((e) => `Source problem: ${e.slice(0, 200)}`));

  const main = refs[0];
  const doc = NetworkDoc.parse({
    schemaVersion: 1, id: sys.id, city: cityNames[sys.id] ?? { local: sys.city, en: sys.city }, country: iso,
    names: sys.name ? { local: sys.name, en: sys.name } : { local: `${sys.city} ${lines.some((l) => l.mode === 'metro') ? 'Metro' : lines.every((l) => l.mode === 'commuter') ? 'suburban rail' : lines.every((l) => l.mode === 'monorail') ? 'monorail' : 'light rail'}` },
    aliases: [...new Set([...sys.metros, ...refs.flatMap((r) => [r.labels?.[home], r.labels?.ru, r.labels?.zh, r.labels?.es]).filter(Boolean)])].filter((x) => x !== sys.name),
    center: [+center[0].toFixed(5), +center[1].toFixed(5)], ...(main?.website && { website: main.website }), ...(refs.length && { opened: String(Math.min(...refs.map((r) => r.opened ?? 9999))) }),
    operators: [...operators].map(([id, name]) => ({ id, name })), lines, stations: live, services, segments, transfers,
    sources: [
      { id: 'osm', title: 'OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL-1.0', retrieved: snapshot },
      { id: 'validator', title: 'OpenStreetMap subway validator (Organic Maps)', url: 'https://cdn.organicmaps.app/subway/', license: 'ODbL-1.0', retrieved: snapshot },
      ...(refs.length ? [{ id: 'wikipedia', title: 'Wikipedia: List of metro systems (station counts and opening years)', url: 'https://en.wikipedia.org/wiki/List_of_metro_systems', license: 'CC-BY-SA-4.0', retrieved: wiki.retrieved }] : []),
      ...(fixes.length ? [{ id: 'corrections', title: 'Nox Metro corrections, checked against the operator', url: 'https://github.com/pazun/nox-metro/blob/main/data/catalog/corrections.json', license: 'ODbL-1.0', retrieved: fixes.map((c) => c.checked).sort().at(-1)!, note: [...new Set(fixes.map((c) => c.why))].filter((w) => w !== 'See above.').join(' ').slice(0, 900) }] : []),
      { id: 'wikidata', title: 'Wikidata (operators, websites, city and station labels, opening dates)', url: 'https://www.wikidata.org', license: 'CC0-1.0', retrieved: wiki.retrieved },
    ],
    coverage: { status: 'automatic', checks, gaps, updated: snapshot },
  });
  writeJson(join(CACHE, `stage/networks/${sys.id}.json`), doc);
  writeJson(join(CACHE, `stage/geometry/${sys.id}.json`), GeometryDoc.parse({ schemaVersion: 1, networkId: sys.id, shapes }));
  summary.push({ id: sys.id, lines: lines.length, st: open.length, sv: services.length, tr: transfers.length, inf: inferred, straight, segs: Object.keys(shapes).length, status: doc.coverage.status, chk: checks.filter((c) => !c.ok).map((c) => c.id + ':' + c.text.slice(0, 60)).join(' / ') });
}
writeJson(join(CACHE, 'stage/normalize-summary.json'), summary);
console.log(`${summary.length} networks, ${romanised} names romanised, ${returned} missing return runs added`);
if (only.length) console.table(summary);
