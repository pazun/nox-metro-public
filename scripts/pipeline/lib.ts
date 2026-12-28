/** Shared helpers for the data pipeline: cached, polite HTTP plus a provenance manifest. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');
export const CACHE = join(ROOT, '.cache');
export const DATA = join(ROOT, 'data');
/** Generic client name. Never add personal contact details here. */
export const USER_AGENT = 'nox-metro-data-pipeline/1.0';

export const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
export function writeFile(p: string, body: string | Uint8Array) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
}
export const writeJson = (p: string, v: unknown, pretty = true) =>
  writeFile(p, JSON.stringify(v, null, pretty ? 1 : undefined) + '\n');

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const chunk = <T>(a: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));

export async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

export interface FetchOpts {
  maxAgeDays?: number;
  body?: string;
  headers?: Record<string, string>;
  retries?: number;
  timeoutMs?: number;
}

const refresh = process.argv.includes('--refresh');

/** Fetch a URL through the on-disk cache. `--refresh` ignores cached copies. */
export async function cachedFetch(url: string, cachePath: string, o: FetchOpts = {}): Promise<Buffer> {
  const p = join(CACHE, cachePath);
  if (existsSync(p) && !refresh) {
    const age = (Date.now() - statSync(p).mtimeMs) / 864e5;
    if (age <= (o.maxAgeDays ?? 30)) return readFileSync(p);
  }
  let last: unknown;
  for (let a = 0; a <= (o.retries ?? 3); a++) {
    try {
      const res = await fetch(url, {
        method: o.body ? 'POST' : 'GET',
        body: o.body,
        headers: { 'user-agent': USER_AGENT, ...o.headers },
        signal: AbortSignal.timeout(o.timeoutMs ?? 120_000),
      });
      // The server says how long to stay away. Asking again sooner only extends the wait.
      if (res.status === 429 || res.status === 503) { const w = Number(res.headers.get('retry-after')); if (w > 0 && w <= 120) await sleep(w * 1000 + 500); }
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      writeFile(p, buf);
      return buf;
    } catch (e) {
      last = e;
      if (/HTTP 40[134]/.test(String(e))) break;
      await sleep(1500 * 2 ** a);
    }
  }
  throw last;
}

const OVERPASS = (process.env.OVERPASS_URLS ?? 'https://overpass.kumi.systems/api/interpreter,https://overpass-api.de/api/interpreter').split(',');

export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  members?: { type: 'node' | 'way' | 'relation'; ref: number; role: string }[];
}

/** Run an Overpass query, trying each configured instance in turn. Results are cached by query hash. */
export async function overpass(query: string, label: string): Promise<OsmElement[]> {
  const key = createHash('sha1').update(query).digest('hex').slice(0, 16);
  let last: unknown;
  for (let a = 0; a < 6; a++) {
    const url = OVERPASS[a % OVERPASS.length];
    try {
      const buf = await cachedFetch(url, `overpass/${label}-${key}.json`, {
        body: 'data=' + encodeURIComponent(query),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        retries: 0,
        timeoutMs: 180_000,
      });
      const j = JSON.parse(buf.toString('utf8')) as { elements: OsmElement[]; remark?: string };
      if (j.remark && /error|timed out/i.test(j.remark)) throw new Error(j.remark);
      return j.elements;
    } catch (e) {
      last = e;
      await sleep(2000 + a * 3000);
    }
  }
  throw last;
}

export const slugify = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
