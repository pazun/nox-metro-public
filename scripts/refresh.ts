/**
 * Runs the whole data pipeline: npm run data:refresh [-- --refresh] [--no-times]
 * Without --refresh, downloads younger than their limit are reused from .cache. Every step can also be run on its own.
 * Steps on one row do not need each other and run side by side. A failed step stops the run; its output says why.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (!args.includes('--reviewed-sources')) { console.error('Public preview: read docs/PUBLICATION.md, review input licensing, and pass --reviewed-sources before refreshing in a separate working copy.'); process.exit(1); }
const fresh = args.includes('--refresh') ? ['--refresh'] : [], times = !args.includes('--no-times'), ROOT = join(import.meta.dirname, '..');
type Step = [file: string, args?: string[]];
const rows: Step[][] = [
  [['pipeline/01-fetch-osm.ts', fresh]],
  [['pipeline/02-fetch-reference.ts', fresh]],
  [['pipeline/02b-fetch-labels.ts', fresh]],
  [['pipeline/03-normalize.ts']],
  ...(times ? [[['pipeline/04a-fetch-feeds.ts', fresh]], [['pipeline/03b-patterns.ts']]] as Step[][] : []),
  // Both ask Wikimedia, which limits requests, so they take turns.
  [['pipeline/02c-fetch-neighbours.ts', fresh]], [['pipeline/02d-fetch-line-articles.ts', fresh]],
  [['pipeline/04c-independent.ts'], ['pipeline/04e-articles.ts'], ...(times ? [['pipeline/04b-compare.ts'], ['pipeline/04-published-times.ts'], ['pipeline/04d-timetables.ts']] as Step[] : [])],
  [['pipeline/05-layout.ts']], [['pipeline/06-assemble.ts']], [['validate-data.ts'], ['coverage-report.ts']],
];
const run = ([file, extra = []]: Step) => new Promise<{ file: string; code: number }>((done) => {
  const t = Date.now(), lines: string[] = [], p = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', file), ...extra], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => lines.push(String(d))); p.stderr.on('data', (d) => lines.push(String(d)));
  p.on('close', (code) => { console.log(`\n== ${file} (${Math.round((Date.now() - t) / 1000)} s)\n${lines.join('').trimEnd()}`); done({ file, code: code ?? 1 }); });
});
for (const row of rows) {
  const bad = (await Promise.all(row.map(run))).find((r) => r.code !== 0);
  if (bad) { console.error(`${bad.file} failed. ${/^(pipeline\/06|validate|coverage)/.test(bad.file) ? 'The files in data/ were already written; check git diff.' : 'The published networks were not changed.'}`); process.exit(bad.code); }
}
