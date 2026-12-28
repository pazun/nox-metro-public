import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../server/app.ts';
import { setUser } from '../../server/auth.ts';
import { openDb, seed, type Db } from '../../server/db.ts';
import { updateLine } from '../../src/core/editor/ops.ts';
import type { Bundle } from '../../src/core/schema.ts';
import { bundleOf, cross } from './fixtures.ts';

const PW = 'only-for-this-test-run';
let db: Db, app: FastifyInstance, dir: string, b: Bundle;
const write = (x: Bundle) => { for (const [d, v] of [['networks', x.network], ['geometry', x.geometry], ['layouts', x.layout]] as const) { mkdirSync(join(dir, d), { recursive: true }); writeFileSync(join(dir, d, `${x.network.id}.json`), JSON.stringify(v)); } };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nox-')); b = bundleOf(cross()); write(b); db = openDb(':memory:'); seed(db, dir); setUser(db, 'editor', PW); app = buildApp(db, { dist: false }); });
async function signIn() {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'editor', password: PW } }), c = r.cookies[0];
  return { r, c, headers: { cookie: `${c.name}=${c.value}`, 'x-nox-csrf': r.json().csrf as string } };
}
afterEach(() => vi.unstubAllEnvs());
describe('server', () => {
  it('does not advertise the original live domain or allow indexing by default', async () => {
    vi.stubEnv('NOX_PUBLIC_URL', '');
    expect((await app.inject('/sitemap.xml')).statusCode).toBe(404);
    expect((await app.inject('/robots.txt')).body).toBe('User-agent: *\nDisallow: /\n');
  });
  it('advertises only published public network pages in the sitemap', async () => {
    vi.stubEnv('NOX_PUBLIC_URL', 'https://metro.example.com');
    const sitemap = await app.inject({ url: '/sitemap.xml', headers: { host: 'untrusted.example' } });
    expect(sitemap.statusCode).toBe(200);
    expect(sitemap.headers['content-type']).toContain('application/xml');
    expect(sitemap.body).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    for (const path of ['/', '/coverage', '/about', '/test']) expect(sitemap.body).toContain('<loc>https://metro.example.com' + path + '</loc>');
    expect(sitemap.body).not.toContain('untrusted.example');
    expect(sitemap.body).not.toContain('/admin');
    db.prepare("UPDATE networks SET state = 'archived' WHERE id = 'test'").run();
    expect((await app.inject('/sitemap.xml')).body).not.toContain('https://metro.example.com/test</loc>');
    const robots = await app.inject('/robots.txt');
    expect(robots.headers['content-type']).toContain('text/plain');
    expect(robots.body).toContain('Sitemap: https://metro.example.com/sitemap.xml');
    expect(robots.body).toContain('Disallow: /admin');
  });
  it('serves the catalogue and networks with validators for caching', async () => {
    const c = await app.inject('/api/catalog'); expect(c.json()).toHaveLength(1); expect(c.json()[0].counts).toEqual({ lines: 2, stations: 9, interchanges: 1, services: 4 });
    const n = await app.inject('/api/networks/test'); expect(n.json().network.id).toBe('test'); expect((await app.inject({ url: '/api/networks/test', headers: { 'if-none-match': n.headers.etag as string } })).statusCode).toBe(304);
    expect((await app.inject('/api/networks/none')).statusCode).toBe(404); expect((await app.inject('/api/search?q=g')).json().stations[0].station).toBe('g');
  });
  it('keeps visitors out of the editor', async () => {
    for (const [method, url] of [['GET', '/networks'], ['POST', '/networks'], ['GET', '/networks/test'], ['PUT', '/networks/test/draft'], ['POST', '/networks/test/publish'], ['POST', '/networks/test/archive'], ['DELETE', '/networks/test/draft'], ['GET', '/audit']] as const) expect((await app.inject({ method, url: `/api/admin${url}`, ...(method !== 'GET' && { payload: {} }) })).statusCode).toBe(401);
    const { headers } = await signIn(); expect((await app.inject({ method: 'POST', url: '/api/admin/networks/test/archive', headers: { cookie: headers.cookie }, payload: { archived: true } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/admin/networks', headers: { cookie: 'nox_session=forged' } })).statusCode).toBe(401);
  });
  it('signs in with a locked-down cookie, limits guessing and signs out', async () => {
    const { r, c, headers } = await signIn(); expect(c).toMatchObject({ httpOnly: true, sameSite: 'Strict' }); expect(r.json().username).toBe('editor'); expect(db.prepare('SELECT token FROM sessions').pluck().get()).not.toBe(c.value); expect(String(db.prepare('SELECT password FROM users').pluck().get())).toMatch(/^scrypt\$/);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers }); expect((await app.inject({ url: '/api/auth/me', headers })).statusCode).toBe(401);
    let last = 0; for (let i = 0; i < 9; i++) last = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'editor', password: 'wrong' }, remoteAddress: '10.9.8.7' })).statusCode; expect(last).toBe(429);
    expect(() => setUser(db, 'x', PW)).toThrow(); expect(() => setUser(db, 'editor2', 'short')).toThrow(/12/);
  });
  it('turns visitors away before reading what they upload', async () => {
    const big = { bundle: 'x'.repeat(200_000) };
    expect((await app.inject({ method: 'POST', url: '/api/admin/networks', payload: `{"broken`, headers: { 'content-type': 'application/json' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: big })).statusCode).toBe(413);
  });
  it('counts sign-in attempts that arrive at once, and cannot be fooled by a forged address', async () => {
    process.env.NOX_TRUST_PROXY = '1'; const behind = buildApp(db, { dist: false }); delete process.env.NOX_TRUST_PROXY;
    const codes = await Promise.all(Array.from({ length: 12 }, (_, i) => behind.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'editor', password: 'wrong' }, remoteAddress: '10.0.0.1', headers: { 'x-forwarded-for': `1.2.3.${i}, 198.51.100.7` } }).then((r) => r.statusCode)));
    expect(codes.filter((c) => c === 401)).toHaveLength(8); expect(codes.filter((c) => c === 429)).toHaveLength(4);
  });
  it('gives each city page its own title and an absolute preview image', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'nox-dist-')); writeFileSync(join(dist, 'index.html'), '<head><title>Nox Metro</title><meta name="description" content="x"><meta property="og:title" content="Nox Metro"><meta property="og:image" content="/brand/share.png"></head>');
    const odd = structuredClone(b); odd.network.city = { local: 'Test"><script>' }; write(odd); seed(db, dir); const site = buildApp(db, { dist });
    const r = await site.inject({ url: '/test?from=a', headers: { host: 'metro.example.com' } }); expect(r.headers['content-type']).toContain('text/html');
    expect(r.body).toContain('<title>Test&#34;&#62;&#60;script&#62; metro map'); expect(r.body).not.toContain('<script>'); expect(r.body).toContain('content="http://metro.example.com/brand/share.png"'); expect(r.body).toContain('content="http://metro.example.com/test"');
    expect((await site.inject({ url: '/', headers: { host: 'a"b' } })).body).not.toContain('a"b'); expect((await site.inject('/about')).body).toContain('<title>Nox Metro</title>');
    // A script from an older release must fail as missing and not arrive as a web page.
    expect((await site.inject('/assets/old-1234.js')).statusCode).toBe(404);
  });
  it('keeps only the dataset versions it still needs', async () => {
    for (let i = 0; i < 6; i++) { b.network.lines[0].names.local = `v${i}`; write(b); seed(db, dir); }
    const ids = db.prepare('SELECT id FROM revisions ORDER BY id').pluck().all(); expect(ids).toHaveLength(3); expect(ids).toContain(db.prepare('SELECT published_revision FROM networks').pluck().get());
  });
  it('drafts, publishes, compares and restores', async () => {
    const { headers } = await signIn(), put = (bundle: Bundle, version: number) => app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle, version } });
    const red = updateLine(b, '1', { color: '#ff0000' }); expect((await put(red, 0)).json().version).toBe(1); expect((await put(red, 0)).statusCode).toBe(409);
    expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#0f3f93');
    const p = await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1, message: 'Red line' } }); expect(p.statusCode).toBe(200); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#ff0000');
    const revs = (await app.inject({ url: '/api/admin/networks/test/revisions', headers })).json(); expect(revs.map((r: any) => [r.kind, r.live, r.message])).toEqual([['editor', true, 'Red line'], ['dataset', false, 'Imported dataset']]);
    const v = await app.inject({ method: 'POST', url: `/api/admin/networks/test/revisions/${revs[1].id}/restore`, headers, payload: {} }); expect(v.json().version).toBe(1); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#ff0000');
    await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } }); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#0f3f93');
    expect((await app.inject({ url: '/api/admin/audit', headers })).json().map((x: any) => x.action)).toEqual(['publish', 'restore', 'publish']);
  });
  it('takes the evidence away from a line whose route was edited, and only then', async () => {
    b.network.lines.forEach((l) => { l.check = { level: 'official', source: 'gtfs-x', date: '2026-12-01' }; }); b.network.coverage.status = 'official'; write(b); seed(db, dir);
    const { headers } = await signIn(), send = async (x: Bundle) => {
      const version = (await app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle: x, version: 0 } })).json().version;
      await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version } }); return (await app.inject('/api/networks/test')).json().network;
    };
    expect((await send(updateLine(b, '1', { color: '#ff0000' }))).coverage.status).toBe('official');
    const cut = structuredClone(b); cut.network.services.filter((s) => s.lineId === '1').forEach((s) => { s.stations = s.stations.filter((x) => x !== 'b'); });
    const n = await send(cut); expect(n.lines.map((l: any) => l.check.level)).toEqual(['automatic', 'official']); expect(n.coverage.status).toBe('automatic');
    expect((await send(b)).coverage.status).toBe('official');
  });
  it('still reads networks saved before evidence levels existed', async () => {
    const old = structuredClone(b) as any; old.network.coverage.status = 'verified'; write(old); seed(db, dir);
    db.prepare("UPDATE networks SET owner = 'editor'").run(); db.prepare("UPDATE catalog SET entry = '{\"id\":\"test\",\"coverage\":{\"status\":\"verified\"}}'").run(); seed(db, dir);
    expect((await app.inject('/api/networks/test')).json().network.coverage.status).toBe('automatic');
    const e = (await app.inject('/api/catalog')).json()[0]; expect(e.coverage.status).toBe('automatic'); expect(e.evidence).toMatchObject({ official: 0, automatic: 2 });
  });
  it('refuses to publish broken networks', async () => {
    const { headers } = await signIn(), bad = structuredClone(b); bad.network.services[0].stations.push('ghost'); await app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle: bad, version: 0 } });
    const r = await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } }); expect(r.statusCode).toBe(422); expect(r.json().issues[0].code).toBe('missing-station');
  });
  it('creates, duplicates and archives', async () => {
    const { headers } = await signIn(), post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `/api/admin/networks${url}`, headers, payload: payload as object });
    expect((await post('', b)).statusCode).toBe(409); const c = await post('/test/duplicate', { id: 'copy' }); expect(c.statusCode).toBe(201); expect((await app.inject('/api/networks/copy')).statusCode).toBe(404);
    const again = structuredClone(b); again.network.id = 'coverage'; expect((await post('', again)).statusCode).toBe(400);
    await post('/copy/publish', { version: 1 }); expect((await app.inject('/api/networks/copy')).json().network.id).toBe('copy'); await post('/copy/archive', { archived: true }); expect((await app.inject('/api/networks/copy')).statusCode).toBe(404); await post('/copy/archive', { archived: false }); expect((await app.inject('/api/networks/copy')).statusCode).toBe(200);
  });
  it('offers a newer dataset to an edited network and remembers when it was taken over', async () => {
    const { headers } = await signIn(), get = async () => (await app.inject({ url: '/api/admin/networks/test', headers })).json(), put = (payload: object) => app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload });
    const first = await get(); expect(first.contains).toBe(first.dataset.id);
    await put({ bundle: updateLine(b, '1', { color: '#ff0000' }), version: 0 }); await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } });
    const next = structuredClone(b); next.network.lines[1].names.local = 'New name'; write(next); expect(seed(db, dir).held).toBe(1);
    const n = await get(); expect(n.dataset.id).toBeGreaterThan(n.contains); expect((await app.inject({ url: '/api/admin/networks', headers })).json()[0].newer).toBe(true);
    // Saving without a word about the dataset keeps the old mark, also when the live version moved on in between.
    await put({ bundle: n.bundle, version: 0 }); expect((await get()).contains).toBe(first.dataset.id);
    expect((await put({ bundle: n.bundle, version: 1, contains: 99999 })).statusCode).toBe(400);
    await put({ bundle: n.bundle, version: 1, contains: n.dataset.id }); await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 2 } });
    const done = await get(); expect(done.contains).toBe(done.dataset.id); expect((await app.inject({ url: '/api/admin/networks', headers })).json()[0].newer).toBe(false);
  });
  it('lists check results per network for signed-in editors only', async () => {
    expect((await app.inject('/api/admin/quality')).statusCode).toBe(401); const { headers } = await signIn();
    const one = structuredClone(b); one.network.services = one.network.services.filter((s, i, a) => s.lineId !== '1' || a.findIndex((x) => x.lineId === '1') === i); write(one); seed(db, dir);
    const [r] = (await app.inject({ url: '/api/admin/quality', headers })).json(); expect(r).toMatchObject({ id: 'test', newer: false, errors: 0 }); expect(r.issues.map((i: any) => i.code)).toContain('one-direction'); expect(r.lines).toHaveLength(2);
  });
  it('refreshes the dataset without touching edited networks', async () => {
    write(updateLine(b, '1', { color: '#00ff00' })); expect(seed(db, dir)).toMatchObject({ updated: 1 }); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#00ff00'); expect(seed(db, dir)).toMatchObject({ same: 1 });
    const { headers } = await signIn(); await app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle: updateLine(b, '1', { color: '#ff0000' }), version: 0 } }); await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } });
    write(updateLine(b, '1', { color: '#0000ff' })); expect(seed(db, dir)).toMatchObject({ held: 1, updated: 0 }); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#ff0000'); expect((await app.inject({ url: '/api/admin/networks/test/revisions', headers })).json()).toHaveLength(4);
  });
});
