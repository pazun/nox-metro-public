import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { catalogEntry } from '../src/core/catalog.ts';
import { modernise } from '../src/core/evidence.ts';
import type { Bundle, CatalogEntry } from '../src/core/schema.ts';
import { searchKeys } from '../src/core/text.ts';
import { validate } from '../src/core/validate.ts';
import { Database } from './sqlite.ts';

export const ROOT = resolve(import.meta.dirname, '..');
export type Db = Database;

export const dbFile = () => process.env.NOX_DB ?? join(ROOT, 'var/nox-metro.sqlite');
export function openDb(file = dbFile()): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  migrate(db);
  return db;
}
/** Forward-only SQL migrations, applied in file-name order inside a transaction. */
export function migrate(db: Db) {
  db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const dir = join(import.meta.dirname, 'migrations'), done = new Set(db.prepare('SELECT name FROM migrations').pluck().all() as string[]);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql') && !x.startsWith('.')).sort()) {
    if (done.has(f)) continue;
    db.transaction(() => { db.exec(readFileSync(join(dir, f), 'utf8')); db.prepare('INSERT INTO migrations VALUES (?, ?)').run(f, now()); })();
  }
}
export const now = () => new Date().toISOString();
export const pack = (b: Bundle) => gzipSync(JSON.stringify(b), { level: 6 });
export const unpack = (b: Uint8Array): Bundle => { const x = JSON.parse(gunzipSync(b).toString('utf8')) as Bundle; modernise(x.network); return x; };

/** Write the public read models for a published bundle: catalogue entry and station search index. */
export function index(db: Db, b: Bundle, updated: string, metro?: boolean) {
  const n = b.network;
  db.prepare('INSERT INTO catalog VALUES (?, ?) ON CONFLICT(network_id) DO UPDATE SET entry = excluded.entry').run(n.id, JSON.stringify(catalogEntry(b, updated, metro)));
  db.prepare('DELETE FROM station_index WHERE network_id = ?').run(n.id);
  const ins = db.prepare('INSERT INTO station_index VALUES (?, ?, ?, ?, ?)'), color = new Map(n.lines.filter((l) => l.status === 'open').map((l) => [l.id, l.color])), at = new Map<string, Set<string>>();
  for (const s of n.services) if (color.has(s.lineId)) for (const x of s.stations) at.set(x, (at.get(x) ?? new Set()).add(color.get(s.lineId)!));
  for (const s of n.stations) if (at.has(s.id)) ins.run(n.id, s.id, JSON.stringify(s.names), searchKeys(s.names, s.altNames).join('\n'), [...at.get(s.id)!].join(','));
}
/** What the checks found, stored with the live version. Raise RULES when the checks change, so stored results are redone. */
const RULES = 2;
export function assess(db: Db, b: Bundle, revision: number) {
  const n = b.network, r = validate(n, b.layout), run = new Set(n.services.map((s) => s.lineId));
  const report = {
    rules: RULES, errors: r.errors, warnings: r.warnings, issues: r.issues.filter((i) => i.severity !== 'info').slice(0, 100),
    lines: n.lines.filter((l) => l.status === 'open' && run.has(l.id)).map((l) => ({ ref: l.ref, level: l.check?.level ?? 'automatic', date: l.check?.date, note: l.check?.note })),
    sources: n.sources.map((s) => ({ title: s.title, retrieved: s.retrieved })), gaps: n.coverage.gaps,
  };
  db.prepare('INSERT INTO quality VALUES (?, ?, ?) ON CONFLICT(network_id) DO UPDATE SET revision = excluded.revision, report = excluded.report').run(n.id, revision, JSON.stringify(report));
}
/** `contains` is the dataset revision that an edited version is based on. A dataset revision contains itself. */
export function addRevision(db: Db, b: Bundle, kind: 'dataset' | 'editor', author: string, message: string, contains: number | null = null): number {
  const c = { lines: b.network.lines.length, stations: b.network.stations.length, services: b.network.services.length };
  const id = Number(db.prepare('INSERT INTO revisions (network_id, kind, message, author, created_at, counts, bundle, dataset_revision) VALUES (?,?,?,?,?,?,?,?)').run(b.network.id, kind, message, author, now(), JSON.stringify(c), pack(b), contains).lastInsertRowid);
  if (kind === 'dataset') db.prepare('UPDATE revisions SET dataset_revision = id WHERE id = ?').run(id);
  return id;
}

/**
 * Bring data/ into the database. Unchanged networks are skipped by hash. A network that a person has published from
 * the editor keeps that version; the new dataset version is stored as a revision that can be compared and restored.
 */
export function seed(db: Db, dir = process.env.NOX_DATA ?? join(ROOT, 'data'), log: (m: string) => void = () => {}): { added: number; updated: number; held: number; same: number } {
  const r = { added: 0, updated: 0, held: 0, same: 0 };
  if (!existsSync(join(dir, 'networks'))) { log(`No dataset in ${dir}`); return r; }
  const known = new Map((db.prepare('SELECT id, dataset_hash, owner FROM networks').all() as { id: string; dataset_hash: string | null; owner: string }[]).map((x) => [x.id, x]));
  const metro = new Map((existsSync(join(dir, 'catalog.json')) ? (JSON.parse(readFileSync(join(dir, 'catalog.json'), 'utf8')) as CatalogEntry[]) : []).map((e) => [e.id, e.hasMetro]));
  for (const f of readdirSync(join(dir, 'networks')).filter((x) => x.endsWith('.json') && !x.startsWith('.')).sort()) {
    const id = f.slice(0, -5), parts = ['networks', 'geometry', 'layouts'].map((d) => readFileSync(join(dir, d, f)));
    const hash = createHash('sha256').update(Buffer.concat(parts)).digest('hex').slice(0, 24), had = known.get(id);
    if (had?.dataset_hash === hash) { r.same++; continue; }
    const [network, geometry, layout] = parts.map((p) => JSON.parse(p.toString('utf8')));
    const b = { network, geometry, layout } as Bundle;
    db.transaction(() => {
      if (!had) db.prepare("INSERT INTO networks (id, updated_at) VALUES (?, ?)").run(id, now());
      const rev = addRevision(db, b, 'dataset', 'data pipeline', had ? 'Dataset refresh' : 'Imported dataset');
      if (had?.owner === 'editor') { db.prepare('UPDATE networks SET dataset_hash = ? WHERE id = ?').run(hash, id); r.held++; return; }
      db.prepare("UPDATE networks SET dataset_hash = ?, published_revision = ?, updated_at = ? WHERE id = ?").run(hash, rev, now(), id);
      index(db, b, network.coverage?.updated ?? now().slice(0, 10), metro.get(id)); assess(db, b, rev);
      if (had) r.updated++; else r.added++;
    })();
  }
  // Every refresh stores a revision. Keep the live ones, those that edits are based on, and the three latest per network.
  db.prepare(`DELETE FROM revisions WHERE kind = 'dataset'
    AND id NOT IN (SELECT published_revision FROM networks WHERE published_revision IS NOT NULL)
    AND id NOT IN (SELECT dataset_revision FROM drafts WHERE dataset_revision IS NOT NULL)
    AND id NOT IN (SELECT dataset_revision FROM revisions WHERE kind = 'editor' AND dataset_revision IS NOT NULL)
    AND (SELECT COUNT(*) FROM revisions r WHERE r.network_id = revisions.network_id AND r.kind = 'dataset' AND r.id > revisions.id) >= 3`).run();
  // Networks kept as edited still need a catalogue entry in the current form.
  for (const x of db.prepare(`SELECT n.updated_at AS at, r.bundle FROM catalog c JOIN networks n ON n.id = c.network_id JOIN revisions r ON r.id = n.published_revision WHERE c.entry NOT LIKE '%"evidence":%'`).all() as { at: string; bundle: Uint8Array }[]) db.transaction(() => index(db, unpack(x.bundle), x.at.slice(0, 10)))();
  for (const x of db.prepare(`SELECT r.id, r.bundle FROM networks n JOIN revisions r ON r.id = n.published_revision LEFT JOIN quality q ON q.network_id = n.id WHERE q.revision IS NOT r.id OR q.report NOT LIKE '{"rules":${RULES},%'`).all() as { id: number; bundle: Uint8Array }[]) assess(db, unpack(x.bundle), x.id);
  log(`Dataset: ${r.added} added, ${r.updated} updated, ${r.same} unchanged, ${r.held} kept as edited`);
  return r;
}
