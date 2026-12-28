# Contributing

## Set up

Node 22.13 or newer.

```bash
npm ci
```

```bash
npm run dev
```

The site runs at http://localhost:5173 and the API at port 8787.

## Before you commit

```bash
npm run check
```

This runs type checks, lint, unit tests, data validation and the build. For changes to the site or editor, also run the browser tests. They need Chromium once: `npx playwright install chromium`.

```bash
npm run e2e
```

## Rules for data

- Do not invent stations, connections or times. If a source does not say, leave the value `unknown` or `estimated`.
- Give each new value a source with link, licence and date and confirm rights to redistribute it. Records remain out of this public sample unless reviewed. Do not copy from maps or databases that forbid it, including operators' diagrams.
- Do not overwrite this curated sample with production files. Generate licensed new data in a separate working directory, then review it for inclusion. The private/full-data tests are explicitly skipped only when their data fixtures are absent.
- Never commit `.env`, databases or raw feeds. `.gitignore` covers them.

## Code

- Logic without a DOM goes in `src/core` with unit tests in `tests/unit`.
- Editor changes to a network are pure functions in `src/core/editor/ops.ts`, so that undo works.
- After changing the map font, run `scripts/dev/font-advances.ts`. After changing label placement, run `scripts/dev/label-overlaps.ts`.
