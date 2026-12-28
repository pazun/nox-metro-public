# Data: scope, sources and refresh

## What is included

This source preview is limited to 31 OSM/Wikidata example networks; the worldwide production dataset, operator-feed and article-audit records, and timetables are excluded. The remaining pipeline documentation describes the underlying capability, not a claim that such data is bundled. See [publication scope](PUBLICATION.md).

The atlas starts from the public index of the OpenStreetMap subway validator, which lists rapid-transit networks worldwide, and compares it with Wikipedia's list of metro systems. The reviewed result is `data/catalog/systems.json`: one entry per network, with the index names and Wikipedia rows that belong to it.

Lines are classified one by one:

| `mode` | Rule |
| --- | --- |
| `metro` | Passengers inside one urban area, own track without level crossings or street traffic, frequent all day. This follows the UITP definition. |
| `light_rail` | Some street running or level crossings, but stations and mostly separate track |
| `commuter` | Reaches beyond the city or shares main-line track. Included where it works as part of the metro, for example the S-Bahn in Berlin and the RER in Paris. |
| `monorail`, `people_mover` | By technology |

Trams, funiculars and main-line trains are left out. The class comes from OpenStreetMap; `lines.<id>.mode` in `systems.json` overrides it.

Stations and lines are `open`, `construction`, `planned` or `closed`. Only open ones take part in routing.

## Pipeline

| Step | Script | Result |
| --- | --- | --- |
| 1 | `scripts/pipeline/01-fetch-osm.ts` | Validator output and OpenStreetMap elements (Overpass) |
| 2 | `02-fetch-reference.ts`, `02b-fetch-labels.ts` | Wikipedia counts, Wikidata names and dates, unopened stations |
| 3 | `03-normalize.ts` | Networks and track geometry, transfers, coverage checks |
| 3b | `03b-patterns.ts` | Stopping patterns from operators' timetables: expresses that run, and none that do not |
| 4 | `02c-fetch-neighbours.ts`, `04c-independent.ts` | Comparison with neighbouring stations in Wikidata |
| 4 | `04a-fetch-feeds.ts`, `04b-compare.ts` | Operators' files, and the line-by-line comparison with them |
| 4 | `04-published-times.ts` | Running times and headways from the same files |
| 4 | `02d-fetch-line-articles.ts`, `04e-articles.ts` | Comparison with the station table and colour in each line's Wikipedia article |
| 4 | `04d-timetables.ts` | First and last trains, trains per hour, breaks: `data/timetables/` |
| 5 | `05-layout.ts` | Schematic diagrams, only for networks that are new or changed. `--deep <id>...` searches longer. |
| 6 | `06-assemble.ts` | Validated files in `data/` |

Raw downloads stay in `.cache/`, which git ignores. Cached files are reused until they expire, so an interrupted run can simply be started again.

```bash
npm run data:refresh -- --reviewed-sources
```

Add `-- --refresh` to download everything again, or `-- --no-times` to skip the timetable feeds. A full run with a warm cache takes a few minutes; a first download takes much longer because Overpass limits the request rate. The pipeline identifies itself with a generic user agent and runs at most three Overpass requests at a time.

Line colours come from OpenStreetMap. Where it only says something like `blue`, the exact shade comes from the operator's file or the line's article, and where both of those agree against it, they win. Other disagreements are printed by step 6 and left as they are.

`data/catalog/corrections.json` holds corrections to the source data, `line-times.json` holds end-to-end times stated by operators, and `notices.json` holds long closures. Each names its source and the day it was checked, and is applied on every refresh. `npx tsx scripts/check-transfers.ts` compares interchanges with the ones operators declare, and `npx tsx scripts/check-planners.ts` compares journeys with official planners.

Use the pipeline only in a separately reviewed working directory. Recheck redistribution rights for every new source, inspect the diff, and run tests before committing any data. Do not assume that being publicly downloadable means a dataset may be redistributed.

## Add a city

1. If the city is in the validator index, run `npx tsx scripts/pipeline/make-systems.ts` and review the new entry in `systems.json`. Then run `npm run data:refresh`.
2. If it is not, build or import it in the [editor](EDITOR.md) and export JSON. Networks made in the editor live in the database, not in `data/`.
3. For published times, add the feed's Mobility Database number to `data/catalog/gtfs-feeds.json` with the GTFS route types that count (`1` is metro), and run step 4 with the network id.

## How the data is checked

- The subway validator must accept the topology of the source.
- Every expected line must be present.
- The station count must be within 12% of Wikipedia's list.
- `npm run data:validate` checks each file, timetables included: references, duplicate ids, unreachable stations, transfers, geometry, layout and sample routes.
- For networks with a connected feed, step 4 looks up every official station and link. [COVERAGE.md](COVERAGE.md) lists what was not found.

None of these makes a network verified. Each line has its own level:

- `official`: the same stations in the same order as the operator's file, in both directions of travel, with nothing missing or extra on either side. The file must have been valid in the last 550 days.
- `cross-checked`: an independent source agrees. Either Wikidata lists the same neighbours for at least 85% of the links and contradicts at most 10%, or the station table in the line's Wikipedia article has the same stations in the same order.
- `automatic`: only the checks above.

A network has the level of its weakest line, and `incomplete` when something is known to be missing. **No level means that a person has compared the network with the operator's map**, except for the entries in `data/catalog/reviews.json`.

## Known limits

- All times in this sample are estimates. See [ROUTING.md](ROUTING.md).
- The data is a limited snapshot, not live arrivals or disruptions.
- Imported timetables, manual corrections and operator records require source-specific licensing review before distribution.
- Missing accessibility and map coverage details are explicitly labelled.
