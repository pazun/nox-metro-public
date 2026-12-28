import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'wouter';
import { Router } from '@core/routing.ts';
import { Timetable } from '@core/timetable.ts';
import type { Bundle, Mode } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { ApiError, useCatalog, useNetwork, useTimetable } from '../lib/api.ts';
import { labelLanguages, MODE, secondName } from '../lib/format.ts';
import { useDark, useIsMobile, usePrefs } from '../lib/prefs.ts';
import { DiagramMap, type MapProps } from '../map/DiagramMap.tsx';
import { BottomSheet, sheetInset, type Snap } from '../ui/BottomSheet.tsx';
import { Icon, IconButton, LineBadge, Mark, Problem, Segmented, Settings, ShareButton, Strip, useDismiss } from '../ui/bits.tsx';
import { CityList } from '../ui/CityList.tsx';
import { Itinerary, JourneyOptions, PlanProblem } from '../ui/Itinerary.tsx';
import { LinePanel, NetworkPanel, StationPanel } from '../ui/panels.tsx';
import { StationField, useStationRows } from '../ui/StationField.tsx';
import { WhenField } from '../ui/WhenField.tsx';
import { readWhen } from '../lib/when.ts';

const GeoMap = lazy(() => import('../map/GeoMap.tsx'));

export function CityPage({ id }: { id: string }) {
  const { data, error, retry } = useNetwork(id);
  return <CityView id={id} data={data} error={error} retry={retry} />;
}
/** The passenger view of any bundle. The editor passes an unpublished draft and sets `preview`. */
export function CityView({ id, data, error = null, retry, preview }: { id: string; data: Bundle | null; error?: Error | null; retry?(): void; preview?: boolean }) {
  const catalog = useCatalog(), [params, setParams] = useSearchParams(), prefs = usePrefs(), { lang, stepFree } = prefs, dark = useDark(), mobile = useIsMobile();
  const [switcher, setSwitcher] = useState(false), [snap, setSnap] = useState<Snap>('peek'), [searching, setSearching] = useState(false), swRef = useDismiss(switcher, () => setSwitcher(false));
  const from = params.get('from'), to = params.get('to'), station = params.get('station'), lineId = params.get('line'), geo = params.get('view') === 'map', pickIdx = Number(params.get('route') ?? 0), no = params.get('without'), at = params.get('at');
  const set = useCallback((patch: Record<string, string | null>, push = false) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: !push }), [setParams]);
  const net = data?.network ?? null, { visit } = prefs;
  useEffect(() => { if (net && !preview) visit(net.id); }, [net, visit, preview]);
  const city = net ? pickName(net.city, lang) : '';
  const times = useTimetable(preview ? null : id).data, timetable = useMemo(() => (times ? new Timetable(times) : undefined), [times]);
  const router = useMemo(() => (net ? new Router(net, timetable) : null), [net, timetable]), rows = useStationRows(net, lang);
  const without = useMemo(() => (no ? (no.split(',') as Mode[]) : []), [no]);
  // "Now" moves on with the clock, one minute at a time.
  const [tick, setTick] = useState(0); useEffect(() => { if (at !== 'now') return; const t = setInterval(() => setTick((x) => x + 1), 60_000); return () => clearInterval(t); }, [at]);
  const when = useMemo(() => { void tick; return timetable ? readWhen(at, timetable.doc.timezone) : undefined; }, [timetable, at, tick]);
  const plan = useMemo(() => (router && from && to ? router.plan(from, to, { stepFree, excludeModes: without, when }) : null), [router, from, to, stepFree, without, when]);
  const idx = plan ? Math.min(pickIdx, Math.max(0, plan.journeys.length - 1)) : 0, journey = plan?.journeys[idx] ?? null;
  const known = useCallback((s: string | null) => (s && net?.stations.some((x) => x.id === s) ? s : null), [net]), line = net?.lines.find((l) => l.id === lineId) ?? null;
  const nameOf = useCallback((s: string) => { const x = net?.stations.find((q) => q.id === s); return x ? pickName(x.names, lang) : ''; }, [net, lang]);
  useEffect(() => { if (preview) return; document.title = !city ? 'Nox Metro' : from && to && nameOf(from) && nameOf(to) ? `${nameOf(from)} to ${nameOf(to)}, ${city} | Nox Metro` : station && nameOf(station) ? `${nameOf(station)}, ${city} | Nox Metro` : `${city} metro map | Nox Metro`; }, [city, from, to, station, nameOf, preview]);
  // The sheet opens far enough to show what the last action produced.
  useEffect(() => { if (journey || plan?.error || lineId) setSnap((s) => (s === 'peek' ? 'half' : s)); }, [journey, plan?.error, lineId]);

  const onStation = useCallback((s: string | null) => set({ station: s }), [set]), usable = (s: string) => !!rows.find((r) => r.id === s)?.open;
  const setEnd = (which: 'from' | 'to', s: string | null) => { set({ [which]: s, station: null, route: null, line: s ? null : lineId, ...(s && s === (which === 'from' ? to : from) && { [which === 'from' ? 'to' : 'from']: which === 'from' ? from : to }) }, !!s); };
  const insets = useMemo(() => ({ top: mobile ? 56 : 0, right: 0, left: 0, bottom: mobile ? sheetInset(snap) : 0 }), [mobile, snap]);

  if (error && !data) return <main className="center">{error instanceof ApiError && error.status === 404 ? <Problem title="This city is not in the atlas" text="The address may be misspelled, or the network has been taken off the site." action={<Link className="btn primary" href="/">Choose a city</Link>} /> : <Problem title="The map did not load" text={error.message} action={<button className="btn primary" onClick={retry}>Try again</button>} />}</main>;

  const popover = net && station && known(station) ? <div className="pop">
    <strong>{nameOf(station)}</strong><span className="mini">{router!.linesAt(station).slice(0, 8).map((l) => <LineBadge key={l} line={net.lines.find((x) => x.id === l)!} lang={lang} />)}</span>
    {usable(station) ? <span className="pop-go"><button type="button" className="btn primary" onClick={() => setEnd('from', station)}>From here</button><button type="button" className="btn primary" onClick={() => setEnd('to', station)}>To here</button></span> : <small>Not in service, so routes skip it.</small>}
  </div> : null;
  const map: MapProps | null = net && { net, lang, dark, insets, journey, line: journey ? null : line?.id ?? null, from: known(from), to: known(to), selected: known(station), onStation, popover };
  const modes = net ? (Object.keys(MODE) as Mode[]).filter((m) => net.lines.some((l) => l.status === 'open' && l.mode === m)) : [];
  const entry = catalog.data?.find((e) => e.id === id);

  const header = preview ? null : (
    <header className="bar">
      <Link href="/" className="logo" aria-label="Nox Metro, all cities"><Mark /></Link>
      <button type="button" className="city-btn" aria-expanded={switcher} onClick={() => setSwitcher(!switcher)}><span>{city || entry?.city.en || 'Loading'}</span><Icon name="down" /></button>
      {net && <IconButton icon="star" label={prefs.favourites.includes(id) ? 'Remove from favourites' : 'Add to favourites'} pressed={prefs.favourites.includes(id)} onClick={() => prefs.toggleFavourite(id)} />}
      <Settings langs={net ? labelLanguages(net) : []} />
    </header>
  );
  const planner = net && (
    <div className="planner">
      <div className="ends">
        <StationField rows={rows} value={known(from)} onChange={(s) => setEnd('from', s)} label="From" letter="A" onSearch={setSearching} />
        <StationField rows={rows} value={known(to)} onChange={(s) => setEnd('to', s)} label="To" letter="B" onSearch={setSearching} />
        <IconButton icon="swap" label="Swap start and destination" disabled={!from && !to} onClick={() => set({ from: to, to: from, route: null })} />
      </div>
      {(from || to) && timetable && <WhenField value={at} timezone={timetable.doc.timezone} onChange={(v) => set({ at: v, route: null })} />}
      {(from || to) && <div className="opts">
        <label className="tick"><input type="checkbox" checked={stepFree} onChange={(e) => prefs.setStepFree(e.target.checked)} />Avoid stations with stairs</label>
        {modes.length > 1 && modes.map((m) => <label key={m} className="tick"><input type="checkbox" checked={!without.includes(m)} disabled={!without.includes(m) && without.length === modes.length - 1} onChange={(e) => set({ without: (e.target.checked ? without.filter((x) => x !== m) : [...without, m]).join(',') || null, route: null })} />{MODE[m]}</label>)}
      </div>}
    </div>
  );
  const body = !net || !router ? <div className="skeleton" aria-busy="true"><i /><i /><i /><i /></div>
    : station ? <StationPanel net={net} id={station} lang={lang} router={router} timetable={timetable} onLine={(l) => set({ line: l, station: null, from: null, to: null })} onStation={(s) => onStation(s)} onBack={() => onStation(null)} backText={journey ? 'Back to route' : line ? 'Back to line' : 'All lines'} actions={usable(station) && mobile ? null : usable(station) && <><button type="button" className="btn" onClick={() => setEnd('from', station)}>From here</button><button type="button" className="btn" onClick={() => setEnd('to', station)}>To here</button></>} />
    : plan ? (plan.error ? <PlanProblem net={net} plan={plan} lang={lang} stepFree={stepFree} onRelax={() => prefs.setStepFree(false)} onAnyTime={() => set({ at: null })} /> : <>
      <JourneyOptions net={net} journeys={plan.journeys} index={idx} onPick={(i) => set({ route: i ? String(i) : null })} />
      <Itinerary key={idx + (from ?? '') + (to ?? '')} net={net} journey={journey!} lang={lang} when={when} timetable={timetable} onStation={onStation} /><div className="row"><ShareButton label="Share this route" /></div></>)
    : line ? <LinePanel net={net} line={line} lang={lang} router={router} timetable={timetable} onStation={onStation} onBack={() => set({ line: null })} />
    : <>{(from || to) ? <p className="hint">{from ? 'Now choose where you are going, by name or on the map.' : 'Now choose where you start, by name or on the map.'}</p> : null}<NetworkPanel net={net} lang={lang} onLine={(l) => set({ line: l })} onStation={onStation} /></>;
  const heading = net && !mobile && !station && !line && !plan && <div className="city-head"><h1>{city}</h1><p>{[secondName(net.city, city), net.names.en ?? net.names.local].filter((x, i, a) => x && x !== city && a.indexOf(x) === i).join(', ')}</p><Strip colors={entry?.colors ?? []} /></div>;
  const sw = switcher && <div className="switcher" ref={swRef} role="dialog" aria-label="Choose a city" onClick={(e) => { if ((e.target as Element).closest('a')) setSwitcher(false); }}><CityList entries={catalog.data ?? []} autoFocus={!mobile} /></div>;

  return (
    <div className={`app${mobile ? ' mobile' : ''}${preview ? ' preview' : ''}`}>
      {!mobile && <aside className="pane">{header}{sw}<div className="pane-scroll"><h1 className="sr">{city} metro</h1>{heading}{planner}{body}</div></aside>}
      <main className="stage">
        {mobile && !preview && <div className="float-bar">{header}{sw}</div>}
        {map && data && (geo ? <Suspense fallback={<div className="map-note">Loading the street map…</div>}><GeoMap {...map} geometry={data.geometry} /></Suspense> : data.layout.nodes.length ? <DiagramMap key={id} {...map} layout={data.layout} /> : <div className="map-note solid">This network has no diagram yet. Switch to the street map.</div>)}
        {!net && <div className="map-wait" aria-hidden="true" />}
        {net && <div className="view-switch" data-map-ui><Segmented label="Map type" value={geo ? 'map' : 'diagram'} onChange={(v) => set({ view: v === 'map' ? 'map' : null })} options={[['diagram', 'Diagram'], ['map', 'Street map']]} /></div>}
      </main>
      {/* Fully open while searching, so that the suggestions stay above the on-screen keyboard. */}
      {mobile && <BottomSheet snap={searching ? 'full' : snap} onSnap={(s) => { setSnap(s); if (searching) (document.activeElement as HTMLElement | null)?.blur(); }} head={planner}>{body}</BottomSheet>}
    </div>
  );
}
