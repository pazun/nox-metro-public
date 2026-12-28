# Architecture

```
scripts/pipeline   downloads and converts source data      ->  data/ (committed)
server             Fastify API + SQLite, serves dist/       <-  data/ on start
src/core           schema, routing, layout, import, editor operations (no DOM)
src/app            passenger site (React)
src/editor         network editor (React, loaded on demand)
```

`src/core` is shared by the pipeline, server, browser and tests.

## Server

One Node process. It uses the SQLite built into Node, so nothing native is compiled. On start it applies `server/migrations/*.sql` in order and brings `data/` into the database, skipping unchanged networks by hash.

A network published from the editor belongs to the editor from then on: a data refresh stores the new dataset version as a revision that can be compared and restored, and never overwrites the edited one.

| Path | Access |
| --- | --- |
| `/api/catalog`, `/api/networks/:id`, `/api/search` | Public, read only, published revisions |
| `/api/timetables/:id` | Public, read only, from `data/timetables/`; `null` where the operator publishes none |
| `/api/health` | `200` when the database answers and holds networks, otherwise `503` |
| `/api/auth/*` | Sign in and out |
| `/api/admin/*` | Signed-in editors |

Passwords are stored as scrypt hashes and session tokens as SHA-256 hashes. The session cookie is HttpOnly and SameSite; every change also needs a token that only the editor page knows. Eight failed sign-ins lock further attempts for five minutes. Drafts have a version number, so two open windows cannot overwrite each other. Publishing runs the validator and refuses networks with errors. Changes are written to the `audit` table.

## Browser

Pages load the catalogue first and one city when it is opened. The street map (MapLibre) and the editor are separate chunks. Without WebGL the diagram still works. City, station, line, route and view are all in the address, so every state can be shared.

Diagram drawing: `buildScene` turns the network and layout into strokes and symbols, `placeLabels` finds label positions using the real letter widths of the font (`advances.ts`), and React renders SVG. Layout, validation and GTFS import in the editor run in a Web Worker.

## Diagram layout

`src/core/layout` places stations on a grid with 45 degree lines. It routes each stretch of track between junctions with a shortest-path search that charges for bends, crossings and distance from the real position, then moves junctions while the total cost falls. Several starting orders and scales are tried and the most readable result is kept.

## Street map tiles

[OpenFreeMap](https://openfreemap.org) serves the background without a key. To host tiles yourself, change the style address in `src/app/map/` to your own OpenMapTiles-compatible server. Visitors' browsers contact the tile server only when they open a street or world map.
