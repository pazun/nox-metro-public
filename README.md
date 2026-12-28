<img src="docs/brand/NoxTransitLogo.jpg" alt="Nox Transit logo" width="112">

# Nox Metro

**Live website: [https://metro.noxtransit.com](https://metro.noxtransit.com)**

A worldwide metro atlas and journey planner by Nox Transit. It draws every network in one visual style, plans routes on it, and has an editor for building and correcting maps.

## Public source preview

This is a separate source release, not the full production database. The included OSM/Wikidata demonstration dataset contains **31 networks in 17 countries**, 78 open lines, 989 open stations and 168 interchanges. All running times in the bundled data are estimates. No operator timetable extracts or unresolved third-party datasets are included. See [publication scope and data policy](docs/PUBLICATION.md), [dataset licensing](data/LICENSE.md), and [generated coverage](docs/COVERAGE.md).

The live website remains independent of this preview.

## Start

Node 22.13 or newer is the only requirement. No API keys are needed.

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

Open http://localhost:8787. The first start fills a local SQLite database from `data/`.

To use the editor at http://localhost:8787/admin, create an account first:

```bash
npm run admin:create
```

For development with live reload, run `npm run dev` and open http://localhost:5173. Optional settings are in [.env.example](.env.example).

## What it does

- City search by name, country or station, in local scripts, English and transliteration
- Diagrams and a street map, with the same route on both
- Fastest route and route with the fewest changes, with stops, walks, train direction and branches
- Leave at a chosen day and time, with first and last trains, where the operator publishes an open timetable
- Step-free option that tells you which stations are unknown
- Links to a city, station, line or journey
- Phone layout with a movable panel, dark theme, keyboard control, text itinerary
- A data quality page for editors, with the problems, evidence and source dates of each network
- Editor: draw or import networks (CSV, GTFS, JSON), shape the diagram, validate, preview, publish, compare and restore versions, review imports and dataset updates before applying them, export JSON, SVG and PNG

## Documentation

| | |
| --- | --- |
| [Editor guide](docs/EDITOR.md) | Create a city, import, publish |
| [Data](docs/DATA-SOURCES.md) | Scope, classification, sources, refresh, limits |
| [Coverage](docs/COVERAGE.md) | Included sample networks only |
| [Routing](docs/ROUTING.md) | Routing rules and limits |
| [Release audit](RELEASE-AUDIT.md) | What is included in this public preview |
| [Architecture](docs/ARCHITECTURE.md), [data model](docs/DATA-MODEL.md) | How it is built |
| [Deployment](docs/DEPLOYMENT.md) | Docker or systemd, backups, recovery, going back |
| [Contributing](CONTRIBUTING.md), [roadmap](docs/ROADMAP.md) | Working on it, and what is missing |

## Commands

| Command | |
| --- | --- |
| `npm run check` | Types, lint, unit tests, data validation, build |
| `npm run e2e` | Browser tests against the production build, with a throwaway database |
| `npm run data:refresh -- --reviewed-sources` | Explicitly regenerate a sample after reviewing source rights (see publication scope) |
| `npm run data:coverage` | Rewrite `docs/COVERAGE.md` |
| `npm run db:backup` | Copy the live database into `var/backups/` while the server runs |
| `npm run db:restore -- <file> --yes` | Put a copy back in place of the live database |
| `npm run release` | Build `build/`, the folder a server runs |
| `npm run db:reset` | Delete the local database, including drafts and accounts |

## Before you put it online

The [deployment guide](docs/DEPLOYMENT.md) covers Docker, systemd, backups and going back. Run it behind a proxy that terminates HTTPS, set `NOX_TRUST_PROXY=1` and `NOX_PUBLIC_URL`, run `npm run db:backup` regularly and keep the copies private (they hold account data), and create the editor account with a strong password. The planner does not know about closures or delays, so do not present it as an operator's service.

## Licences

The code is under the [MIT licence](LICENSE). The Nox Transit name and logo/brand assets remain reserved; see [brand notice](BRAND-NOTICE.md). The dataset is derived from OpenStreetMap and is under the ODbL: see [data/LICENSE.md](data/LICENSE.md). The street map comes from OpenFreeMap with OpenMapTiles and OpenStreetMap data. The typefaces are Sofia Sans and Sofia Sans Semi Condensed (SIL Open Font License 1.1).

Nox Metro is independent and not affiliated with any transport operator. The Nox Transit logo belongs to Nox Transit and is not covered by the MIT licence. Line names and colours identify the services of their operators.
