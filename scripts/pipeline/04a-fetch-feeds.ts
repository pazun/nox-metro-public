/** Step 4a. Download every official feed in the register, a few at a time. Files already in .cache are kept. */
import { statSync } from 'node:fs';
import { feedKey, feedRegister, fetchFeed } from './feeds.ts';
import { pool } from './lib.ts';
const seen = new Map(feedRegister().map((f) => [feedKey(f), f]));
await pool([...seen.values()], 5, async (f) => {
  try { const z = await fetchFeed(f); console.log(`${feedKey(f)} ${f.network} ${(statSync(z).size / 1e6).toFixed(1)} MB`); } catch (e) { console.log(`${feedKey(f)} ${f.network} FAILED ${String((e as Error).message).slice(0, 100)}`); }
});
