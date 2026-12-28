# Data model, schema version 1

`src/core/schema.ts` is the definition (Zod). A city is a **bundle** of three documents, stored apart so that each can change alone:

| Document | Folder | Holds |
| --- | --- | --- |
| `NetworkDoc` | `data/networks/` | Lines, stations, services, times, transfers, sources, coverage |
| `GeometryDoc` | `data/geometry/` | Track shapes by `line\|from\|to` (from < to), as precision-5 polylines |
| `LayoutDoc` | `data/layouts/` | Diagram nodes, edges with bends, pinned labels |

`data/catalog.json` is a generated index for the city list. `data/catalog/` holds the reviewed inputs.

## NetworkDoc

- **Names**: `local` is the name on the signs. Other keys are language codes (`en`, `ru`, `zh-Hans`). `latin` is a transliteration.
- **Line**: `ref` (public code), `names`, `mode`, `status`, `color`, `style`, `headwaySec`. `colorAssigned` marks a colour chosen by Nox Metro because the source has none. `check` says how the line was checked: `level`, `source`, `date` and `note`.
- **Station**: `names`, `altNames`, `coord` as `[longitude, latitude]`, `status`, `opened`, `wheelchair` (`yes`, `limited`, `no`, `unknown`), `entrances`, `interchangeSec`. `coordBasis: "estimated"` marks an unconfirmed position.
- **Service**: one direction of one stopping pattern. A two-way line has at least two services. A branch is another service. A loop starts and ends at the same station.
- **Segment**: `seconds` between consecutive calls, with `basis` and `source`. `headwaySec` is the time between trains on this section where it differs from the line. If one direction is missing, the other is used.
- **Transfer**: a walk between two stations, `in-station` or `street`, with `evidence` (`mapped`, `inferred`, `manual`).
- **Source**: title, link, licence and retrieval date. `source` fields elsewhere refer to its `id`.
- **Notice**: a long closure or change, with source, `until` and the day it was checked.
- **Coverage**: `status` (`official`, `cross-checked`, `automatic`, `incomplete`), the checks behind it, and known gaps.

## LayoutDoc

A node may stand for several stations that form one interchange. An edge lists the lines drawn side by side and its bends in `points`. `manual` edges keep their bends when a station moves. `pinned` nodes and labels survive "Arrange automatically" when you choose to keep them. `origin` is `generated` or `refined`.

## TimetableDoc

`data/timetables/<id>.json`, only where the operator publishes an open timetable. All times are minutes after midnight in the network's time zone; a last train after midnight counts on, so 1475 is 00:35. Arrays of three stand for weekday, Saturday and Sunday, with the sampled days in `dates`.

- `sources`: title, address, licence, day of download, and the last day the file covers
- `lines.<id>.perHour`: trains per hour and direction, 24 numbers for each kind of day
- `lines.<id>.sections`: `from`, `to`, `spans` with the first and last departure for each kind of day (`null` when no train runs), and `pauses`, breaks of more than 100 minutes

`checkTimetable` refuses sections that the network does not have, impossible hours and missing licences.

## Changing the schema

Add optional fields freely. For a breaking change, raise `SCHEMA_VERSION`, add a step to `migrate()`, and rebuild `data/`. Files with a newer version are refused with a clear message.
