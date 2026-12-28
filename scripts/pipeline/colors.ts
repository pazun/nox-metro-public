/**
 * The colour of a line, decided from three sources: the route relation in OpenStreetMap, the operator's own file and the line's article.
 * OpenStreetMap often says only "blue" or "red"; the operator's exact shade is preferred then. Two sources that agree outvote a third.
 */
const BARE = new Set(['#0000ff', '#ff0000', '#008000', '#00ff00', '#ffff00', '#00ffff', '#ff00ff', '#800080', '#ffa500', '#ffc0cb', '#ee82ee', '#a52a2a', '#ffd700', '#000080', '#40e0d0', '#008080', '#800000', '#808080', '#c0c0c0', '#000000', '#ffffff', '#87ceeb', '#add8e6', '#90ee90', '#006400', '#00008b', '#8b0000', '#808000']);
export const isBare = (c: string) => BARE.has(c.toLowerCase());

function lab(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; });
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116), x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** Perceived distance: about 2 is just visible, above 30 people name the colours differently. */
export const colorDistance = (a: string, b: string) => { const p = lab(a), q = lab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
/** Same family of hue, within 45 degrees on the colour wheel. Grey, black and white have none. */
export function sameHue(a: string, b: string): boolean {
  const hue = (h: string) => { const [r, g, l] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), hi = Math.max(r, g, l), d = hi - Math.min(r, g, l); return d < 30 ? null : 60 * (hi === r ? ((g - l) / d + 6) % 6 : hi === g ? (l - r) / d + 2 : (r - g) / d + 4); };
  const x = hue(a), y = hue(b); if (x === null || y === null) return false; const d = Math.abs(x - y); return Math.min(d, 360 - d) <= 45;
}
export interface ColorChoice { color: string; from: 'osm' | 'operator' | 'article' }
export function chooseColor(ours: string, operator: string | undefined, article: string[]): ColorChoice {
  const near = article.find((c) => operator && colorDistance(c, operator) < 20);
  if (operator && colorDistance(ours, operator) > 3 && (isBare(ours) || (near && colorDistance(ours, operator) > 25))) return { color: operator, from: 'operator' };
  if (!operator && isBare(ours)) { const exact = article.find((c) => !isBare(c) && (sameHue(c, ours) || ours.toLowerCase() === '#000000')); if (exact) return { color: exact, from: 'article' }; }
  return { color: ours, from: 'osm' };
}
