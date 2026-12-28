/**
 * Decides what stands behind each line and each network, from the operator comparison, the independent topology check and
 * the reviewed differences. A plausible station count is never evidence: it can only raise a doubt.
 */
import type { Comparison, LineReport } from '../../src/core/compare.ts';
import type { Coverage, LineCheck, NetworkDoc } from '../../src/core/schema.ts';

export interface Official extends Comparison { network: string; feed: string; publisher: string; url: string; license: string; retrieved: string; until: string }
export interface Independent { network: string; lines: { line: string; links: number; confirmed: number; disputed: string[] }[] }
/** confirmed: the operator says we are right and its timetable file is older or says less. gap: a known omission of ours. open: not settled yet. */
export interface Review { network: string; line: string; verdict: 'confirmed' | 'gap' | 'open'; note: string; source?: string; checked: string }

/** What the article about a line says, from step 4e. */
export interface Article { network: string; line: string; url: string; checked: string; agrees: boolean }

/** A timetable older than this proves the past, not the present. */
const FRESH_DAYS = 550;
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 864e5;
const iso = (d: string) => (d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '');
const few = (l: string[], n = 3) => l.slice(0, n).join('; ') + (l.length > n ? ` and ${l.length - n} more` : '');
/** One sentence that says how a line differs from the operator's timetable. */
export function difference(r: LineReport): string {
  const p: string[] = [];
  if (r.missingStations.length) p.push(`the timetable also calls at ${few(r.missingStations)}`);
  if (r.extraStations.length) p.push(`the timetable has no trains at ${few(r.extraStations)}`);
  if (!r.missingStations.length && r.missingLinks.length) p.push(`the timetable also runs ${few(r.missingLinks)}`);
  if (!r.extraStations.length && r.extraLinks.length) p.push(`the timetable does not run ${few(r.extraLinks)}`);
  if (r.oneWay.length) p.push(`the timetable also runs ${few(r.oneWay)} in the other direction`);
  return p.join(', ');
}

export function assess(net: NetworkDoc, official: Official[], independent: Independent | undefined, reviews: Review[], today: string, articles: Article[] = []): { checks: Map<string, LineCheck>; status: Coverage['status']; coverage: Coverage['checks']; gaps: string[] } {
  const checks = new Map<string, LineCheck>(), gaps: string[] = [], open = net.lines.filter((l) => l.status === 'open' && net.services.some((s) => s.lineId === l.id)); let known = false, unsettled = 0;
  for (const l of open) {
    const name = l.names.en ?? l.names.local, title = name.toLowerCase().includes(l.ref.toLowerCase()) ? name : `${l.ref} (${name})`;
    const reports = official.filter((o) => o.network === net.id).flatMap((o) => o.lines.filter((r) => r.line === l.id).map((r) => ({ r, o, date: iso(o.until) || o.retrieved }))).sort((a, b) => Number(b.r.verdict === 'agree') - Number(a.r.verdict === 'agree') || b.r.stations - a.r.stations), best = reports[0], review = reviews.find((x) => x.network === net.id && x.line === l.id);
    const ind = independent?.lines.find((x) => x.line === l.id), agrees = !!ind && ind.links > 0 && ind.confirmed / ind.links >= 0.85 && ind.disputed.length / ind.links <= 0.1;
    const fresh = best && days(best.date, today) <= FRESH_DAYS;
    if (best?.r.verdict === 'agree' && fresh) checks.set(l.id, { level: 'official', source: `${best.o.publisher}, timetable`, date: best.date < today ? best.date : best.o.retrieved });
    else if (review?.verdict === 'confirmed') checks.set(l.id, { level: 'official', ...(review.source && { source: review.source }), date: review.checked, note: review.note });
    else {
      const note = review ? review.note : best && fresh && best.r.verdict === 'differ' ? `Differs from the operator's timetable: ${difference(best.r)}.` : undefined;
      const article = articles.find((x) => x.network === net.id && x.line === l.id && x.agrees);
      checks.set(l.id, agrees ? { level: 'cross-checked', source: 'Wikidata, neighbouring stations', ...(note && { note }) } : article ? { level: 'cross-checked', source: `Wikipedia, station list of the line (${article.url})`, date: article.checked, ...(note && { note }) } : { level: 'automatic', ...(note && { note }) });
      if (note) { gaps.push(`${title}: ${note}`); if (review?.verdict === 'gap') known = true; else unsettled++; }
    }
  }
  const n = (level: LineCheck['level']) => [...checks.values()].filter((c) => c.level === level).length, off = n('official'), ind = n('cross-checked'), all = open.length;
  const coverage: Coverage['checks'] = [];
  coverage.push({ id: 'official', ok: off === all && all > 0, text: `${off} of ${all} lines match the operator's own data in both directions` });
  if (off < all) coverage.push({ id: 'independent', ok: off + ind === all, text: `${ind} more ${ind === 1 ? 'line agrees' : 'lines agree'} with an independent source, ${all - off - ind} had automatic checks only` });
  if (unsettled) coverage.push({ id: 'differences', ok: false, text: `${unsettled} ${unsettled === 1 ? 'line differs' : 'lines differ'} from the operator's timetable and ${unsettled === 1 ? 'needs' : 'need'} review` });
  const broken = net.coverage.checks.some((c) => (c.id === 'complete' || c.id === 'lines') && !c.ok);
  return { checks, coverage, gaps, status: known || broken ? 'incomplete' : off === all && all > 0 ? 'official' : off + ind === all && all > 0 ? 'cross-checked' : 'automatic' };
}
