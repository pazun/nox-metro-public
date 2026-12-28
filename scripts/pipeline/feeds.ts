/** The register of official timetable feeds and a downloader that fetches each file once. */
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseCsv } from '../../src/core/import/csv.ts';
import { CACHE, cachedFetch, DATA, readJson } from './lib.ts';

/** `mdb` is a Mobility Database number. Feeds that are not listed there carry their own `key` and `url`. */
export interface Feed { network: string; mdb?: number; key?: string; url?: string; types: number[]; publisher: string; license?: string }
export const feedKey = (f: Feed) => f.key ?? String(f.mdb);
export const zipPath = (f: Feed) => join(CACHE, `gtfs/${feedKey(f)}.zip`);
export const feedRegister = () => readJson<Feed[]>(join(DATA, 'catalog/gtfs-feeds.json'));
let rows: Promise<Map<string, Record<string, string>>> | null = null;
const register = () => (rows ??= cachedFetch('https://storage.googleapis.com/storage/v1/b/mdb-csv/o/sources.csv?alt=media', 'mdb-sources.csv').then((b) => new Map(parseCsv(b.toString()).map((r) => [r.mdb_source_id, r]))));
export async function feedInfo(f: Feed): Promise<{ url: string; license: string }> {
  if (f.url) return { url: f.url, license: f.license ?? 'See the publisher\'s terms' };
  const r = (await register()).get(String(f.mdb));
  if (!r) throw new Error('feed is not in the Mobility Database');
  return { url: r['urls.direct_download'], license: r['urls.license'] || f.license || 'See the publisher\'s terms' };
}
const busy = new Map<string, Promise<string>>();
/** Path of the cached zip, downloading it when missing. */
export function fetchFeed(f: Feed): Promise<string> {
  const key = feedKey(f), zip = zipPath(f), had = busy.get(key);
  if (had) return had;
  const p = (async () => {
    if (existsSync(zip) && !process.argv.includes('--refresh')) return zip;
    // Only step 4a downloads. A feed that failed there would otherwise be tried again, slowly, in every later step.
    if (!process.argv[1]?.includes('04a')) throw new Error('not downloaded; run 04a-fetch-feeds.ts');
    const urls = f.url ? [f.url] : ((r) => [r?.['urls.latest'], r?.['urls.direct_download']])((await register()).get(String(f.mdb))).filter(Boolean) as string[];
    let err: unknown;
    for (const u of urls) { try { const b = await cachedFetch(u, `gtfs/${key}.zip`, { maxAgeDays: 90, retries: 1, timeoutMs: 900_000 }); if (b.subarray(0, 2).toString() === 'PK') return zip; err = new Error('not a zip file'); } catch (e) { err = e; } }
    throw err ?? new Error('no download address');
  })();
  busy.set(key, p); return p;
}
export const fetchedOn = (f: Feed) => statSync(zipPath(f)).mtime.toISOString().slice(0, 10);
