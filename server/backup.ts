/**
 * Copies the live database into one file while the server keeps running: npm run db:backup [file]
 * With --keep N only the N latest copies made this way stay in the folder.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { openDb } from './db.ts';

try { process.loadEnvFile(); } catch { /* .env is optional */ }
const args = process.argv.slice(2), k = args.indexOf('--keep'), keep = k < 0 ? 0 : Number(args.splice(k, 2)[1]);
if (k >= 0 && !(keep >= 1)) { console.error('Say how many copies to keep, for example --keep 14.'); process.exit(1); }
const file = resolve(args[0] ?? `${process.env.NOX_BACKUPS ?? 'var/backups'}/nox-metro-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.sqlite`);
if (existsSync(file)) { console.error(`${file} exists already. Choose another name.`); process.exit(1); }
mkdirSync(dirname(file), { recursive: true });
const db = openDb();
db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`); db.close();
console.log(`Saved ${file} (${(statSync(file).size / 1e6).toFixed(1)} MB). It holds editor accounts too, so keep it private.`);
chmodSync(file, 0o600);
// Only files that carry the name given above. Anything else in the folder is not ours to delete.
if (keep) for (const x of readdirSync(dirname(file)).filter((f) => /^nox-metro-\d{4}-\d\d-\d\dT[\d-]+\.sqlite$/.test(f)).sort().slice(0, -keep)) { rmSync(join(dirname(file), x)); console.log(`Removed the older copy ${x}`); }
