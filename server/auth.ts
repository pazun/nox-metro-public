import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { now, type Db } from './db.ts';

const N = 2 ** 15, COOKIE = 'nox_session', TTL = 12 * 3600_000;
export const MIN_PASSWORD = 12;
export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `scrypt$${N}$${salt.toString('base64')}$${scryptSync(pw, salt, 32, { N, maxmem: 128 * N * 8 * 2 }).toString('base64')}`;
}
/** Hashes off the main thread, so a burst of sign-in attempts does not hold up the maps. */
export async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [, n, salt, hash] = stored.split('$'), want = Buffer.from(hash, 'base64');
  const got = await new Promise<Buffer>((ok, no) => { scrypt(pw, Buffer.from(salt, 'base64'), 32, { N: +n, maxmem: 128 * +n * 8 * 2 }, (e, k) => (e ? no(e) : ok(k))); });
  return timingSafeEqual(got, want);
}
export function setUser(db: Db, username: string, pw: string) {
  if (!/^[\w.@-]{3,60}$/.test(username)) throw new Error('Use 3 to 60 letters, digits, dots, dashes or underscores for the username.');
  if (pw.length < MIN_PASSWORD) throw new Error(`Use a password with at least ${MIN_PASSWORD} characters.`);
  db.prepare('INSERT INTO users (username, password, created_at) VALUES (?, ?, ?) ON CONFLICT(username) DO UPDATE SET password = excluded.password').run(username, hashPassword(pw), now());
  db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(username);
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const DUMMY = hashPassword(randomBytes(12).toString('hex'));
const tries = new Map<string, { n: number; until: number }>();

export async function login(db: Db, req: FastifyRequest, reply: FastifyReply, username: string, pw: string) {
  const key = req.ip, t = tries.get(key);
  if (t && t.until > Date.now() && t.n >= 8) return reply.code(429).send({ error: 'Too many attempts. Wait five minutes, then try again.' });
  // Count the attempt before the slow part, so that many at once cannot slip past the limit.
  if (tries.size > 5000) for (const [k, v] of tries) if (v.until <= Date.now()) tries.delete(k);
  tries.set(key, { n: (t && t.until > Date.now() ? t.n : 0) + 1, until: Date.now() + 300_000 });
  const u = db.prepare('SELECT id, username, password FROM users WHERE username = ?').get(username) as { id: number; username: string; password: string } | undefined;
  // Hash even for unknown names so that timing does not reveal which accounts exist.
  if (!(await checkPassword(pw, u?.password ?? DUMMY)) || !u) {
    return reply.code(401).send({ error: 'The username or password is not correct.' });
  }
  tries.delete(key);
  const token = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(sha(token), u.id, csrf, Date.now() + TTL);
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure: req.protocol === 'https', maxAge: TTL / 1000 });
  return { username: u.username, csrf };
}
export function session(db: Db, req: FastifyRequest): { username: string; csrf: string } | null {
  const token = req.cookies[COOKIE];
  if (!token) return null;
  return (db.prepare('SELECT u.username, s.csrf FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?').get(sha(token), Date.now()) as { username: string; csrf: string } | undefined) ?? null;
}
export function logout(db: Db, req: FastifyRequest, reply: FastifyReply) {
  const token = req.cookies[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(sha(token));
  reply.clearCookie(COOKIE, { path: '/' });
  return { ok: true };
}
