/** Render diagrams to SVG files for visual review: tsx scripts/dev/preview.ts <outDir> <id>... */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { sceneToSvg } from '../../src/core/layout/export.ts';
import type { LayoutDoc, NetworkDoc } from '../../src/core/schema.ts';
import { CACHE, DATA, readJson, writeFile } from '../pipeline/lib.ts';

const [out, ...ids] = process.argv.slice(2);
for (const id of ids) {
  const base = existsSync(join(CACHE, `stage/networks/${id}.json`)) ? join(CACHE, 'stage') : DATA;
  const net = readJson<NetworkDoc>(join(base, `networks/${id}.json`)), lay = readJson<LayoutDoc>(join(base, `layouts/${id}.json`));
  writeFile(join(out, `${id}.svg`), sceneToSvg(net, lay, { lang: 'en', dark: false }));
}
