import { useMemo } from 'react';
import { Link } from 'wouter';
import { onCanvas } from '@core/palette.ts';
import type { Router } from '@core/routing.ts';
import { DAYS, type Timetable } from '@core/timetable.ts';
import type { Line, NetworkDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { byRef, date, EVIDENCE, distance, duration, lineName, lineRuns, MODE, osmLink, plural, secondName, termini } from '../lib/format.ts';
import { useDark } from '../lib/prefs.ts';
import { DAY_LABEL, frequency, spanText } from '../lib/when.ts';
import { Icon, LineBadge, LineMark, ShareButton } from './bits.tsx';

const MODES = ['metro', 'light_rail', 'monorail', 'people_mover', 'commuter'] as const;
export function NetworkPanel({ net, lang, onLine, onStation }: { net: NetworkDoc; lang: string; onLine(id: string): void; onStation(id: string): void }) {
  const nm = useMemo(() => new Map(net.stations.map((s) => [s.id, pickName(s.names, lang)])), [net, lang]);
  const groups = MODES.map((m) => ({ m, lines: net.lines.filter((l) => l.mode === m && l.status !== 'closed').sort(byRef) })).filter((g) => g.lines.length), later = net.stations.filter((s) => s.status === 'construction' || s.status === 'planned'), cov = net.coverage;
  const ends = (l: Line) => { const t = termini(net, l.id).map((x) => nm.get(x)!); return t.length ? t.slice(0, 4).join(', ') + (t.length > 4 ? ` and ${t.length - 4} more` : '') : 'Circular line'; };
  return (
    <>
      {net.notices?.map((n) => <p key={n.text} className="notice">{n.text} <small>{n.source ? <a href={n.source} target="_blank" rel="noopener noreferrer">Source</a> : 'Noted'}, checked {date(n.checked)}</small></p>)}
      {groups.map((g) => <section key={g.m} className="block"><h2>{g.m === 'metro' && groups.length === 1 ? 'Lines' : MODE[g.m]}</h2>
        <ul className="lines">{g.lines.map((l) => <li key={l.id}><button type="button" onClick={() => onLine(l.id)}><LineMark line={l} /><span className="line-text"><span>{lineName(l, lang)}{l.status !== 'open' && ' (not open yet)'}</span><small>{ends(l)}</small></span></button></li>)}</ul></section>)}
      {later.length > 0 && <details className="block fold"><summary>Opening later<small>{plural(later.length, 'station')} under construction or planned</small></summary><p className="hint">Routes never use these stations.</p><ul className="plain">{later.slice(0, 80).map((s) => <li key={s.id}><button className="link" onClick={() => onStation(s.id)}>{pickName(s.names, lang)}</button> <small>{s.status === 'construction' ? 'under construction' : 'planned'}{s.opened ? `, ${date(s.opened)}` : ''}</small></li>)}</ul></details>}
      <section className="block"><h2>About this data</h2>
        <p>{EVIDENCE[cov.status].long} <Link href={`/coverage?q=${encodeURIComponent(net.id)}`}>See the checks</Link></p>
        {net.operators.length > 0 && <p>Run by {net.operators.map((o, i) => <span key={o.id}>{i ? ', ' : ''}{o.url ? <a href={o.url} target="_blank" rel="noopener noreferrer">{o.name}</a> : o.name}</span>)}{net.opened ? `. Open since ${date(net.opened)}` : ''}.</p>}
        <details className="fold"><summary>Sources and licences</summary><ul className="plain">{net.sources.map((s) => <li key={s.id}>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> : s.title} <small>{[s.license, s.retrieved && `retrieved ${date(s.retrieved)}`].filter(Boolean).join(', ')}</small></li>)}</ul></details>
      </section>
    </>
  );
}
export function LinePanel({ net, line, lang, router, timetable, onStation, onBack }: { net: NetworkDoc; line: Line; lang: string; router: Router; timetable?: Timetable; onStation(id: string): void; onBack(): void }) {
  const dark = useDark(), runs = useMemo(() => lineRuns(net, line.id), [net, line.id]), nm = (id: string) => { const s = net.stations.find((x) => x.id === id); return s ? pickName(s.names, lang) : id; };
  const all = new Set(net.services.filter((s) => s.lineId === line.id).flatMap((s) => s.stations)), seg = useMemo(() => new Map(net.segments.filter((s) => s.lineId === line.id).flatMap((s) => [[`${s.from}|${s.to}`, s], [`${s.to}|${s.from}`, s]] as const)), [net, line.id]);
  const main = net.services.filter((s) => s.lineId === line.id).sort((a, b) => b.stations.length - a.stations.length)[0], time = main?.stations.slice(1).reduce((s, x, i) => s + (seg.get(`${main.stations[i]}|${x}`)?.seconds ?? 0), 0) ?? 0, pub = [...seg.values()].every((s) => s.basis === 'published'), len = main?.stations.slice(1).reduce((s, x, i) => s + (seg.get(`${main.stations[i]}|${x}`)?.meters ?? 0), 0) ?? 0;
  const op = net.operators.find((o) => o.id === line.operatorId), tt = timetable?.doc.lines[line.id];
  return (
    <>
      <button type="button" className="back" onClick={onBack}><Icon name="back" />All lines</button>
      <h2 className="title"><LineMark line={line} />{lineName(line, lang)}</h2>
      <dl className="facts">
        <div><dt>Stations</dt><dd>{all.size}</dd></div>
        {time > 0 && <div><dt>End to end</dt><dd>{pub ? '' : 'About '}{duration(time)}{len ? `, ${distance(len)}` : ''}</dd></div>}
        {tt ? DAYS.map((d) => { const f = frequency(tt, d); return <div key={d}><dt>{DAY_LABEL[d]}</dt><dd>{f ? f[0].toUpperCase() + f.slice(1) : 'No trains'}</dd></div>; }) : <div><dt>Trains</dt><dd>{line.headwaySec ? `Every ${duration(line.headwaySec)} on weekdays` : `Every ${duration(router.waitSec(line.id) * 2)}, assumed`}</dd></div>}
        {line.openingHours && <div><dt>Hours</dt><dd>{line.openingHours}</dd></div>}
        {line.check && <div><dt>Checked against</dt><dd>{line.check.level === 'official' ? `The operator's data${line.check.date ? `, ${date(line.check.date)}` : ''}` : line.check.level === 'cross-checked' ? 'A second source, not the operator' : 'Automatic checks only'}</dd></div>}
        {op && <div><dt>Operator</dt><dd>{op.url ? <a href={op.url} target="_blank" rel="noopener noreferrer">{op.name}</a> : op.name}</dd></div>}
      </dl>
      {tt && <TimetableNote timetable={timetable!} source={tt.source} />}
      {line.check?.note && <p className="hint">{line.check.note}</p>}
      {runs.map((r, i) => <section key={i} className="block">{runs.length > 1 && <h3>{i ? `Branch: ${nm(r[0])} to ${nm(r.at(-1)!)}` : `${nm(r[0])} to ${nm(r.at(-1)!)}`}</h3>}
        <ol className="stops" style={{ '--c': onCanvas(line.color, dark) } as React.CSSProperties}>{r.map((id, k) => { const others = router.linesAt(id).filter((x) => x !== line.id).map((x) => net.lines.find((l) => l.id === x)!); const st = net.stations.find((s) => s.id === id); return <li key={`${id}${k}`} className={st?.status !== 'open' ? 'shut' : undefined}><button type="button" onClick={() => onStation(id)}><span>{nm(id)}{st?.status !== 'open' && <small> not open</small>}</span><span className="mini">{others.slice(0, 6).map((l) => <LineBadge key={l.id} line={l} lang={lang} />)}</span></button></li>; })}</ol></section>)}
    </>
  );
}
const ACCESS = { yes: ['Step-free', 'You can reach the platforms without stairs.'], limited: ['Partly step-free', 'Some platforms or entrances have stairs, or need staff help.'], no: ['Not step-free', 'There are stairs on the way to the platforms.'], unknown: ['Step-free access not known', 'The source does not say. Ask the operator before you travel.'] } as const;
/** The next stations served from here, grouped by where the trains end up. */
function FirstLast({ net, id, lang, timetable }: { net: NetworkDoc; id: string; lang: string; timetable: Timetable }) {
  const nm = (x: string) => pickName(net.stations.find((q) => q.id === x)!.names, lang), rows = timetable.from(id).filter((r) => net.stations.some((s) => s.id === r.to)).map((r) => {
    const l = net.lines.find((x) => x.id === r.line), runs = net.services.filter((v) => v.lineId === r.line && v.stations.some((s, i) => s === id && v.stations[i + 1] === r.to)), ends = [...new Set(runs.filter((v) => v.stations[0] !== v.stations.at(-1)).map((v) => nm(v.stations.at(-1)!)))];
    return { ...r, l, title: ends.length ? `Towards ${ends.slice(0, 2).join(' or ')}` : `Towards ${nm(r.to)}` };
  }).filter((r) => r.l).sort((a, b) => byRef(a.l!, b.l!) || a.title.localeCompare(b.title));
  if (!rows.length) return null;
  return <section className="block"><h3>First and last trains</h3>{rows.map((r) => <div key={r.line + r.to} className="fl"><p><LineBadge line={r.l!} lang={lang} />{r.title}</p><dl>{DAYS.map((d, i) => <div key={d}><dt>{DAY_LABEL[d]}</dt><dd>{spanText(r.spans[i], r.pauses?.[i])}</dd></div>)}</dl></div>)}<TimetableNote timetable={timetable} source={timetable.doc.lines[rows[0].line].source} /></section>;
}
function TimetableNote({ timetable, source }: { timetable: Timetable; source: number }) {
  const s = timetable.doc.sources[source], old = s.until && s.until < new Date().toISOString().slice(0, 10);
  return <p className="hint">From <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a>{old ? `, valid until ${date(s.until)}. A newer one may differ` : `, retrieved ${date(s.retrieved)}`}. Holidays and works can change it.</p>;
}
export function StationPanel({ net, id, lang, router, timetable, onLine, onStation, onBack, backText, actions }: { net: NetworkDoc; id: string; lang: string; router: Router; timetable?: Timetable; onLine(id: string): void; onStation(id: string): void; onBack(): void; backText: string; actions: React.ReactNode }) {
  const s = net.stations.find((x) => x.id === id);
  if (!s) return <><button type="button" className="back" onClick={onBack}><Icon name="back" />{backText}</button><div className="problem"><h2>This station is no longer in the network</h2><p>The link may be old. Search for the station by name.</p></div></>;
  const name = pickName(s.names, lang), second = secondName(s.names, name), en = lang !== 'en' && s.names.en && s.names.en !== name ? s.names.en : null, a = ACCESS[s.wheelchair], nm = (x: string) => pickName(net.stations.find((q) => q.id === x)!.names, lang);
  const lines = router.linesAt(id).map((l) => net.lines.find((x) => x.id === l)!).sort(byRef), walks = net.transfers.filter((t) => t.from === id || t.to === id).map((t) => ({ t, o: t.from === id ? t.to : t.from }));
  const dirs = (l: Line) => [...new Set(net.services.filter((v) => v.lineId === l.id && v.stations.includes(id) && v.stations.at(-1) !== id && v.stations[0] !== v.stations.at(-1)).map((v) => nm(v.stations.at(-1)!)))];
  const free = s.entrances.filter((e) => e.wheelchair === 'yes').length;
  return (
    <>
      <button type="button" className="back" onClick={onBack}><Icon name="back" />{backText}</button>
      <h2 className="title big">{name}</h2>
      {(second || en) && <p className="alt" lang="und">{[second, en].filter(Boolean).join(', ')}{s.code ? ` (${s.code})` : ''}</p>}
      {s.status !== 'open' && <p className="flag">{s.status === 'construction' ? 'Under construction' : s.status === 'planned' ? 'Planned' : 'Closed'}{s.opened && s.status !== 'closed' ? `, expected ${date(s.opened)}` : ''}. Routes do not use this station.</p>}
      <div className="row">{actions}<ShareButton /></div>
      {lines.length > 0 && <section className="block"><h3>Lines</h3><ul className="lines">{lines.map((l) => <li key={l.id}><button type="button" onClick={() => onLine(l.id)}><LineMark line={l} /><span className="line-text"><span>{lineName(l, lang)}</span><small>{dirs(l).length ? `Towards ${dirs(l).slice(0, 4).join(', ')}` : 'Circular line'}</small></span></button></li>)}</ul></section>}
      {timetable && <FirstLast net={net} id={id} lang={lang} timetable={timetable} />}
      {walks.length > 0 && <section className="block"><h3>Change on foot</h3><ul className="plain">{walks.map(({ t, o }) => <li key={o}><button className="link" onClick={() => onStation(o)}>{nm(o)}</button> <span className="mini">{router.linesAt(o).slice(0, 5).map((l) => <LineBadge key={l} line={net.lines.find((x) => x.id === l)!} lang={lang} />)}</span><small>{t.basis === 'estimated' ? 'about ' : ''}{duration(t.seconds)}{t.kind === 'street' ? ', at street level' : ''}{t.evidence === 'inferred' ? ', link suggested by Nox Metro' : ''}</small></li>)}</ul></section>}
      <section className="block"><h3>{a[0]}</h3><p>{a[1]}{s.accessibilitySource === 'osm' ? ' Mapped by OpenStreetMap contributors.' : s.accessibilitySource ? ` Source: ${s.accessibilitySource}.` : ''}</p>
        {s.entrances.length > 0 && <details className="fold"><summary>{plural(s.entrances.length, 'entrance')}{free ? <small>{free} step-free</small> : null}</summary><ul className="plain">{s.entrances.map((e, i) => <li key={i}><a href={`https://www.openstreetmap.org/?mlat=${e.coord[1]}&mlon=${e.coord[0]}#map=19/${e.coord[1]}/${e.coord[0]}`} target="_blank" rel="noopener noreferrer">{[e.ref && `Entrance ${e.ref}`, e.name].filter(Boolean).join(', ') || `Entrance ${i + 1}`}</a>{e.wheelchair && <small>{e.wheelchair === 'yes' ? 'step-free' : e.wheelchair === 'limited' ? 'partly step-free' : 'stairs'}</small>}</li>)}</ul></details>}
      </section>
      <section className="block"><h3>Good to know</h3><dl className="facts">
        {s.openingHours && <div><dt>Hours</dt><dd>{s.openingHours}</dd></div>}
        {s.opened && s.status === 'open' && <div><dt>Opened</dt><dd>{date(s.opened)}</dd></div>}
        {s.address && <div><dt>Address</dt><dd>{s.address}</dd></div>}
        <div><dt>Location</dt><dd><a href={osmLink(s)} target="_blank" rel="noopener noreferrer">{s.coord[1].toFixed(5)}, {s.coord[0].toFixed(5)}</a></dd></div>
        {s.website && <div><dt>Website</dt><dd><a href={s.website} target="_blank" rel="noopener noreferrer">{s.website.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}</a></dd></div>}
      </dl></section>
    </>
  );
}
