import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'wouter';
import { countryName } from '@core/places.ts';
import type { CatalogEntry } from '@core/schema.ts';
import { fold } from '@core/text.ts';
import { useCatalog } from '../lib/api.ts';
import { cityName, date, EVIDENCE, MODE, plural } from '../lib/format.ts';
import { Problem, Strip } from '../ui/bits.tsx';
import { PageBar } from './PageBar.tsx';

const LEVELS = ['official', 'cross-checked', 'automatic', 'incomplete'] as const;
/** Share of lines that match the operator's data. */
const share = (e: CatalogEntry) => e.evidence.official / Math.max(1, e.counts.lines);
const SORT: Record<string, (a: CatalogEntry, b: CatalogEntry) => number> = {
  City: (a, b) => cityName(a).localeCompare(cityName(b)), Country: (a, b) => countryName(a.country).localeCompare(countryName(b.country)) || cityName(a).localeCompare(cityName(b)),
  Lines: (a, b) => b.counts.lines - a.counts.lines, Stations: (a, b) => b.counts.stations - a.counts.stations, Interchanges: (a, b) => b.counts.interchanges - a.counts.interchanges,
  'Timetabled': (a, b) => b.publishedTimes - a.publishedTimes, Evidence: (a, b) => LEVELS.indexOf(a.coverage.status) - LEVELS.indexOf(b.coverage.status) || share(b) - share(a) || cityName(a).localeCompare(cityName(b)),
};
export function CoveragePage() {
  const { data, error, retry } = useCatalog(), [params, setParams] = useSearchParams(), [sort, setSort] = useState('Stations'), [flip, setFlip] = useState(false), [open, setOpen] = useState<string | null>(params.get('q'));
  const q = params.get('q') ?? '', show = params.get('show') ?? 'all', put = (k: string, v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v && v !== 'all') n.set(k, v); else n.delete(k); return n; }, { replace: true });
  useEffect(() => { document.title = 'Coverage | Nox Metro'; }, []);
  const sum = useMemo(() => data && { networks: data.length, metro: data.filter((e) => e.hasMetro).length, countries: new Set(data.map((e) => e.country)).size, lines: data.reduce((s, e) => s + e.counts.lines, 0), stations: data.reduce((s, e) => s + e.counts.stations, 0), inter: data.reduce((s, e) => s + e.counts.interchanges, 0), level: LEVELS.map((l) => data.filter((e) => e.coverage.status === l).length), official: data.reduce((s, e) => s + e.evidence.official, 0), second: data.reduce((s, e) => s + e.evidence.crossChecked, 0), timed: data.filter((e) => e.publishedTimes > 0).length }, [data]);
  const rows = useMemo(() => {
    const f = fold(q), r = (data ?? []).filter((e) => (show === 'all' || (show === 'timed' ? e.publishedTimes > 0 : e.coverage.status === show)) && (!f || fold(`${e.id} ${cityName(e)} ${e.city.local} ${countryName(e.country)} ${e.names.en ?? ''}`).includes(f))).sort(SORT[sort]);
    return flip ? r.reverse() : r;
  }, [data, q, show, sort, flip]);
  if (error && !data) return <main className="center"><Problem title="The coverage list did not load" text={error.message} action={<button className="btn primary" onClick={retry}>Try again</button>} /></main>;
  return (
    <div className="page"><PageBar />
      <main className="wrap">
        <h1>Coverage</h1>
        <p>This source-code edition ships a curated demonstration dataset. <a href="https://metro.noxtransit.com/">The live Nox Metro atlas</a> has separate coverage.</p>
        {sum && <>
          <p className="lede">The atlas holds {sum.networks} networks in {sum.countries} countries: {sum.lines.toLocaleString('en')} lines, {sum.stations.toLocaleString('en')} stations and {sum.inter.toLocaleString('en')} interchanges. {sum.metro} of them are metros or include one; the rest are light rail, monorail and people-mover systems that the source lists beside metros.</p>
          <p>A plausible number of stations proves nothing, so the atlas compares lines. {sum.official.toLocaleString('en')} of {sum.lines.toLocaleString('en')} lines match the operator's own data, station by station and in both directions. Another {sum.second.toLocaleString('en')} agree with a second source.</p>
          <div className="meter" role="img" aria-label={LEVELS.map((l, i) => `${EVIDENCE[l].short}: ${sum.level[i]}`).join(', ')}>{LEVELS.map((l, i) => <i key={l} style={{ flex: sum.level[i] }} className={l} />)}</div>
          <dl className="legend">
            {LEVELS.map((l, i) => <div key={l}><dt><button className="link" onClick={() => put('show', show === l ? 'all' : l)} aria-pressed={show === l}><i className={l} />{EVIDENCE[l].short}: {sum.level[i]}</button></dt><dd>{EVIDENCE[l].long}</dd></div>)}
            <div><dt>With timetable data: {sum.timed}</dt><dd>Some running times come from the operator's timetable. Everywhere else, times are estimates.</dd></div>
          </dl></>}
        <div className="filters"><input type="search" aria-label="Filter networks" placeholder="Filter by city or country" value={q} onChange={(e) => put('q', e.target.value)} />
          <select aria-label="Show" value={show} onChange={(e) => put('show', e.target.value)}><option value="all">All networks</option>{LEVELS.map((l) => <option key={l} value={l}>{EVIDENCE[l].short}</option>)}<option value="timed">With timetable data</option></select><span>{plural(rows.length, 'network')}</span></div>
        <div className="table-box"><table>
          <thead><tr>{Object.keys(SORT).map((k) => <th key={k} aria-sort={sort === k ? (flip ? 'descending' : 'ascending') : undefined} className={/Lines|Stations|Interchanges|Timetabled/.test(k) ? 'num' : ''}><button onClick={() => (sort === k ? setFlip(!flip) : (setSort(k), setFlip(false)))}>{k}</button></th>)}<th><span className="sr">Details</span></th></tr></thead>
          <tbody>{rows.map((e) => { const on = open === e.id; return [
            <tr key={e.id} className={on ? 'on' : ''}><td><Link href={`/${e.id}`}>{cityName(e)}</Link><Strip colors={e.colors.slice(0, 12)} /></td><td>{countryName(e.country)}</td><td className="num">{e.counts.lines}</td><td className="num">{e.counts.stations}</td><td className="num">{e.counts.interchanges}</td><td className="num">{e.publishedTimes ? `${Math.round(e.publishedTimes * 100)}%` : 'none'}</td><td><span className={`status ${e.coverage.status}`}>{EVIDENCE[e.coverage.status].short}</span><small className="of">{e.evidence.official} of {plural(e.counts.lines, 'line')} match{e.counts.lines === 1 ? 'es' : ''}</small></td><td><button className="link" aria-expanded={on} onClick={() => setOpen(on ? null : e.id)}>{on ? 'Hide' : 'Details'}</button></td></tr>,
            on && <tr key={`${e.id}+`} className="more-row"><td colSpan={8}><div className="detail"><div><h2>Checks</h2><ul>{e.coverage.checks.map((c) => <li key={c.id} className={c.ok ? 'pass' : 'fail'}>{c.ok ? 'Passed: ' : 'Open: '}{c.text}</li>)}</ul></div><div><h2>Known gaps</h2>{e.coverage.gaps.length ? <ul>{e.coverage.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul> : <p>None recorded.</p>}<p>{e.modes.map((m) => MODE[m]).join(', ')}. Map data from {date(e.updated)}{e.evidence.to ? `, checked against data from ${e.evidence.from === e.evidence.to ? date(e.evidence.to) : `${date(e.evidence.from!)} to ${date(e.evidence.to)}`}` : ''}. <Link href={`/admin/edit/${e.id}`}>Fill a gap in the editor</Link></p></div></div></td></tr>]; })}</tbody>
        </table></div>
      </main>
    </div>
  );
}
