/**
 * Puts everything a server needs into build/: the bundled server, the web app, the dataset and the start commands.
 * No node_modules, no TypeScript at run time: npm run release, then node build/server/index.js
 */
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..'), out = join(root, 'build');
if (!existsSync(join(root, 'dist/index.html'))) throw new Error('Build the web app first: npm run build');
rmSync(out, { recursive: true, force: true }); mkdirSync(join(out, 'server'), { recursive: true });
await build({
  entryPoints: ['index', 'admin', 'backup', 'restore', 'health'].map((x) => join(root, `server/${x}.ts`)), outdir: join(out, 'server'),
  bundle: true, splitting: true, platform: 'node', format: 'esm', target: 'node22', legalComments: 'linked', logLevel: 'warning',
  // Some dependencies are CommonJS and call require() for Node's own modules.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
cpSync(join(root, 'server/migrations'), join(out, 'server/migrations'), { recursive: true });
cpSync(join(root, 'dist'), join(out, 'dist'), { recursive: true });
for (const d of ['catalog.json', 'networks', 'geometry', 'layouts', 'LICENSE.md']) cpSync(join(root, 'data', d), join(out, 'data', d), { recursive: true });
// A licensed timetable is optional, and an empty directory does not survive git clone.
const timetableDir = join(root, 'data/timetables'), timetableOut = join(out, 'data/timetables');
if (existsSync(timetableDir)) cpSync(timetableDir, timetableOut, { recursive: true });
else mkdirSync(timetableOut, { recursive: true });
for (const f of ['LICENSE', '.env.example']) if (existsSync(join(root, f))) cpSync(join(root, f), join(out, f));
let commit = process.env.NOX_COMMIT ?? ''; if (!commit) try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch { /* not a checkout */ }
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
writeFileSync(join(out, 'package.json'), `${JSON.stringify({ name: 'nox-metro', version, commit, private: true, type: 'module', engines: { node: '>=22.13' }, scripts: { start: 'node server/index.js', 'admin:create': 'node server/admin.js', 'db:backup': 'node server/backup.js', 'db:restore': 'node server/restore.js' } }, null, 2)}\n`);
console.log(`build/ is ready: version ${version}${commit ? `, commit ${commit}` : ''}`);
