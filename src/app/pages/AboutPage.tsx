import { useEffect } from 'react';
import { Link } from 'wouter';
import { PageBar } from './PageBar.tsx';

export function AboutPage() {
  useEffect(() => { document.title = 'About | Nox Metro'; }, []);
  return (
    <div className="page"><PageBar /><main className="wrap prose">
      <div className="brand-panel"><img src="/brand/nox-transit-banner.png" width="930" height="290" alt="Nox Transit" /></div>
      <h1>About Nox Metro</h1>
      <p className="lede">Nox Metro draws the world's metros in one style and plans journeys on them. This public source edition includes a curated demonstration dataset; the full live atlas is at <a href="https://metro.noxtransit.com/">metro.noxtransit.com</a>. It belongs to Nox Transit. It is an independent project and is not run by any transport operator.</p>
      <h2>What counts as a metro</h2>
      <p>A line is a metro when it carries passengers inside one urban area, runs on its own track without level crossings or street traffic, and runs often all day. That follows the definition used by UITP, the international association of public transport.</p>
      <ul><li><strong>Light rail</strong> shares some track with streets, or has level crossings.</li><li><strong>Suburban rail</strong> reaches beyond the city or shares main-line track. It appears where it works as part of the metro, such as the S-Bahn in Berlin or the RER in Paris.</li><li><strong>Monorails and people movers</strong> are marked as such.</li></ul>
      <p>Trams, funiculars and main-line trains are left out. Each line keeps its class, so you can leave suburban rail out of a route.</p>
      <h2>How routes are worked out</h2>
      <p>The planner follows the real stopping pattern of each service, so it knows about branches, circular lines and trains that skip stations. This bundled sample uses estimated running times, not operator timetables. The planner supports licensed timetable imports; these are not included here. The planner does not know about closures or delays today.</p>
      <h2>The diagrams</h2>
      <p>Each diagram is computed from the real geography and drawn on a grid of 45-degree angles. An editor can move stations and lines by hand afterwards; so far every published diagram is as computed. None is copied from an operator's official map.</p>
      <h2>Where the data comes from</h2>
      <ul>
        <li><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>, ODbL 1.0: lines, stations, entrances, track and most accessibility information. Network structure comes from the subway validator that Organic Maps publishes.</li>
        <li><a href="https://www.wikidata.org" target="_blank" rel="noopener noreferrer">Wikidata</a>, CC0: operators, opening dates and names in other languages.</li>
        <li>Street map: <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> with OpenMapTiles.</li>
      </ul>
      <p>Networks you export are a database derived from OpenStreetMap, so the ODbL applies to them: keep the attribution, and share changes to the data under the same licence.</p>
      <p>The <Link href="/coverage">coverage page</Link> shows what is checked, what is missing and how old each network is.</p>
    </main></div>
  );
}
