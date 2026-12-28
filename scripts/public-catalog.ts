/** Regenerate the public sample catalogue without invoking external data feeds. */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { catalogEntry } from '../src/core/catalog.ts';
import type { NetworkDoc } from '../src/core/schema.ts';

const root = join(import.meta.dirname, '../data');
const entries = readdirSync(join(root, 'networks')).filter(f => f.endsWith('.json')).sort().map(f => {
  const network = JSON.parse(readFileSync(join(root, 'networks', f), 'utf8')) as NetworkDoc;
  return catalogEntry({ network }, network.coverage.updated ?? '');
});
writeFileSync(join(root, 'catalog.json'), JSON.stringify(entries, null, 2) + '\n');
console.log(`Public sample: ${entries.length} networks`);
