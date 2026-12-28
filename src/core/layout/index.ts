import type { GeometryDoc, LayoutDoc, NetworkDoc, XY } from '../schema.ts';
import { chains, drawGraph, ek, type DrawGraph } from './graph.ts';
import { Octi } from './octi.ts';
import { warp } from './warp.ts';

/** Diagram units per grid step. Station spacing, label size and line width are all tuned against this. */
export const UNIT = 56;
export interface LayoutOptions { variants?: number; rounds?: number; passes?: number; budgetMs?: number; /** Try only this entry of VARIANTS, so that several processes can share the work. */ only?: number }
export interface LayoutResult { layout: LayoutDoc; score: number; tight: number; crossings: number }

/** Spacing and snapping settings tried in turn. The variant with the best score wins. */
const VARIANTS = [{ core: 0.9, snap: 0.55 }, { core: 1.3, snap: 0.35 }, { core: 0.6, snap: 0.75 }, { core: 1.7, snap: 0.55 }, { core: 1.1, snap: 0.15 }, { core: 0.9, snap: 0.9 }, { core: 1.3, snap: 0.75 }, { core: 1.7, snap: 0.3 }, { core: 1.5, snap: 0.45 }, { core: 2.1, snap: 0.55 }, { core: 1.1, snap: 0.6 }, { core: 1.5, snap: 0.9 }, { core: 2.1, snap: 0.3 }, { core: 1.9, snap: 0.75 }];
export const DEEP = VARIANTS.length;

export function generateLayout(net: NetworkDoc, geometry?: GeometryDoc | null, o: LayoutOptions = {}): LayoutResult {
  const g = drawGraph(net, geometry);
  const empty: LayoutDoc = { schemaVersion: 1, networkId: net.id, origin: 'generated', nodes: [], edges: [], labels: {} };
  if (!g.nodes.size || !g.edges.size) return { layout: empty, score: 0, tight: 0, crossings: 0 };
  const ch = chains(g), start = Date.now(), end = start + (o.budgetMs ?? 60_000);
  let best: LayoutResult | null = null;
  for (const v of o.only === undefined ? VARIANTS.slice(0, o.variants ?? 6) : [VARIANTS[o.only]]) {
    const stretch = new Map<string, number>();
    for (let r = 0; r < (o.rounds ?? 3); r++) {
      if (best && Date.now() > end) return best;
      const pos = warp(g, { stretch, ...v });
      const oc = new Octi(g, ch, pos);
      oc.run(o.passes ?? 4, end);
      const res = oc.result(), q = oc.quality();
      const tight = res.tight.reduce((s, t) => s + (0.92 - t.ratio) * ch[t.chain].mids.length, 0);
      // Crossings and cramped stations hurt most, then bends; larger sheets cost a little.
      const score = q.crossings * 9 + q.bends * 1.6 + q.sharp * 6 + tight * 22 + q.length * 0.12;
      if (!best || score < best.score) best = { layout: toDoc(net.id, g, res), score, tight, crossings: q.crossings };
      if (!res.tight.length) break;
      for (const t of res.tight) { const c = ch[t.chain], all = [c.a, ...c.mids, c.b]; for (let i = 1; i < all.length; i++) { const k = ek(all[i - 1], all[i]); stretch.set(k, Math.min(2.6, (stretch.get(k) ?? 1) * Math.min(1.5, 1.08 / t.ratio))); } }
    }
  }
  return best!;
}

function toDoc(networkId: string, g: DrawGraph, r: { nodes: Map<string, XY>; bends: Map<string, XY[]> }): LayoutDoc {
  const sc = (p: XY): XY => [Math.round(p[0] * UNIT * 10) / 10, Math.round(p[1] * UNIT * 10) / 10];
  const nodes = [...g.nodes.values()].map((n) => { const [x, y] = sc(r.nodes.get(n.id)!); return { id: n.id, stations: n.stations, x, y }; });
  const x0 = Math.min(...nodes.map((n) => n.x)), y0 = Math.min(...nodes.map((n) => n.y));
  for (const n of nodes) { n.x = +(n.x - x0).toFixed(1); n.y = +(n.y - y0).toFixed(1); }
  const edges = [...g.edges.values()].map((e) => {
    const f = r.bends.get(`${e.a}>${e.b}`), b = f ?? [...(r.bends.get(`${e.b}>${e.a}`) ?? [])].reverse();
    return { a: e.a, b: e.b, lines: [...e.lines].sort(), points: b.map((p) => { const q = sc(p); return [+(q[0] - x0).toFixed(1), +(q[1] - y0).toFixed(1)] as XY; }) };
  });
  return { schemaVersion: 1, networkId, origin: 'generated', nodes, edges, labels: {} };
}
export { drawGraph, chains, ek } from './graph.ts';
