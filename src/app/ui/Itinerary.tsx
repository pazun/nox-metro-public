import { useState } from 'react';
import { onCanvas } from '@core/palette.ts';
import type { Journey, Leg, PlanResult, RideLeg, When } from '@core/routing.ts';
import { clock, type Timetable } from '@core/timetable.ts';
import type { NetworkDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { distance, duration, lineName, mins, plural } from '../lib/format.ts';
import { useDark } from '../lib/prefs.ts';
import { DAY_NAMES } from '../lib/when.ts';
import { Icon, LineBadge } from './bits.tsx';

const TAG = { fastest: 'Fastest', 'fewest-changes': 'Fewest changes', 'least-walking': 'Least walking' };
export const changesText = (n: number) => (n === 0 ? 'No changes' : plural(n, 'change'));
export function JourneyOptions({ net, journeys, index, onPick }: { net: NetworkDoc; journeys: Journey[]; index: number; onPick(i: number): void }) {
  const line = new Map(net.lines.map((l) => [l.id, l]));
  return (
    <div className="options" role="radiogroup" aria-label="Routes">{journeys.map((j, i) => (
      <button key={i} type="button" role="radio" aria-checked={i === index} className="option" onClick={() => onPick(i)}>
        <span className="option-time">{duration(j.seconds)}</span>
        <span className="option-lines">{j.legs.filter((l): l is RideLeg => l.kind === 'ride').map((l, k) => <LineBadge key={k} line={line.get(l.lineId)!} />)}</span>
        <span className="option-meta">{journeys.length > 1 && j.tags.length > 0 && <strong>{j.tags.map((t) => TAG[t]).join(', ').replace(/, (\w)/g, (_, c: string) => `, ${c.toLowerCase()}`)}. </strong>}{changesText(j.changes)}, {plural(j.stops, 'stop')}{j.walkSec >= 60 ? `, ${mins(j.walkSec)} min walk` : ''}</span>
      </button>))}
    </div>
  );
}
export function Itinerary({ net, journey, lang, onStation, when, timetable }: { net: NetworkDoc; journey: Journey; lang: string; onStation(id: string): void; when?: When; timetable?: Timetable }) {
  const st = new Map(net.stations.map((s) => [s.id, s])), nm = (id: string) => pickName(st.get(id)!.names, lang), list = (a: string[]) => a.map(nm).join(', ');
  let t = 0; const at: number[] = [];
  for (const l of journey.legs) { at.push(t); t += l.seconds + (l.kind === 'ride' ? l.waitSec : 0); }
  const feeds = net.sources.filter((s) => s.id.startsWith('gtfs')), needCheck = journey.accessBarriers.length > 0 || journey.accessUnknown.length > 0;
  return (
    <div className="itin-wrap">
      <ol className="itin">{journey.legs.map((l, i) => <LegRow key={i} net={net} leg={l} next={journey.legs[i + 1]} at={at[i]} end={at[i] + l.seconds + (l.kind === 'ride' ? l.waitSec : 0)} lang={lang} nm={nm} onStation={onStation} start={when?.minute} />)}
        <li className="itin-end"><span className="itin-t">{when ? clock(when.minute + t / 60) : `${mins(t)} min`}</span><span className="itin-strip end" /><span className="itin-c"><button className="link strong" onClick={() => onStation(journey.legs.at(-1)!.to)}>{nm(journey.legs.at(-1)!.to)}</button></span></li>
      </ol>
      <div className="notes">
        <p><strong>{journey.ridePublished ? 'Running times come from the timetable.' : 'Times are estimates.'}</strong> {journey.ridePublished ? `Source: ${feeds.map((f) => f.title.replace(': GTFS timetable', '')).join(', ')}.` : 'At least one part of this trip has no published running time, so it is worked out from track length.'} Waiting is half the usual gap between trains{net.lines.some((x) => x.headwayBasis === 'published') ? '' : ', which is an assumption here'}.{when ? ` Planned for ${DAY_NAMES[when.weekday]} ${clock(when.minute)}, with the trains per hour and the first and last trains of the published timetable. Exact departures, holidays and disruptions are not included.` : timetable ? ' Choose a day and time above to take first and last trains into account.' : ' No open timetable is available here, so check first and last trains with the operator.'}</p>
        {needCheck && <p>{journey.accessBarriers.length > 0 && <><strong>No step-free access:</strong> {list(journey.accessBarriers)}. </>}{journey.accessUnknown.length > 0 && <><strong>Step-free access not known:</strong> {list(journey.accessUnknown)}.</>}</p>}
        {!needCheck && <p><strong>Step-free access</strong> is mapped at every station where you board, change or get off.</p>}
      </div>
    </div>
  );
}
function LegRow({ net, leg, next, at, end, lang, nm, onStation, start }: { net: NetworkDoc; leg: Leg; next?: Leg; at: number; end: number; lang: string; nm(id: string): string; onStation(id: string): void; start?: number }) {
  const [open, set] = useState(false), dark = useDark(), t = start !== undefined ? clock(start + at / 60) : `${at ? mins(at) : 0} min`;
  if (leg.kind === 'walk') {
    const same = leg.from === leg.to;
    return <li className="itin-walk"><span className="itin-t">{t}</span><span className="itin-strip walk"><Icon name="walk" /></span><span className="itin-c"><span>{same ? 'Change trains here' : <>Walk to <button className="link" onClick={() => onStation(leg.to)}>{nm(leg.to)}</button></>}</span><small>About {duration(leg.seconds)}{!same && leg.meters ? `, ${distance(leg.meters)}` : ''}{leg.street ? ', at street level: you may need a new ticket' : ''}{leg.inferred ? '. Nox Metro suggests this link because the stations are close; check signs on site' : ''}</small></span></li>;
  }
  const line = net.lines.find((l) => l.id === leg.lineId)!, mids = leg.stations.slice(1, -1), color = onCanvas(line.color, dark);
  const dir = leg.loop ? `Trains running ${leg.loop}` : leg.towards.length ? `Trains towards ${leg.towards.slice(0, 3).map(nm).join(' or ')}` : 'All trains';
  return (
    <li className="itin-ride" style={{ '--c': color } as React.CSSProperties}>
      <span className="itin-t">{t}</span><span className="itin-strip" />
      <span className="itin-c">
        <button className="link strong" onClick={() => onStation(leg.from)}>{nm(leg.from)}</button>
        <span className="itin-line"><LineBadge line={line} />{line.ref.length <= 4 && lineName(line, lang) !== `Line ${line.ref}` && <span>{lineName(line, lang)}</span>}{leg.also.length > 0 && <span className="itin-also">or {leg.also.slice(0, 5).map((x) => <LineBadge key={x} line={net.lines.find((l) => l.id === x)!} />)}</span>}</span>
        <span>{dir}</span><small>{leg.firstTrain !== undefined ? `First train ${clock(leg.firstTrain)}, wait ${duration(leg.waitSec)}` : `Wait about ${duration(leg.waitSec)}`}</small>
        {leg.lastTrain !== undefined && start !== undefined && <small className={leg.lastTrain - ((start + at / 60) % 1440 + (leg.lastTrain >= 1440 && (start + at / 60) % 1440 < 300 ? 1440 : 0)) <= 45 ? 'last soon' : 'last'}>Last train {clock(leg.lastTrain)}</small>}
        {mids.length ? <button type="button" className="more" aria-expanded={open} onClick={() => set(!open)}><Icon name="down" />Ride {plural(leg.stations.length - 1, 'stop')}, {leg.estimated ? 'about ' : ''}{duration(leg.seconds)}</button> : <span className="ride-one">Ride 1 stop, {leg.estimated ? 'about ' : ''}{duration(leg.seconds)}</span>}
        {open && <ul className="mids">{mids.map((m) => <li key={m}><button className="link" onClick={() => onStation(m)}>{nm(m)}</button></li>)}</ul>}
        {next && <span className="alight"><button className="link strong" onClick={() => onStation(leg.to)}>{nm(leg.to)}</button><small className="itin-at">{start !== undefined ? clock(start + end / 60) : `${mins(end)} min`}</small></span>}
      </span>
    </li>
  );
}
export function PlanProblem({ net, plan, lang, stepFree, onRelax, onAnyTime }: { net: NetworkDoc; plan: PlanResult; lang: string; stepFree: boolean; onRelax(): void; onAnyTime(): void }) {
  const nm = (plan.stations ?? []).map((i) => net.stations.find((s) => s.id === i)).map((s) => (s ? pickName(s.names, lang) : 'That station')).join(' and ');
  const T: Record<string, [string, string]> = {
    'same-station': ['You are already there', 'Choose two different stations.'],
    'unknown-station': ['This link points to a station that is no longer in the network', 'Pick the station again.'],
    'not-open': [`${nm} is not open yet`, 'Journeys only use stations in service. Choose a station nearby.'],
    'no-service': [`No trains call at ${nm}`, 'The dataset lists the station but no service stopping there.'],
    disconnected: ['These stations are not connected by this network', net.notices?.length ? net.notices.map((n) => n.text).join(' ') : 'The lines do not meet, and no walking transfer is recorded between them. Another form of transport is needed.'],
    'no-trains-now': ['No trains for this trip at that time', plan.next !== undefined ? `The next one leaves at about ${clock(plan.next)}.` : 'The published timetable has no way to finish this trip within a day.'],
    'not-step-free': [nm ? `${nm} has no step-free access` : 'No step-free route found', 'Every route passes a station marked as not step-free.'],
  };
  const [title, text] = T[plan.error!];
  return <div className="problem" role="status"><h2>{title}</h2><p>{text}</p>{plan.error === 'not-step-free' && stepFree && <button className="btn" onClick={onRelax}>Show all routes</button>}{plan.error === 'no-trains-now' && <button className="btn" onClick={onAnyTime}>Show the route at midday</button>}</div>;
}
