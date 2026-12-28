import { closest, encodePolyline, projector, simplify } from '../../src/core/geo.ts';
import type { LonLat, XY } from '../../src/core/schema.ts';

interface Track { pts: XY[]; cum: number[]; closed: boolean }
/** Cuts the track between two stations out of whole-route line strings. */
export class TrackIndex {
  private groups = new Map<string, Track[]>();
  private any: Track[] = [];
  private proj: ReturnType<typeof projector>;
  constructor(center: LonLat) { this.proj = projector(center); }
  add(key: string, coords: LonLat[]) {
    if (coords.length < 2) return;
    let pts = coords.map(this.proj.to) as XY[];
    const closed = Math.hypot(pts[0][0] - pts.at(-1)![0], pts[0][1] - pts.at(-1)![1]) < 120 && pts.length > 8;
    if (closed) pts = pts.concat(pts.slice(1));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const t = { pts, cum, closed };
    this.any.push(t);
    this.groups.set(key, [...(this.groups.get(key) ?? []), t]);
  }
  /** Places where the track passes the point: one local minimum per pass. */
  private passes(t: Track, p: XY, max: number) {
    const out: { s: number; d: number; i: number; q: XY }[] = [];
    let cur: (typeof out)[0] | null = null;
    for (let i = 1; i < t.pts.length; i++) {
      const [q, u] = closest(p, t.pts[i - 1], t.pts[i]);
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d <= max) {
        if (!cur || d < cur.d) cur = { s: t.cum[i - 1] + u * (t.cum[i] - t.cum[i - 1]), d, i, q };
      } else if (cur) { out.push(cur); cur = null; }
    }
    if (cur) out.push(cur);
    return out;
  }
  slice(key: string, a: LonLat, b: LonLat): { shape: string; meters: number } | null {
    const pa = this.proj.to(a), pb = this.proj.to(b), straight = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
    let best: { score: number; t: Track; x: any; y: any } | null = null;
    for (const t of this.groups.get(key) ?? []) {
      for (const x of this.passes(t, pa, 280)) for (const y of this.passes(t, pb, 280)) {
        const len = Math.abs(x.s - y.s);
        if (len < straight * 0.7 || len > straight * 2.6 + 900) continue;
        const score = len + (x.d + y.d) * 4;
        if (!best || score < best.score) best = { score, t, x, y };
      }
    }
    if (!best) return null;
    const { t, x, y } = best;
    const [lo, hi, rev] = x.s <= y.s ? [x, y, false] : [y, x, true];
    let pts: XY[] = [lo.q, ...t.pts.slice(lo.i, hi.i), hi.q];
    if (rev) pts.reverse();
    pts = simplify(pts, 4);
    return { shape: encodePolyline(pts.map(this.proj.from)), meters: Math.abs(x.s - y.s) };
  }
}
