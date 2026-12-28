import { inkOn, onCanvas } from '../palette.ts';
import type { LayoutDoc, NetworkDoc } from '../schema.ts';
import { fold, pickName } from '../text.ts';
import { FONT, LEAD, placeLabels, textWidth, type LabelInput, type PlacedLabel } from './labels.ts';
import { buildScene, type MapScene } from './render.ts';

export const THEME = {
  light: { bg: '#ffffff', ink: '#262523', soft: '#62615b', stop: '#ffffff', ring: '#262523', link: '#98968d' },
  dark: { bg: '#191817', ink: '#f6f5f2', soft: '#b8b6ad', stop: '#191817', ring: '#f6f5f2', link: '#85837a' },
};
/** Words that mean nothing without the city in front: Wien Mitte is a name, Mitte is not. */
const BARE = /^(mitte|nord|sud|ost|west|hauptbahnhof|hbf|central|centrale|city|north|south|east|airport|flughafen|station|zoo)$/;
/**
 * Suburban operators put the city in front of every station ("Wien Spittelau", "Wien Meidling"). On the diagram of that
 * city the repeated word only takes up room, so it is left out once eight stations carry it. Panels keep the full name.
 */
function townPrefix(net: NetworkDoc, lang: string): (name: string) => string {
  const towns = [...new Set([pickName(net.city, lang), net.city.local])].map((t) => `${t} `);
  for (const t of towns) {
    if (net.stations.filter((s) => pickName(s.names, lang).startsWith(t)).length < 8) continue;
    return (n) => { const rest = n.startsWith(t) ? n.slice(t.length) : ''; return rest.length > 2 && /^\p{L}/u.test(rest) && !BARE.test(fold(rest)) ? rest : n; };
  }
  return (n) => n;
}
/**
 * One name for stations that share a symbol when b's words all appear in a. "Serdika II" adds only a number, so "Serdika"
 * is enough. "Châtelet - Les Halles" names more than "Les Halles", so the longer one stays. Returns the name to leave out.
 */
const spare = (a: string, b: string): string | null => {
  const w = (s: string) => ` ${fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `, long = w(a), short = w(b);
  if (b.length < 3 || long.length <= short.length || !long.includes(short)) return null;
  // "East Tsim Sha Tsui" and "Tsim Sha Tsui" are two stations, and people look for either.
  if (/^(north|south|east|west|northern|southern|eastern|western)$/.test(long.replace(short, ' ').trim()) && !/^(north|south|east|west)\b/.test(short.trim())) return null;
  return long.replace(short, ' ').split(' ').some((x) => x.length > 3 && !/^(station|bahnhof|metro|terminal)$/.test(x)) ? b : a;
};
export function labelInputs(net: NetworkDoc, layout: LayoutDoc, scene: MapScene, lang: string): LabelInput[] {
  const st = new Map(net.stations.map((s) => [s.id, s])), kind = new Map(scene.symbols.map((s) => [s.node, s.kind]));
  const trim = townPrefix(net, lang);
  return layout.nodes.map((n) => {
    // Stations joined in one symbol often differ only by "Station" or "(Ringbahn)". The shorter name stands for both.
    // In German-speaking cities the platforms of one main station carry names of their own, such as "München Hbf Gleis 27-36".
    const same = new Map<string, { station: string; text: string }>();
    for (const id of n.stations) { const s = st.get(id); if (!s) continue; const text = trim(pickName(s.names, lang)), key = /hauptbahnhof|\bhbf\b/i.test(text) ? 'hauptbahnhof' : fold(text.replace(/\s*\([^)]*\)/g, '').replace(/\s+station$/i, '')).replace(/[\s-]+/g, '') || text, old = same.get(key); if (!old) same.set(key, { station: id, text }); else if (text.length < old.text.length) same.set(key, { station: old.station, text }); }
    const all = [...same.values()], out = new Set(all.flatMap((a) => all.map((b) => spare(a.text, b.text)))), names = all.filter((a) => !out.has(a.text));
    return { node: n.id, names, bold: kind.get(n.id) === 'interchange' || kind.get(n.id) === 'terminus', pin: layout.labels[n.id]?.pinned ? layout.labels[n.id] : undefined };
  }).filter((l) => l.names.length);
}
export const RING = { stop: 2, shared: 1.8, interchange: 2.6, terminus: 2.6 } as const;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Line badges next to termini. */
export function badges(net: NetworkDoc, scene: MapScene, labels: PlacedLabel[]): { x: number; y: number; text: string; color: string; ink: string; w: number }[] {
  const lines = new Map(net.lines.map((l) => [l.id, l])), node = new Map(scene.symbols.map((s) => [s.node, s])), out: ReturnType<typeof badges> = [];
  const at = new Map<string, Set<string>>();
  for (const s of net.services) if (s.stations[0] !== s.stations.at(-1)) for (const e of [s.stations[0], s.stations.at(-1)!]) at.set(e, (at.get(e) ?? new Set()).add(s.lineId));
  const lab = new Map(labels.map((l) => [l.node, l]));
  for (const s of scene.symbols) {
    if (s.kind !== 'terminus') continue;
    const ls = [...new Map([...new Set(s.stations.flatMap((x) => [...(at.get(x) ?? [])]))].map((l) => lines.get(l)!).filter(Boolean).map((l) => [`${l.ref}|${l.color}`, l])).values()].slice(0, 4);
    const nb = scene.strokes.find((k) => k.a === s.node || k.b === s.node), o = nb && node.get(nb.a === s.node ? nb.b : nb.a);
    if (!o || !ls.length) continue;
    const d = Math.hypot(s.x - o.x, s.y - o.y) || 1, ux = (s.x - o.x) / d, uy = (s.y - o.y) / d;
    const ws = ls.map((l) => Math.max(20, textWidth(short(l.ref), true) * 0.95 + 10)), tot = ws.reduce((a, b) => a + b + 3, -3);
    // Beyond the end of the line if that is free, otherwise around the symbol. A badge that would cover a name is left out.
    const free = (cx: number, cy: number) => { const x0 = cx - tot / 2 - 2, x1 = cx + tot / 2 + 2, y0 = cy - 9, y1 = cy + 9; return !labels.some((l) => x1 > l.box.x0 && x0 < l.box.x1 && y1 > l.box.y0 + 1 && y0 < l.box.y1 - 1) && !out.some((o) => x1 > o.x - o.w / 2 && x0 < o.x + o.w / 2 && Math.abs(o.y - cy) < 18); };
    const own = lab.get(s.node)?.box, turns: [number, number][] = [[ux, uy], [ux - uy, uy + ux], [ux + uy, uy - ux], [-uy, ux], [uy, -ux]].map(([x, y]) => { const n = Math.hypot(x, y) || 1; return [x / n, y / n]; });
    let spot: [number, number] | null = null;
    for (const [dx, dy] of turns) { for (let i = 0; i < 4 && !spot; i++) { const x = s.x + dx * (18 + (Math.abs(dx) * tot) / 2 + i * 7), y = s.y + dy * (21 + i * 7); if (free(x, y)) spot = [x, y]; } if (spot) break; }
    // On the far side of the station's own name.
    if (!spot && own) for (const p of [[ux < 0 ? own.x0 - tot / 2 - 6 : own.x1 + tot / 2 + 6, (own.y0 + own.y1) / 2], [(own.x0 + own.x1) / 2, own.y0 - 11], [(own.x0 + own.x1) / 2, own.y1 + 11]] as [number, number][]) if (free(...p)) { spot = p; break; }
    if (!spot) continue;
    const [cx, cy] = spot;
    let x = cx - tot / 2;
    ls.forEach((l, i) => { out.push({ x: x + ws[i] / 2, y: cy, text: short(l.ref), color: l.color, ink: inkOn(l.color), w: ws[i] }); x += ws[i] + 3; });
  }
  return out;
}
export const short = (r: string) => (r.length > 12 ? r.slice(0, 11) + '…' : r);

/** A standalone SVG document of the diagram. Used for downloads, PNG export and visual tests. */
export function sceneToSvg(net: NetworkDoc, layout: LayoutDoc, o: { lang: string; dark: boolean; title?: string; credit?: string }): string {
  const t = o.dark ? THEME.dark : THEME.light, sc = buildScene(net, layout), labels = placeLabels(sc, labelInputs(net, layout, sc, o.lang)), bd = badges(net, sc, labels);
  let [x0, y0, x1, y1] = sc.bounds;
  for (const l of labels) { x0 = Math.min(x0, l.box.x0); y0 = Math.min(y0, l.box.y0); x1 = Math.max(x1, l.box.x1); y1 = Math.max(y1, l.box.y1); }
  const P = 60, head = o.title ? 50 : 0, foot = o.credit ? 30 : 0; x0 -= P; y0 -= P + head; x1 += P; y1 += P + foot;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" width="${Math.round(x1 - x0)}" height="${Math.round(y1 - y0)}" font-family="'Sofia Sans Semi Condensed','Sofia Sans','Noto Sans','PingFang SC','Hiragino Sans',sans-serif" font-size="${FONT}">`, `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="${t.bg}"/>`];
  for (const c of sc.connectors) out.push(`<path d="${c.d}" fill="none" stroke="${t.link}" stroke-width="3" stroke-dasharray="1 6" stroke-linecap="round"/>`);
  for (const s of sc.strokes) { const c = onCanvas(s.color, o.dark); out.push(`<path d="${s.d}" fill="none" stroke="${c}" stroke-width="${s.w}" stroke-linecap="${s.dashed ? 'butt' : 'round'}" stroke-linejoin="round"${s.dashed ? ' stroke-dasharray="7 5"' : ''}/>`); if (s.cased) out.push(`<path d="${s.d}" fill="none" stroke="${t.bg}" stroke-width="2.2" stroke-linecap="round"/>`); }
  for (const s of sc.symbols) out.push(`<rect x="${(-s.w / 2).toFixed(1)}" y="${-s.h / 2}" width="${s.w.toFixed(1)}" height="${s.h}" rx="${s.h / 2}" transform="translate(${s.x} ${s.y}) rotate(${s.angle})" fill="${t.stop}" stroke="${s.kind === 'stop' ? onCanvas(s.color, o.dark) : t.ring}" stroke-width="${RING[s.kind]}"/>`);
  for (const l of labels) l.rows.forEach((r, i) => out.push(`<text x="${l.x.toFixed(1)}" y="${(l.y + (i - (l.rows.length - 1) / 2) * LEAD + FONT * 0.34).toFixed(1)}" text-anchor="${l.anchor}" fill="${t.ink}" font-weight="${l.bold ? 700 : 500}" stroke="${t.bg}" stroke-width="3" paint-order="stroke" stroke-linejoin="round">${esc(r.text)}</text>`));
  for (const b of bd) out.push(`<rect x="${(b.x - b.w / 2).toFixed(1)}" y="${(b.y - 9).toFixed(1)}" width="${b.w}" height="18" rx="5" fill="${b.color}"/><text x="${b.x.toFixed(1)}" y="${(b.y + 4.6).toFixed(1)}" text-anchor="middle" fill="${b.ink}" font-weight="800" font-size="13">${esc(b.text)}</text>`);
  if (o.title) out.push(`<text x="${x0 + P}" y="${y0 + 52}" font-size="30" font-weight="800" fill="${t.ink}">${esc(o.title)}</text>`);
  if (o.credit) out.push(`<text x="${x0 + P}" y="${y1 - 24}" font-size="12" fill="${t.soft}">${esc(o.credit)}</text>`);
  return out.join('\n') + '</svg>';
}
