/** Colours for lines whose operator colour is unknown. Chosen to stay apart from each other in both themes. */
export const ASSIGNED = ['#0f3f93', '#d6336c', '#2b8a3e', '#e8590c', '#7048e8', '#0c8599', '#a06000', '#c2255c', '#1c7ed6', '#5c940d', '#862e9c', '#495057'];
const lum = (h: string) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Text colour that reads best on a line badge. */
export const inkOn = (bg: string) => (contrast(bg, '#ffffff') >= 3 || contrast(bg, '#ffffff') >= contrast(bg, '#262523') ? '#ffffff' : '#262523');
/** Line colour adjusted for the background it is drawn on: very pale lines darken on paper, very dark lines lighten at night. */
export function onCanvas(h: string, dark: boolean): string {
  const bg = dark ? '#191817' : '#ffffff';
  let c = h;
  for (let i = 0; i < 8 && contrast(c, bg) < (dark ? 1.9 : 1.35); i++) c = mix(c, dark ? '#ffffff' : '#262523', 0.12);
  return c;
}
export function mix(a: string, b: string, t: number): string {
  const f = (i: number) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0');
  return '#' + f(1) + f(3) + f(5);
}
