/**
 * Puts a backup in place of the live database: npm run db:restore -- <file> --yes
 * Stop the server first. The database it replaces is kept next to it, so the step can be undone.
 */
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { dbFile } from './db.ts';

try { process.loadEnvFile(); } catch { /* .env is optional */ }
const from = process.argv.slice(2).find((x) => !x.startsWith('--')), live = resolve(dbFile());
const stop = (m: string): never => { console.error(m); process.exit(1); };
if (!from || !existsSync(from)) stop('Name the backup file: npm run db:restore -- var/backups/<file>.sqlite --yes');
if (resolve(from!) === live) stop('That file is the live database.');
try {
  const b = new DatabaseSync(from!, { readOnly: true }), one = (q: string) => Object.values(b.prepare(q).get() as object)[0];
  if (one('PRAGMA integrity_check') !== 'ok') stop('The backup is damaged. Nothing was changed.');
  console.log(`${from}: ${one("SELECT COUNT(*) FROM networks WHERE state = 'published'")} published networks, ${one('SELECT COUNT(*) FROM drafts')} drafts, ${one('SELECT COUNT(*) FROM users')} accounts, last change ${one('SELECT MAX(updated_at) FROM networks')}`); b.close();
} catch (e) { stop(`This is not a Nox Metro database: ${(e as Error).message}. Nothing was changed.`); }
if (existsSync(`${live}-wal`)) stop(`The live database is in use. Stop the server, then run this again. (${live}-wal exists.)`);
if (!process.argv.includes('--yes')) stop('Add --yes to put it in place of the live database.');
mkdirSync(dirname(live), { recursive: true });
const kept = `${live}.before-restore-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
copyFileSync(from!, `${live}.new`); if (existsSync(live)) renameSync(live, kept); rmSync(`${live}-shm`, { force: true }); renameSync(`${live}.new`, live);
console.log(`Restored. ${existsSync(kept) ? `The previous database is in ${kept}.` : ''} Start the server again.`);
