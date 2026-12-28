# Publication scope

This is a clean source preview from the existing Nox Metro project, not a replacement for its development repository or live deployment.

## Bundled material

- Application, editor, route-planning engine, import tools, generic deployment examples and software tests (MIT).
- 31 example networks, 17 countries, 989 open stations, 78 lines and 168 interchanges (ODbL data; CC0 Wikidata facts as sources).
- Public data was re-selected using the recorded source IDs and licences (OSM + Organic Maps OSM validator + Wikidata only). The normalized stage's network fields were compared with the committed data; matching geometry and generated layouts were retained. Original normalized line colours were used instead of article/operator recolouring, and external review claims were removed. The data reports 0 operator timetables and 0 operator-verified lines. Operator comparison files, correction ledger, historical route audits, and full-dataset screenshots were not copied.
- Source snapshots are dated 2026-12-24. This scope check is based on recorded provenance and actual pipeline input structure; it is not a legal clearance opinion or an assertion that all data in the original project is safe to redistribute.

## Excluded

244 other network bundles, all operator timetable files and publisher feed inventories, the old commit history, editor database/accounts, caches, raw downloads, local CI artifacts, and full-dataset screenshots. No production credentials are required.

The public sample keeps meaningful software tests. Tests that rely on production-only networks/timetables are intentionally gated and identify the missing fixture rather than misreporting coverage. The public sample itself is validated and exercised.

## Adding more data

1. Read the precise provider's terms for the intended redistribution, including derived data. A URL or a downloadable file is not sufficient.
2. Preserve source, licence and retrieval date for every input; check compatibility with the ODbL database, CC0 and other input terms.
3. Never commit raw feeds, credentials, unpublished databases or backups. Keep uncertain data local until permission is established.
4. For your own licensed material use the CSV/GTFS/JSON import editor, or prepare a separately reviewed dataset using the documented format. Retest validation, routing and the catalogue before distribution.
5. Refresh scripts can reach third-party source sites. Keep regenerated datasets in a separate worktree and do not commit them until reviewed.

## Before first public push

- Confirm consent to the MIT code license and the brand notice.
- Create/save a new repository with one clean initial commit under the account's verified GitHub no-reply address. Do not copy commits, refs, pull requests, old Actions artifacts or the private repository history. Do not force-push or change the visibility of the original.
- Enable GitHub secret scanning, push protection, private vulnerability reporting and Dependabot; prefer approval for workflows from external contributors. Review repository settings, permissions and newly created CI logs before publishing.
- Follow the generic deployment guide only for a separate deployment. This preview uses its own local database; do not point to a production database. By default the public preview permits no crawling; set the correct NOX_PUBLIC_URL for sitemap/indexing when you deploy your own site.
