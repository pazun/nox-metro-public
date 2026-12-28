/** Interchanges on the diagram, names, request limits, health and backups. */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../server/app.ts';
import { setUser } from '../../server/auth.ts';
import { openDb, seed } from '../../server/db.ts';
import { drawGraph } from '../../src/core/layout/graph.ts';
import type { NetworkDoc, Transfer } from '../../src/core/schema.ts';
import { validate } from '../../src/core/validate.ts';
import { bundleOf, cross, ln, net, st } from './fixtures.ts';

const walk = (from: string, to: string, p: Partial<Transfer> = {}): Transfer => ({ from, to, seconds: 200, meters: 200, basis: 'estimated', kind: 'street', evidence: 'inferred', wheelchair: 'unknown', ...p });
const open = (id: string) => JSON.parse(readFileSync(`data/networks/${id}.json`, 'utf8')) as NetworkDoc;
/** Two lines whose stations b and y are about 220 m apart. */
const pair = (a: string, b: string, t: Partial<Transfer>, operators = ['one', 'two']) => net([st('a', 0, 0), st('b', 1, 0, { names: { local: a } }), st('c', 2, 0), st('x', 0, 1), st('y', 1, 0.2, { names: { local: b } }), st('z', 2, 1)],
  [ln('1', { operatorId: operators[0] }), ln('2', { operatorId: operators[1] })], { 1: ['a b c'], 2: ['x y z'] }, { transfers: [walk('b', 'y', t)] });
const joined = (n: NetworkDoc) => { const g = drawGraph(n); return g.nodeOf.get('b') === g.nodeOf.get('y'); };

describe('one symbol for one interchange', () => {
  it('joins stations of two operators that carry the same name', () => { expect(joined(pair('North Gate', 'North Gate', {}))).toBe(true); expect(joined(pair('Paris Gare du Nord', 'Gare du Nord', {}))).toBe(true); });
  it('keeps stations apart that only share a street', () => { expect(joined(pair('23rd Street', '23rd Street', {}, ['mta', 'mta']))).toBe(false); expect(joined(pair('23rd Street', '23rd Street', {}))).toBe(false); expect(joined(pair('23rd Street', '23rd Street', { kind: 'in-station', evidence: 'mapped' }, ['mta', 'mta']))).toBe(true); expect(joined(pair('6 Street', '16 Street', {}))).toBe(false); expect(joined(pair('Euston', 'King Street', {}))).toBe(false); });
  it.skipIf(!['london','paris'].every(id => existsSync(`data/networks/${id}.json`))).each([['london', 'Paddington', 'London Paddington'], ['paris', 'Châtelet', 'Châtelet - Les Halles'], ['paris', 'Saint-Lazare', 'Haussmann - Saint-Lazare']])('%s: %s and %s', (id, a, b) => {
    const n = open(id), g = drawGraph(n), of = (x: string) => n.stations.filter((s) => s.names.local === x && g.nodeOf.has(s.id)).map((s) => g.nodeOf.get(s.id)); expect(of(a)).toEqual(expect.arrayContaining([of(b)[0]]));
  });
});
describe('names', () => {
  it('refuses a station without a real name', () => { const b = bundleOf(cross()); b.network.stations[0].names.local = '?'; expect(validate(b.network, b.layout).issues.some((i) => i.code === 'no-name' && i.severity === 'error')).toBe(true); });
  it('has a readable name for every open station', () => { for (const f of readdirSync('data/networks')) for (const s of open(f.slice(0, -5)).stations) expect(s.names.local, `${f} ${s.id}`).toMatch(/[\p{L}\p{N}]/u); });
});
describe('running the server', () => {
  const app = (limits?: { read: number; search: number; edit: number }, fill = true) => { const dir = mkdtempSync(join(tmpdir(), 'nox-')), db = openDb(':memory:'); if (fill) { const b = bundleOf(cross()); for (const [d, v] of [['networks', b.network], ['geometry', b.geometry], ['layouts', b.layout]] as const) { mkdirSync(join(dir, d), { recursive: true }); writeFileSync(join(dir, d, 'test.json'), JSON.stringify(v)); } } seed(db, dir); return buildApp(db, { dist: false, limits }); };
  it('reports its health', async () => { const r = await app().inject('/api/health'); expect(r.statusCode).toBe(200); expect(r.json()).toMatchObject({ ok: true, networks: 1 }); expect(r.json().version).toMatch(/^\d/); });
  it('is not well without any network', async () => expect((await app(undefined, false).inject('/api/health')).statusCode).toBe(503));
  it('ignores the hidden files macOS puts in archives', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nox-')), db = openDb(':memory:'), b = bundleOf(cross()); for (const [d, v] of [['networks', b.network], ['geometry', b.geometry], ['layouts', b.layout]] as const) { mkdirSync(join(dir, d)); writeFileSync(join(dir, d, 'test.json'), JSON.stringify(v)); writeFileSync(join(dir, d, '._test.json'), 'Mac OS X'); }
    expect(seed(db, dir)).toMatchObject({ added: 1 });
  });
  it('slows one address down and leaves others alone', async () => {
    const a = app({ read: 3, search: 2, edit: 2 }), get = async (url: string, remoteAddress = '10.0.0.1') => (await a.inject({ url, remoteAddress })).statusCode;
    expect([await get('/api/catalog'), await get('/api/catalog'), await get('/api/networks/test'), await get('/api/catalog')]).toEqual([200, 200, 200, 429]); expect(await get('/api/catalog', '10.0.0.2')).toBe(200);
    expect([await get('/api/search?q=a'), await get('/api/search?q=a'), await get('/api/search?q=a')]).toEqual([200, 200, 429]); expect([await get('/api/admin/networks'), await get('/api/admin/networks'), await get('/api/admin/networks')]).toEqual([401, 401, 429]); expect(await get('/api/health')).toBe(200);
  });
  it('keeps edits over a restart and a new dataset, in a database on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nox-')), file = join(dir, 'live.sqlite'), b = bundleOf(cross()), write = () => { for (const [d, v] of [['networks', b.network], ['geometry', b.geometry], ['layouts', b.layout]] as const) { mkdirSync(join(dir, d), { recursive: true }); writeFileSync(join(dir, d, 'test.json'), JSON.stringify(v)); } };
    write(); let db = openDb(file); seed(db, dir); setUser(db, 'editor', 'only-for-this-test-run'); let a = buildApp(db, { dist: false });
    const signIn = async () => { const r = await a.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'editor', password: 'only-for-this-test-run' } }); return { cookie: `${r.cookies[0].name}=${r.cookies[0].value}`, 'x-nox-csrf': r.json().csrf as string }; };
    const mine = structuredClone(b); mine.network.stations[0].names.local = 'Corrected by hand'; let headers = await signIn();
    expect((await a.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { version: 0, bundle: mine } })).statusCode).toBe(200); expect((await a.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } })).statusCode).toBe(200);
    await a.close(); db.close(); b.network.stations[0].names.local = 'From the dataset'; write(); db = openDb(file); expect(seed(db, dir)).toMatchObject({ held: 1, updated: 0 }); a = buildApp(db, { dist: false });
    expect((await a.inject('/api/networks/test')).json().network.stations[0].names.local).toBe('Corrected by hand'); headers = await signIn();
    // The first version is still there to go back to.
    const revs = (await a.inject({ url: '/api/admin/networks/test/revisions', headers })).json() as { id: number }[]; expect(revs).toHaveLength(3); const first = revs.at(-1)!.id;
    const v = (await a.inject({ method: 'POST', url: `/api/admin/networks/test/revisions/${first}/restore`, headers, payload: {} })).json().version; expect((await a.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: v } })).statusCode).toBe(200);
    expect((await a.inject('/api/networks/test')).json().network.stations[0].names.local).toBe('A'); await a.close(); db.close();
  });
  it('restores a backup, keeps the old database and refuses a damaged file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nox-')), live = join(dir, 'live.sqlite'), env = { ...process.env, NOX_DB: live, NOX_BACKUPS: join(dir, 'copies') }, run = (...a: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', '--disable-warning=ExperimentalWarning', ...a], { env, encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr }; };
    const db = openDb(live); db.exec("INSERT INTO networks (id, state, owner, updated_at) VALUES ('kept', 'published', 'editor', '2026-01-01')"); db.close();
    expect(run('server/backup.ts', '--keep', '2').code).toBe(0); const file = join(dir, 'copies', readdirSync(join(dir, 'copies'))[0]);
    const later = openDb(live); later.exec('DELETE FROM networks'); expect(run('server/restore.ts', file, '--yes').text).toContain('in use'); later.close();
    expect(run('server/restore.ts', file).code).toBe(1); expect(run('server/restore.ts', file, '--yes').code).toBe(0);
    const back = openDb(live); expect(back.prepare('SELECT id FROM networks').pluck().all()).toEqual(['kept']); back.close(); expect(readdirSync(dir).some((x) => x.includes('.before-restore-'))).toBe(true);
    const bad = join(dir, 'bad.sqlite'); writeFileSync(bad, 'not a database'); expect(run('server/restore.ts', bad, '--yes').text).toContain('Nothing was changed');
  }, 20_000);
});
