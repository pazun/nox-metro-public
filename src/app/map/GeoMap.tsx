import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MLMap, Marker, Popup } from 'maplibre-gl';
import type { GeometryDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { basemap, FONTS, PALETTE } from './basemap.ts';
import type { MapProps } from './DiagramMap.tsx';
import { journeyFeatures, lineFeatures, stationFeatures } from './geodata.ts';
import { hasWebGL, maplibregl } from './maplibre.ts';

export default function GeoMap({ net, geometry, lang, dark, insets, journey, line, from, to, selected, onStation, popover }: MapProps & { geometry: GeometryDoc }) {
  const el = useRef<HTMLDivElement>(null), map = useRef<MLMap | null>(null), pick = useRef(onStation), popup = useRef<Popup | null>(null);
  const [ready, setReady] = useState(0), [offline, setOffline] = useState(false), [slot] = useState(() => document.createElement('div')), [gl] = useState(hasWebGL);
  pick.current = onStation;
  const coord = useMemo(() => new Map(net.stations.map((s) => [s.id, s.coord])), [net]);
  const box = useMemo(() => { const x = net.stations.map((s) => s.coord[0]).sort((a, b) => a - b), y = net.stations.map((s) => s.coord[1]).sort((a, b) => a - b), q = (a: number[], t: number) => a[Math.floor((a.length - 1) * t)]; return x.length ? [[q(x, 0.03), q(y, 0.03)], [q(x, 0.97), q(y, 0.97)]] as [[number, number], [number, number]] : null; }, [net]);

  useEffect(() => {
    if (!el.current || !gl) return;
    const holder = el.current; let made: MLMap | null = null;
    // Wait a tick: a mount that React throws away at once should not start map workers.
    const wait = setTimeout(() => {
    const m = made = new maplibregl.Map({ container: holder, style: basemap(dark), center: net.center, zoom: 10, attributionControl: { compact: false }, dragRotate: false, pitchWithRotate: false, localIdeographFontFamily: "'PingFang SC','Hiragino Sans','Noto Sans CJK SC','Microsoft YaHei',sans-serif" });
    map.current = m; m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.ScaleControl({}), 'bottom-right');
    if (box) m.fitBounds(box, { padding: 60, duration: 0 });
    m.on('error', (e) => { if (/fetch|load|network|AJAX/i.test(e.error?.message ?? '')) setOffline(true); });
    m.on('style.load', () => {
      const c = dark ? PALETTE.dark : PALETTE.light, empty = { type: 'FeatureCollection' as const, features: [] };
      for (const s of ['lines', 'stations', 'journey']) m.addSource(s, { type: 'geojson', data: empty, ...(s === 'lines' && { attribution: '' }) });
      const w: any = ['interpolate', ['linear'], ['zoom'], 9, 1.8, 12, 3.6, 16, 6], off: any = ['interpolate', ['linear'], ['zoom'], 9, ['*', ['get', 'off'], 2], 12, ['*', ['get', 'off'], 4], 16, ['*', ['get', 'off'], 7]];
      m.addLayer({ id: 'lines', type: 'line', source: 'lines', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': w, 'line-offset': off } });
      m.addLayer({ id: 'journey-case', type: 'line', source: 'journey', filter: ['==', ['get', 'walk'], 0], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.halo, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 7, 16, 13] } });
      m.addLayer({ id: 'journey', type: 'line', source: 'journey', filter: ['==', ['get', 'walk'], 0], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 4, 16, 8] } });
      m.addLayer({ id: 'journey-walk', type: 'line', source: 'journey', filter: ['==', ['get', 'walk'], 1], paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [1, 1.5] } });
      m.addLayer({ id: 'stations', type: 'circle', source: 'stations', minzoom: 9.5, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9.5, ['case', ['==', ['get', 'hub'], 1], 2.4, 1.4], 13, ['case', ['==', ['get', 'hub'], 1], 5.5, 4], 16, 8], 'circle-color': c.halo, 'circle-stroke-color': ['case', ['==', ['get', 'open'], 1], dark ? '#f6f5f2' : '#262523', c.text], 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9.5, 0.8, 14, 2] } });
      m.addLayer({ id: 'names', type: 'symbol', source: 'stations', minzoom: 11, layout: { 'text-field': ['get', 'name'], 'text-font': FONTS.bold, 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 15, 13], 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.7, 'text-justify': 'auto', 'text-max-width': 8, 'symbol-sort-key': ['-', ['get', 'hub']] }, paint: { 'text-color': ['case', ['==', ['get', 'open'], 1], dark ? '#f6f5f2' : '#262523', c.text], 'text-halo-color': c.halo, 'text-halo-width': 1.6 } });
      m.addLayer({ id: 'key-names', type: 'symbol', source: 'stations', maxzoom: 11, filter: ['==', ['get', 'id'], ''], layout: { 'text-field': ['get', 'name'], 'text-font': FONTS.bold, 'text-size': 12.5, 'text-variable-anchor': ['bottom', 'right', 'left', 'top'], 'text-radial-offset': 1, 'text-max-width': 9 }, paint: { 'text-color': dark ? '#f6f5f2' : '#262523', 'text-halo-color': c.halo, 'text-halo-width': 1.8 } });
      setReady((x) => x + 1);
    });
    const near = (p: maplibregl.Point) => { const f = m.getLayer('stations') ? m.queryRenderedFeatures([[p.x - 12, p.y - 12], [p.x + 12, p.y + 12]], { layers: ['stations', 'names'] }) : []; return f.length ? f.map((x) => ({ id: x.properties.id as string, d: Math.hypot(m.project(coord.get(x.properties.id)!).x - p.x, m.project(coord.get(x.properties.id)!).y - p.y) })).sort((a, b) => a.d - b.d)[0].id : null; };
    m.on('click', (e) => pick.current(near(e.point)));
    m.on('mousemove', (e) => { m.getCanvas().style.cursor = near(e.point) ? 'pointer' : ''; });
    });
    return () => { clearTimeout(wait); map.current = null; popup.current = null; made?.remove(); };
  }, [dark, net, gl, box, coord]);

  useEffect(() => {
    const m = map.current; if (!m || !ready) return;
    (m.getSource('lines') as any)?.setData(lineFeatures(net, geometry, dark)); (m.getSource('stations') as any)?.setData(stationFeatures(net, lang));
  }, [net, geometry, dark, lang, ready]);
  useEffect(() => {
    const m = map.current; if (!m || !ready) return;
    (m.getSource('journey') as any)?.setData(journeyFeatures(net, geometry, journey, dark));
    const on: any = line ? ['in', `|${line}|`, ['get', 'lines']] : null, used = journey ? new Set(journey.legs.flatMap((l) => (l.kind === 'ride' ? l.stations : [l.from, l.to]))) : null;
    const st: any = used ? ['in', ['get', 'id'], ['literal', [...used]]] : on;
    m.setPaintProperty('lines', 'line-opacity', journey ? 0.16 : on ? ['case', on, 1, 0.16] : 1);
    for (const [l, ps] of [['stations', ['circle-opacity', 'circle-stroke-opacity']], ['names', ['text-opacity']]] as const) for (const p of ps) m.setPaintProperty(l, p, st ? ['case', st, 1, 0.12] : 1);
    m.setFilter('key-names', ['in', ['get', 'id'], ['literal', journey ? [...new Set(journey.legs.flatMap((l) => [l.from, l.to]))] : []]]);
    const ids = used ? [...used] : line ? [...new Set(net.services.filter((s) => s.lineId === line).flatMap((s) => s.stations))] : [];
    if (ids.length > 1) { const b = new maplibregl.LngLatBounds(); ids.forEach((i) => { const c = coord.get(i); if (c) b.extend(c); }); m.fitBounds(b, { padding: { top: insets.top + 60, bottom: insets.bottom + 60, left: insets.left + 60, right: insets.right + 60 }, maxZoom: 15, duration: 600 }); }
  }, [journey, line, net, geometry, dark, ready, coord, insets]);
  useEffect(() => {
    const m = map.current; if (!m || !ready) return;
    const ms: Marker[] = [];
    for (const [s, l] of [[from, 'A'], [to, 'B']] as const) { const c = s && coord.get(s); if (!c) continue; const d = document.createElement('div'); d.className = 'pin'; d.textContent = l; ms.push(new maplibregl.Marker({ element: d }).setLngLat(c).addTo(m)); }
    return () => ms.forEach((x) => x.remove());
  }, [from, to, ready, coord]);
  const show = !!popover;
  useEffect(() => {
    const m = map.current; popup.current?.remove(); popup.current = null; const c = selected && coord.get(selected); if (!m || !ready || !c) return;
    if (!m.getBounds().contains(c) || m.getZoom() < 10) m.easeTo({ center: c, zoom: Math.max(12.5, m.getZoom()), offset: [0, -insets.bottom / 2], duration: 500 });
    if (show) popup.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'geo-pop', maxWidth: '320px' }).setLngLat(c).setDOMContent(slot).addTo(m);
  }, [selected, show, coord, slot, ready, insets.bottom]);

  if (!gl) return <div className="map-note solid" role="status"><p>This browser cannot draw the street map because WebGL is off. The diagram shows the same network.</p></div>;
  return (
    <div className="geo">
      <div ref={el} className="geo-canvas" aria-label={`Street map of the ${pickName(net.city, 'en')} network`} role="region" />
      {createPortal(popover, slot)}
      {offline && <div className="map-note" role="status">The street map background did not load. Lines and stations are still correct.</div>}
      <div className="map-tools" data-map-ui style={{ bottom: insets.bottom + 44 }}>
        <button onClick={() => map.current?.zoomIn()} aria-label="Zoom in" title="Zoom in"><svg viewBox="0 0 20 20"><path d="M10 4v12M4 10h12" /></svg></button>
        <button onClick={() => map.current?.zoomOut()} aria-label="Zoom out" title="Zoom out"><svg viewBox="0 0 20 20"><path d="M4 10h12" /></svg></button>
        <button onClick={() => box && map.current?.fitBounds(box, { padding: 60 })} aria-label="Show the whole network" title="Show the whole network"><svg viewBox="0 0 20 20"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" /></svg></button>
      </div>
    </div>
  );
}
