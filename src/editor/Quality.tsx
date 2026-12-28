import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { countryName } from '@core/places.ts';
import type { Coverage, Names } from '@core/schema.ts';
import { fold, pickName } from '@core/text.ts';
import type { Issue } from '@core/validate.ts';
import { api } from '../app/lib/api.ts';
import { EVIDENCE, plural } from '../app/lib/format.ts';

interface Row { id: string; owner: string; city: Names; country: string; status: Coverage['status']; updated: string; newer: boolean; errors: number; warnings: number; issues: Issue[]; lines: { ref: string; level: Coverage['status']; date?: string; note?: string }[]; sources: { title: string; retrieved?: string }[]; gaps: string[] }
/** Short names for the checks, in the order in which they matter to riders. */
const CHECK: Record<string, string> = {
  'routing-failure': 'No route found', 'incomplete-branch': 'Branch without return service', 'one-direction': 'Runs one way only', 'disconnected-line': 'Line in pieces', disconnected: 'Stations cut off', 'line-without-service': 'Line without service', 'unserved-station': 'Station without trains', 'duplicate-station': 'Duplicate station', misplaced: 'Misplaced station', 'long-hop': 'Neighbours far apart', 'far-away': 'Far from the city', 'estimated-position': 'Estimated position', 'too-fast': 'Impossible running time', 'long-transfer': 'Long transfer', 'inconsistent-transfer': 'Transfer too fast', 'orphan-segment': 'Unused running time', 'uncited-time': 'Time without source',
};
const label = (c: string) => CHECK[c] ?? c.replace(/-/g, ' ').replace(/^./, (x) => x.toUpperCase());
const days = (d?: string) => (d ? Math.floor((Date.now() - Date.parse(d)) / 864e5) : null);
/** The oldest source says how stale a network can be. */
const oldest = (r: Row) => [...r.sources.map((s) => s.retrieved), ...r.lines.map((l) => l.date)].filter((x): x is string => !!x).sort()[0];
const age = (n: number | null) => (n === null ? 'no date' : n < 1 ? 'today' : n < 60 ? plural(n, 'day') : plural(Math.round(n / 30.4), 'month'));
const SORT: Record<string, (a: Row, b: Row) => number> = { problems: (a, b) => b.errors - a.errors || b.warnings - a.warnings, age: (a, b) => (oldest(a) ?? '').localeCompare(oldest(b) ?? ''), unchecked: (a, b) => open(b) - open(a), name: (a, b) => pickName(a.city, 'en').localeCompare(pickName(b.city, 'en')) };
const open = (r: Row) => r.lines.filter((l) => l.level === 'automatic').length;

export function Quality() {
  const [rows, setRows] = useState<Row[] | null>(null), [err, setErr] = useState(''), [q, setQ] = useState(''), [show, setShow] = useState('issues'), [sort, setSort] = useState('problems'), [on, setOn] = useState<string | null>(null);
  useEffect(() => { document.title = 'Data quality | Nox Metro editor'; api<Row[]>('/admin/quality').then(setRows, (e) => setErr(e.message)); }, []);
  const codes = useMemo(() => { const m = new Map<string, number>(); for (const r of rows ?? []) for (const c of new Set(r.issues.map((i) => i.code))) m.set(c, (m.get(c) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); }, [rows]);
  const list = useMemo(() => { const f = fold(q); return (rows ?? []).filter((r) => (!f || fold(`${Object.values(r.city).join(' ')} ${r.id} ${countryName(r.country)}`).includes(f)) && (show === 'all' || (show === 'issues' ? !!r.issues.length || !!r.gaps.length : show === 'open' ? open(r) > 0 : show === 'newer' ? r.newer : r.issues.some((i) => i.code === show)))).sort((a, b) => SORT[sort](a, b) || SORT.name(a, b)); }, [rows, q, show, sort]);
  if (err) return <><h1>Data quality</h1><p className="warn" role="alert">{err}</p></>;
  if (!rows) return <><h1>Data quality</h1><p aria-busy="true">Loading the check results…</p></>;
  const bad = rows.reduce((n, r) => n + r.errors, 0), warn = rows.reduce((n, r) => n + r.warnings, 0), newer = rows.filter((r) => r.newer).length;
  return <><h1>Data quality</h1>
    <p className="lede">{plural(bad, 'error')} and {plural(warn, 'warning')} in {plural(rows.length, 'live network')}. {rows.reduce((n, r) => n + open(r), 0)} lines have no second source yet.{newer ? ` ${plural(newer, 'network')} edited here can take over a newer dataset.` : ''}</p>
    <div className="filters"><input type="search" aria-label="Find a network" placeholder="City or country" value={q} onChange={(e) => setQ(e.target.value)} />
      <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="issues">With problems or gaps</option><option value="all">All networks</option><option value="open">With lines lacking a second source</option><option value="newer">Newer dataset waiting</option><optgroup label="One kind of problem">{codes.map(([c, n]) => <option key={c} value={c}>{label(c)} ({n})</option>)}</optgroup></select>
      <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}><option value="problems">Most problems first</option><option value="unchecked">Most unchecked lines first</option><option value="age">Oldest data first</option><option value="name">By name</option></select><span>{plural(list.length, 'network')}</span></div>
    {!list.length && <p className="soft">No network matches this filter.</p>}
    {!!list.length && <div className="table-box"><table className="quality"><thead><tr><th>Network</th><th className="num">Problems</th><th>Evidence</th><th className="num">Lines without second source</th><th className="num">Oldest source</th><th><span className="sr">Details</span></th></tr></thead>
      <tbody>{list.map((r) => { const n = r.errors + r.warnings, left = open(r), is = on === r.id; return [
        <tr key={r.id}><td><Link href={`/admin/edit/${r.id}`}>{pickName(r.city, 'en')}</Link><small className="of">{countryName(r.country)}{r.newer ? ', newer dataset waiting' : r.owner === 'editor' ? ', edited here' : ''}</small></td><td className="num">{n || 'none'}</td><td><span className={`status ${r.status}`}>{EVIDENCE[r.status].short}</span></td><td className="num">{left ? `${left} of ${r.lines.length}` : 'none'}</td><td className="num">{age(days(oldest(r)))}</td><td><button type="button" className="link" aria-expanded={is} onClick={() => setOn(is ? null : r.id)}>{is ? 'Hide' : 'Details'}</button></td></tr>,
        is && <tr key={`${r.id}+`} className="more-row"><td colSpan={6}><div className="detail"><div><h2>Problems</h2>{r.issues.length ? <ul>{r.issues.map((i, k) => <li key={k} className={i.severity === 'error' ? 'fail' : ''}>{i.message}</li>)}</ul> : <p>The automatic checks found none.</p>}{!!r.gaps.length && <><h2>Known gaps</h2><ul>{r.gaps.map((g, k) => <li key={k}>{g}</li>)}</ul></>}</div>
          <div><h2>Sources</h2><ul>{r.sources.map((s, k) => <li key={k}>{s.title}, {s.retrieved ? `${s.retrieved} (${age(days(s.retrieved))})` : 'no date'}</li>)}</ul>{!!left && <><h2>Lines without a second source</h2><ul>{r.lines.filter((l) => l.level === 'automatic').map((l, k) => <li key={k}>{l.ref}{l.note ? `: ${l.note}` : ''}</li>)}</ul></>}</div></div></td></tr>]; })}</tbody></table></div>}</>;
}
