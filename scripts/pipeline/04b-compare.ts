/** Step 4b. Compare every network with its operators' data and record the result per line. */
import { join } from 'node:path';
import { compareNetwork, type Comparison } from '../../src/core/compare.ts';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { feedKey, feedInfo, feedRegister } from './feeds.ts';
import { CACHE, DATA, pool, readJson, writeJson } from './lib.ts';
import { official } from './official.ts';

export interface OfficialCheck extends Comparison { network: string; feed: string; publisher: string; url: string; license: string; retrieved: string; /** Line colour in the operator's file, by line, where its routes agree on one. White and black are the format's defaults and say nothing. */ colors: Record<string, string>; serviceDay: string; from: string; until: string }
const only = process.argv.slice(2).filter((a) => !a.startsWith('--')), all = feedRegister(), feeds = all.filter((f) => !only.length || only.includes(f.network));
const S = join(CACHE, 'stage'), out: OfficialCheck[] = [], failed: string[] = [];
await pool(feeds, 4, async (f) => {
  try {
    const d = await official(f, all), net = readJson<NetworkDoc>(join(S, `networks/${f.network}.json`)), types = new Set(f.types), info = await feedInfo(f);
    const patterns = d.patterns.filter((p) => types.has(d.routes[p.route].type)), c = compareNetwork(net, { ...d, patterns });
    const colors: Record<string, string> = {}, named = Object.values(d.routes).filter((r) => types.has(r.type));
    for (const l of c.lines) { const seen = new Set(named.filter((r) => l.routes.includes(r.ref) || l.routes.includes(r.long)).map((r) => r.color.toLowerCase())); const [one] = seen; if (seen.size === 1 && /^[0-9a-f]{6}$/.test(one) && one !== 'ffffff' && one !== '000000') colors[l.line] = `#${one}`; }
    out.push({ network: f.network, feed: feedKey(f), publisher: f.publisher, url: info.url, license: info.license, retrieved: d.retrieved, colors, serviceDay: d.day, from: d.from, until: d.until, ...c });
  } catch (e) { failed.push(`${f.network} (${feedKey(f)}): ${String((e as Error).message).slice(0, 90)}`); }
});
out.sort((a, b) => a.network.localeCompare(b.network) || a.feed.localeCompare(b.feed));
const file = join(DATA, 'catalog/official-check.json');
if (!only.length) writeJson(file, out); else writeJson(file, [...readJson<OfficialCheck[]>(file).filter((e) => !out.some((c) => c.network === e.network && c.feed === e.feed)), ...out].sort((a, b) => a.network.localeCompare(b.network)));
for (const c of out) console.log(`${c.network} [${c.feed}] agree ${c.lines.filter((l) => l.verdict === 'agree').length}/${c.lines.length}, not in feed ${c.unmatchedLines.length}, feed only ${c.unmatchedRoutes.length}`);
if (failed.length) console.log('FAILED\n' + failed.join('\n'));
