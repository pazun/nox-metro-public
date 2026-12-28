# Routing

`src/core/routing.ts` runs in the browser and in tests. It has no network access.

## Graph

A rider is attached to a **service** (one directed list of stops), not just to a line. That keeps branches, short workings, one-way loops and express trains correct: a train only goes where its service goes. Services on lines or at stations that are not open are ignored; trains pass closed stations without stopping. On a circular line the last stop leads on to the next round, so nobody is told to change where the data happens to start.

Total time is the sum of:

- waiting: half the usual gap between trains, at most 15 minutes. Where the timetable shows much rarer trains on a branch, the branch's own gap counts (at most 30 minutes). When several lines make the same stops on a trip, their frequencies are combined, and the itinerary names all of them
- riding: seconds per section
- changing lines inside a station: `interchangeSec`
- walking between stations: `transfers`

The search is Dijkstra's algorithm, run with different penalties per change (1 s, 240 s, 7200 s) and once without each line of the fastest route. The distinct, competitive results become the options "fastest", "fewest changes" and "least walking".

"Avoid stations with stairs" excludes boarding, changing and alighting at stations known not to be step-free. Stations with unknown access stay in and are named in the result.

## Where times come from

Each segment has a `basis`: `published` (timetable), `manual` (typed in the editor) or `estimated`. The itinerary says when any part is estimated.

Estimates accelerate, cruise, brake and add dwell time (`src/core/estimate.ts`). Speeds are fitted to the published times in the dataset, giving every city the same weight. If OpenStreetMap states a plausible total duration for a route, the estimates on it are scaled to that.

This edition has estimated running times only. It does not contain operator timetable extracts or the historical production audit benchmarks. If you obtain a timetable from a publisher, check redistribution and attribution rights before importing or distributing it.

## When you travel

The planner supports optional licensed timetable files (`data/timetables/<id>.json`) for sample-day departure times. No such files ship with this preview. The route estimates are illustrative and must not be relied on as current schedules or disruption advice.
