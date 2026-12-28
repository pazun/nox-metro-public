import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { badges as makeBadges, labelInputs, THEME } from '@core/layout/export.ts';
import { placeLabels, type PlacedLabel } from '@core/layout/labels.ts';
import { buildScene, rideNodes, rideStrokes, type Stroke } from '@core/layout/render.ts';
import type { Journey, RideLeg } from '@core/routing.ts';
import type { LayoutDoc, NetworkDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { bucketOf, overviewLabels, overviewScale } from './overview.ts';
import { Badges, Labels, Links, Strokes, Symbols } from './Sheet.tsx';
import { useViewport, type Insets, type View } from './useViewport.ts';

export interface MapProps {
  net: NetworkDoc; lang: string; dark: boolean; insets: Insets;
  journey: Journey | null; line: string | null; from: string | null; to: string | null; selected: string | null;
  onStation(id: string | null): void;
  /** Drawn in a small card next to the selected station. */
  popover?: ReactNode;
}
export function DiagramMap({ net, layout, lang, dark, insets, journey, line, from, to, selected, onStation, popover }: MapProps & { layout: LayoutDoc }) {
  const box = useRef<HTMLDivElement>(null), g = useRef<SVGGElement>(null), pop = useRef<HTMLDivElement>(null);
  const [bucket, setBucket] = useState(-1), [hover, setHover] = useState<string | null>(null), [active, setActive] = useState<string | null>(null);
  const scene = useMemo(() => buildScene(net, layout), [net, layout]);
  const inputs = useMemo(() => labelInputs(net, layout, scene, lang), [net, layout, scene, lang]);
  const labels = useMemo(() => placeLabels(scene, inputs), [scene, inputs]);
  const tags = useMemo(() => makeBadges(net, scene, labels), [net, scene, labels]);
  const sym = useMemo(() => new Map(scene.symbols.map((s) => [s.node, s])), [scene]);
  const nodeOf = useMemo(() => new Map(layout.nodes.flatMap((n) => n.stations.map((s) => [s, n.id] as const))), [layout]);

  const focus = useMemo(() => {
    if (journey) {
      const strokes: Stroke[] = [], nodes = new Set<string>(), key = new Set<string>();
      for (const l of journey.legs) {
        if (l.kind === 'walk') { for (const s of [l.from, l.to]) { const n = nodeOf.get(s); if (n) { nodes.add(n); key.add(n); } } continue; }
        const path = rideNodes(net, layout, l.lineId, l.stations);
        strokes.push(...rideStrokes(scene, path, l.lineId));
        for (const s of l.stations) { const n = nodeOf.get(s); if (n) nodes.add(n); }
        for (const s of [l.from, l.to]) { const n = nodeOf.get(s); if (n) key.add(n); }
      }
      const walks = new Set(journey.legs.flatMap((l) => (l.kind === 'walk' && l.from !== l.to ? [`${nodeOf.get(l.from)}|${nodeOf.get(l.to)}`, `${nodeOf.get(l.to)}|${nodeOf.get(l.from)}`] : [])));
      return { strokes, nodes, key, links: scene.connectors.filter((c) => walks.has(`${c.a}|${c.b}`)) };
    }
    if (line) {
      const st = new Set(net.services.filter((s) => s.lineId === line).flatMap((s) => s.stations)), nodes = new Set([...st].map((s) => nodeOf.get(s)!).filter(Boolean));
      return { strokes: scene.strokes.filter((s) => s.lines.includes(line)), nodes, key: new Set([...nodes].filter((n) => sym.get(n)?.kind === 'terminus')), links: [] };
    }
    return null;
  }, [journey, line, net, layout, scene, nodeOf, sym]);
  const must = useMemo(() => new Set([...(focus?.key ?? []), ...[from, to, selected].map((s) => (s ? nodeOf.get(s) : undefined)).filter((x): x is string => !!x)]), [focus, from, to, selected, nodeOf]);
  const thin = useMemo(() => (bucket < 0 ? null : overviewLabels(scene, inputs, bucket, must)), [scene, inputs, bucket, must]);

  const popAt = useRef<string | null>(null);
  const onView = useCallback((v: View) => {
    g.current?.setAttribute('transform', `translate(${v.x.toFixed(2)} ${v.y.toFixed(2)}) scale(${v.k.toFixed(4)})`);
    setBucket(bucketOf(v.k));
    const s = popAt.current && sym.get(popAt.current);
    if (pop.current && s) pop.current.style.transform = `translate(${Math.round(s.x * v.k + v.x)}px, ${Math.round(s.y * v.k + v.y)}px)`;
  }, [sym]);
  const hit = (p: [number, number], slack = 14): string | null => {
    const v = vp.view.current, x = (p[0] - v.x) / v.k, y = (p[1] - v.y) / v.k;
    let best: string | null = null, bd = Infinity;
    for (const s of scene.symbols) { const d = Math.hypot(s.x - x, s.y - y) - Math.max(s.w, s.h) / 2; if (d < slack / v.k && d < bd) { bd = d; best = s.node; } }
    if (best) return best;
    for (const l of thin ?? labels) if (x > l.box.x0 && x < l.box.x1 && y > l.box.y0 && y < l.box.y1) return l.node;
    return null;
  };
  /** A symbol may stand for several stations: take the one whose name was tapped, or the first with a service. */
  const stationAt = (node: string, p?: [number, number]): string => {
    const n = layout.nodes.find((x) => x.id === node)!, l = labels.find((x) => x.node === node);
    if (p && l && n.stations.length > 1 && !thin) { const v = vp.view.current, y = (p[1] - v.y) / v.k, x = (p[0] - v.x) / v.k; if (x > l.box.x0 && x < l.box.x1 && y > l.box.y0 && y < l.box.y1) return l.rows[Math.max(0, Math.min(l.rows.length - 1, Math.floor((y - l.box.y0) / 13.5)))].station; }
    return n.stations[0];
  };
  const vp = useViewport(box, {
    bounds: scene.bounds, min: 0.06, max: 3.5, onView,
    onTap: (p, e) => { const n = hit(p, e.pointerType === 'touch' ? 22 : 12); setActive(n); onStation(n ? stationAt(n, p) : null); },
    onHover: (p) => setHover(p ? hit(p, 6) : null),
  });
  const { fit } = vp;
  /** The area of some symbols, or of all, together with their names. */
  const area = useCallback((nodes?: Set<string>, names: PlacedLabel[] = labels): [number, number, number, number] => {
    const at = scene.symbols.filter((x) => !nodes || nodes.has(x.node)).map((x) => ({ x0: x.x, y0: x.y, x1: x.x, y1: x.y })), all = [...at, ...names.filter((l) => !nodes || nodes.has(l.node)).map((l) => l.box)], b = nodes ? [Infinity, Infinity, -Infinity, -Infinity] : scene.bounds;
    return all.reduce<[number, number, number, number]>((a, x) => [Math.min(a[0], x.x0), Math.min(a[1], x.y0), Math.max(a[2], x.x1), Math.max(a[3], x.y1)], [b[0], b[1], b[2], b[3]]);
  }, [scene, labels]);
  const fitAll = useCallback((ms = 420) => {
    const r = box.current!.getBoundingClientRect(), pad = r.width < 700 ? 24 : 48, w = r.width - insets.left - insets.right - pad * 2, h = r.height - insets.top - insets.bottom - pad * 2, ins = { top: insets.top + pad, bottom: insets.bottom + pad, left: insets.left + pad, right: insets.right + pad };
    const scale = (x: number[]) => Math.min(w / Math.max(1, x[2] - x[0]), h / Math.max(1, x[3] - x[1])); let b = area(), whole = scale(b);
    // Zoomed out, other and larger names take over. They have to fit as well, and fitting them can change the step again.
    for (let i = 0, step = -1; i < 4 && bucketOf(whole) > step; i++) { step = bucketOf(whole); b = area(undefined, overviewLabels(scene, inputs, step, new Set())); whole = Math.min(whole, scale(b)); }
    return { whole, run: () => fit(b, ins, { max: 1.5 }, ms), ins };
  }, [fit, insets, area, scene, inputs]);

  // First view: the whole network when it is small or its names stay readable, otherwise the busy centre at reading size.
  const shown = useRef<unknown>(null);
  useEffect(() => {
    if (shown.current === net.id || !scene.symbols.length) return;
    shown.current = net.id;
    const a = fitAll(0);
    if (a.whole >= (box.current!.clientWidth < 700 ? 0.62 : 0.8) || journey || scene.symbols.length <= 40) { a.run(); return; }
    const metro = new Set(net.lines.filter((l) => l.mode === 'metro').map((l) => l.id)), all = scene.symbols.filter((s) => s.kind === 'interchange'), core = all.filter((s) => s.lines.some((l) => metro.has(l))), hubs = core.length > 4 ? core : all, use = hubs.length > 4 ? hubs : scene.symbols, med = (f: (s: (typeof use)[0]) => number) => use.map(f).sort((x, y) => x - y)[use.length >> 1];
    const cx = med((s) => s.x), cy = med((s) => s.y), r = box.current!.getBoundingClientRect(), k = Math.max(a.whole, r.width < 700 ? Math.min(0.72, a.whole * 2.4) : 0.86);
    vp.set({ k, x: insets.left + (r.width - insets.left - insets.right) / 2 - cx * k, y: insets.top + (r.height - insets.top - insets.bottom) / 2 - cy * k });
  }, [net.id, net.lines, scene, fitAll, journey, insets, vp]);
  // Bring the chosen journey or line into view.
  const focusKey = journey ? journey.legs.map((l) => `${l.kind === 'ride' ? (l as RideLeg).lineId : 'w'}${l.from}${l.to}`).join() : line ? `line:${line}` : '';
  useEffect(() => {
    if (!focus || !focusKey) return;
    if (![...focus.nodes].some((n) => sym.has(n))) return;
    const pad = box.current!.clientWidth < 700 ? 36 : 56;
    fit(area(focus.nodes), { top: insets.top + pad + 24, bottom: insets.bottom + pad, left: insets.left + pad, right: insets.right + pad }, { max: 1.25 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, insets.bottom]);
  // A station chosen in the panel may be off screen.
  const selNode = selected ? nodeOf.get(selected) ?? null : null;
  popAt.current = selNode;
  useEffect(() => {
    onView(vp.view.current);
    const s = selNode && sym.get(selNode), r = box.current?.getBoundingClientRect(); if (!s || !r) return;
    const v = vp.view.current, x = s.x * v.k + v.x, y = s.y * v.k + v.y, m = 70, off = x < insets.left + m || x > r.width - insets.right - m || y < insets.top + m || y > r.height - insets.bottom - m;
    if (off || v.k < 0.3) { const k = Math.max(v.k, 0.8); vp.animate({ k, x: insets.left + (r.width - insets.left - insets.right) / 2 - s.x * k, y: insets.top + (r.height - insets.top - insets.bottom) / 2 - s.y * k }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selNode, insets.bottom]);

  const key = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (dir) {
      e.preventDefault();
      const v = vp.view.current, r = box.current!.getBoundingClientRect(), a = active && sym.get(active), ox = a ? a.x : (r.width / 2 - v.x) / v.k, oy = a ? a.y : (r.height / 2 - v.y) / v.k;
      let best: string | null = null, bd = Infinity;
      for (const s of scene.symbols) { if (s.node === active) continue; const dx = s.x - ox, dy = s.y - oy, along = dx * dir[0] + dy * dir[1], across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]); if (along < 2) continue; const c = along + across * 2.2; if (c < bd) { bd = c; best = s.node; } }
      if (best) { setActive(best); const s = sym.get(best)!, x = s.x * v.k + v.x, y = s.y * v.k + v.y; if (x < 60 || y < 60 || x > r.width - 60 || y > r.height - 60) vp.animate({ k: v.k, x: r.width / 2 - s.x * v.k, y: r.height / 2 - s.y * v.k }, 200); }
    } else if (e.key === 'Enter' && active) { e.preventDefault(); onStation(stationAt(active)); }
    else if (e.key === 'Escape') { setActive(null); onStation(null); }
    else if (e.key === '+' || e.key === '=') vp.zoomBy(1.4);
    else if (e.key === '-') vp.zoomBy(1 / 1.4);
    else if (e.key === '0') fitAll().run();
  };

  const T = dark ? THEME.dark : THEME.light, b = scene.bounds, W = b[2] - b[0] + 8000, H = b[3] - b[1] + 8000;
  const mark = hover ?? active, ms = mark ? sym.get(mark) : null, top = focus ? { symbols: scene.symbols.filter((s) => focus.nodes.has(s.node)), labels: (thin ?? labels).filter((l) => focus.nodes.has(l.node)) } : null;
  const speak = active ? layout.nodes.find((n) => n.id === active)!.stations.map((s) => pickName(net.stations.find((x) => x.id === s)!.names, lang)).join(', ') : '';
  const pin = (st: string | null, letter: string) => { const s = st && sym.get(nodeOf.get(st) ?? ''); const r = 12 * (bucket < 0 ? 1 : overviewScale(bucket)); return s ? <g transform={`translate(${s.x} ${s.y - s.h / 2 + 2}) scale(${r / 12})`}><path d="M0 0C-3 -7-13 -11-13 -21A13 13 0 0 1 13 -21C13 -11 3 -7 0 0Z" fill="#262523" stroke="#fff" strokeWidth={2} /><text y={-15.6} textAnchor="middle" fill="#fff" fontWeight={800} fontSize={15}>{letter}</text></g> : null; };
  return (
    <div ref={box} className="diagram" tabIndex={0} role="application" aria-label={`Metro diagram of ${pickName(net.city, 'en')}. Use the arrow keys to move between stations and Enter to open one. The panel lists every line and station as text.`} onKeyDown={key} style={{ cursor: hover ? 'pointer' : undefined }}>
      <svg className="map-font" aria-hidden="true" width="100%" height="100%">
        <g ref={g}>
          <Links links={scene.connectors} dark={dark} />
          <Strokes strokes={scene.strokes} dark={dark} />
          <Symbols symbols={scene.symbols} dark={dark} />
          {thin ? <Labels labels={thin} dark={dark} scale={overviewScale(bucket)} /> : <><Labels labels={labels} dark={dark} /><Badges items={tags} /></>}
          {top && focus && <>
            <rect x={b[0] - 4000} y={b[1] - 4000} width={W} height={H} fill={T.bg} opacity={0.86} />
            <Links links={focus.links} dark={dark} /><Strokes strokes={focus.strokes} dark={dark} grow={bucket < 0 ? 1 : Math.max(1, overviewScale(bucket) * 0.62)} /><Symbols symbols={top.symbols} dark={dark} />
            <Labels labels={top.labels} dark={dark} scale={thin ? overviewScale(bucket) : 1} />
          </>}
          {ms && <rect x={-ms.w / 2 - 5} y={-ms.h / 2 - 5} width={ms.w + 10} height={ms.h + 10} rx={ms.h / 2 + 5} transform={`translate(${ms.x} ${ms.y}) rotate(${ms.angle})`} fill="none" stroke="#3f9c14" strokeWidth={3} />}
          {pin(from, 'A')}{pin(to, 'B')}
        </g>
      </svg>
      {popover && selNode && sym.has(selNode) && <div ref={(n) => { pop.current = n; if (n) onView(vp.view.current); }} className="map-pop" data-map-ui><div>{popover}</div></div>}
      <div className="map-tools" data-map-ui style={{ bottom: insets.bottom + 16 }}>
        <button onClick={() => vp.zoomBy(1.5)} aria-label="Zoom in" title="Zoom in"><svg viewBox="0 0 20 20"><path d="M10 4v12M4 10h12" /></svg></button>
        <button onClick={() => vp.zoomBy(1 / 1.5)} aria-label="Zoom out" title="Zoom out"><svg viewBox="0 0 20 20"><path d="M4 10h12" /></svg></button>
        <button onClick={() => fitAll().run()} aria-label="Show the whole network" title="Show the whole network"><svg viewBox="0 0 20 20"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" /></svg></button>
      </div>
      <div className="sr" aria-live="polite">{speak}</div>
    </div>
  );
}
