/** Slow work off the main thread: automatic layout, checks and GTFS parsing. */
import { buildGtfs, readGtfs, type GtfsFeed } from '@core/import/gtfs.ts';
import { generateLayout } from '@core/layout/index.ts';
import type { Bundle } from '@core/schema.ts';
import { validate } from '@core/validate.ts';

let feed: GtfsFeed | null = null;
const jobs = {
  layout: (b: Bundle) => { const n = b.network.stations.length; return generateLayout(b.network, b.geometry, n < 60 ? {} : { variants: n < 250 ? 4 : 2, budgetMs: 15_000 }).layout; },
  validate: (b: Bundle) => validate(b.network, b.layout),
  gtfsRead: (z: Uint8Array) => { feed = readGtfs(z); return { publisher: feed.publisher, version: feed.version, routes: feed.routes, skipped: feed.skipped }; },
  gtfsBuild: (a: { chosen: string[]; opts: Parameters<typeof buildGtfs>[2] }) => { if (!feed) throw new Error('Choose the GTFS file again.'); return buildGtfs(feed, a.chosen, a.opts); },
};
export type Jobs = typeof jobs;
self.onmessage = (e: MessageEvent<{ id: number; job: keyof Jobs; arg: any }>) => {
  try { self.postMessage({ id: e.data.id, ok: jobs[e.data.job](e.data.arg) }); } catch (err) { self.postMessage({ id: e.data.id, error: (err as Error).message }); }
};
