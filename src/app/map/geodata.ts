import { decodePolyline } from '@core/geo.ts';
import { onCanvas } from '@core/palette.ts';
import type { Journey } from '@core/routing.ts';
import { segKey, type GeometryDoc, type LonLat, type NetworkDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';

export type FC = GeoJSON.FeatureCollection;
const fc = (features: GeoJSON.Feature[]): FC => ({ type: 'FeatureCollection', features });
/** Track of one hop, oriented a to b. Falls back to a straight line when the source has no geometry. */
export function hopShape(net: Map<string, LonLat>, geo: GeometryDoc, line: string, a: string, b: string): LonLat[] | null {
  const p = net.get(a), q = net.get(b); if (!p || !q) return null;
  const s = geo.shapes[segKey(line, a, b)], pts = s ? decodePolyline(s) : [a < b ? p : q, a < b ? q : p];
  return a < b ? pts : [...pts].reverse();
}
export function lineFeatures(net: NetworkDoc, geo: GeometryDoc, dark: boolean): FC {
  const coord = new Map(net.stations.map((s) => [s.id, s.coord])), pairs = new Map<string, Map<string, Set<string>>>(), color = new Map(net.lines.map((l) => [l.id, l.color]));
  for (const s of net.services) for (let i = 1; i < s.stations.length; i++) {
    const [a, b] = [s.stations[i - 1], s.stations[i]].sort(), k = `${a}|${b}`, m = pairs.get(k) ?? new Map();
    const c = color.get(s.lineId); if (!c) continue;
    m.set(c, (m.get(c) ?? new Set()).add(s.lineId)); pairs.set(k, m);
  }
  const out: GeoJSON.Feature[] = [];
  for (const [k, m] of pairs) {
    const [a, b] = k.split('|'), cs = [...m].sort((x, y) => (x[0] < y[0] ? -1 : 1));
    cs.forEach(([c, ls], i) => {
      const line = [...ls][0], pts = hopShape(coord, geo, line, a, b); if (!pts) return;
      out.push({ type: 'Feature', properties: { color: onCanvas(c, dark), lines: `|${[...ls].join('|')}|`, off: i - (cs.length - 1) / 2 }, geometry: { type: 'LineString', coordinates: pts } });
    });
  }
  return fc(out);
}
export function stationFeatures(net: NetworkDoc, lang: string): FC {
  const at = new Map<string, Set<string>>(), xfer = new Set(net.transfers.flatMap((t) => [t.from, t.to]));
  for (const s of net.services) for (const x of s.stations) at.set(x, (at.get(x) ?? new Set()).add(s.lineId));
  return fc(net.stations.filter((s) => at.has(s.id) || s.status !== 'open').map((s) => ({ type: 'Feature', properties: { id: s.id, name: pickName(s.names, lang), lines: `|${[...(at.get(s.id) ?? [])].join('|')}|`, hub: (at.get(s.id)?.size ?? 0) > 1 || xfer.has(s.id) ? 1 : 0, open: s.status === 'open' ? 1 : 0 }, geometry: { type: 'Point', coordinates: s.coord } })));
}
export function journeyFeatures(net: NetworkDoc, geo: GeometryDoc, j: Journey | null, dark: boolean): FC {
  if (!j) return fc([]);
  const coord = new Map(net.stations.map((s) => [s.id, s.coord])), color = new Map(net.lines.map((l) => [l.id, l.color]));
  return fc(j.legs.flatMap((l): GeoJSON.Feature[] => {
    if (l.kind === 'walk') return l.from === l.to ? [] : [{ type: 'Feature', properties: { walk: 1, color: dark ? '#b8b6ad' : '#62615b' }, geometry: { type: 'LineString', coordinates: [coord.get(l.from)!, coord.get(l.to)!] } }];
    const pts: LonLat[] = [];
    // Trains may pass closed stations, whose hops have no shape of their own; those become straight lines.
    for (let i = 1; i < l.stations.length; i++) pts.push(...(hopShape(coord, geo, l.lineId, l.stations[i - 1], l.stations[i]) ?? []));
    return [{ type: 'Feature', properties: { walk: 0, color: onCanvas(color.get(l.lineId)!, dark) }, geometry: { type: 'LineString', coordinates: pts } }];
  }));
}
