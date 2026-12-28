import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useCatalog } from '../lib/api.ts';
import { useDark, useIsMobile } from '../lib/prefs.ts';
import { Brand, Problem, Settings } from '../ui/bits.tsx';
import { CityList } from '../ui/CityList.tsx';

const WorldMap = lazy(() => import('../map/WorldMap.tsx'));
export function HomePage() {
  const { data, error, retry } = useCatalog(), [, go] = useLocation(), dark = useDark(), mobile = useIsMobile(), [hover, setHover] = useState<string | null>(null), [world, setWorld] = useState(false);
  useEffect(() => { document.title = 'Nox Metro: metro maps of the world'; }, []);
  const sum = useMemo(() => data && { n: data.length, c: new Set(data.map((e) => e.country)).size, s: data.reduce((a, e) => a + e.counts.stations, 0) }, [data]);
  const showMap = !mobile || world;
  return (
    <div className={`app home${mobile ? ' mobile' : ''}`}>
      {(!mobile || !world) && <aside className="pane wide">
        <header className="bar"><Link href="/" className="logo word"><Brand /></Link><nav><Link href="/coverage">Coverage</Link><Link href="/about">About</Link></nav><Settings /></header>
        <div className="pane-scroll">
          <div className="city-head"><h1>Where are you riding?</h1><p>Public source demo · <a href="https://metro.noxtransit.com/">Full live atlas</a></p>{sum && <p>{sum.n} networks in {sum.c} countries, {sum.s.toLocaleString('en')} stations.</p>}</div>
          {mobile && <button type="button" className="btn" onClick={() => setWorld(true)}>Choose on the world map</button>}
          {error && !data ? <Problem title="The city list did not load" text={error.message} action={<button className="btn primary" onClick={retry}>Try again</button>} /> : data ? <CityList entries={data} onHover={setHover} autoFocus={!mobile} /> : <div className="skeleton" aria-busy="true"><i /><i /><i /><i /></div>}
        </div>
      </aside>}
      {showMap && <main className="stage">{data && <Suspense fallback={<div className="map-wait" />}><WorldMap entries={data} dark={dark} hover={hover} onPick={(id) => go(`/${id}`)} /></Suspense>}{mobile && <button type="button" className="btn primary map-back" onClick={() => setWorld(false)}>Back to the list</button>}</main>}
    </div>
  );
}
