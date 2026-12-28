/** Step 4e. Compare every line with the station table of its Wikipedia article, and its colour with the published ones. */
import { join } from 'node:path';
import { compareArticle, supports, type ArticleReport } from '../../src/core/articles.ts';
import type { NetworkDoc } from '../../src/core/schema.ts';
import type { LineArticle } from './02d-fetch-line-articles.ts';
import { CACHE, DATA, readJson, writeJson } from './lib.ts';

export interface ArticleCheck extends ArticleReport { network: string; url: string; title: string; checked: string; agrees: boolean }
const S = join(CACHE, 'stage'), out: ArticleCheck[] = [], today = new Date().toISOString().slice(0, 10), nets = new Map<string, NetworkDoc>();
for (const a of readJson<LineArticle[]>(join(S, 'line-articles.json'))) {
  if (!a.tables.length || !a.url) continue; let net = nets.get(a.network); if (!net) nets.set(a.network, (net = readJson<NetworkDoc>(join(S, `networks/${a.network}.json`))));
  if (!net.lines.some((l) => l.id === a.line)) continue;
  const r = compareArticle(net, a.line, a.tables); out.push({ network: a.network, ...r, url: a.url, title: a.title!, checked: today, agrees: supports(r) });
}
writeJson(join(DATA, 'catalog/article-check.json'), out);
console.log({ lines: out.length, agree: out.filter((x) => x.agrees).length });
