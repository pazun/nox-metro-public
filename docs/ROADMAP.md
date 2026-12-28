# Roadmap

## Maintenance

- **Monthly**: review licensing and scope before a source-data refresh; read the diff and coverage and validate before committing.
- **When a line opens or closes**: correct OpenStreetMap first where you can, then refresh that city. For a quick fix, use the editor.
- **Quarterly**: review networks with automatic checks only, the warnings on the data quality page, and the feeds that failed to load; update dependencies.

## Not built yet

1. Open-licensed timetables after source-specific rights review.
2. Live arrivals and disruptions. They need an agreement or a key for each operator.
3. A second source for lines with automatic checks only.
4. A person comparing each network with the operator's map. `data/catalog/reviews.json` records reviews with source and date.
5. Hand-drawn diagrams for the largest cities. All published diagrams are generated.
6. Drawing track on the street map in the editor. Stations can be moved there; track shapes come from imports.
7. Route options that prefer step-free paths inside a station, which needs lift and entrance data.
8. Editor roles, for example separate reviewers and publishers.
9. Interface languages other than English. Station and city names are already multilingual.
10. Offline use.
