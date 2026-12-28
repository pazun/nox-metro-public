import { buildApp } from './app.ts';
import { setUser } from './auth.ts';
import { openDb, seed } from './db.ts';

try { process.loadEnvFile(); } catch { /* .env is optional */ }
const db = openDb();
const s = seed(db, undefined, (m) => console.log(m)); void s;
if ((db.prepare('SELECT COUNT(*) FROM users').pluck().get() as number) === 0) {
  const { NOX_ADMIN_USER: u, NOX_ADMIN_PASSWORD: p } = process.env;
  if (u && p) { setUser(db, u, p); console.log(`Created the editor account "${u}" from the environment.`); }
  else console.log('No editor account yet. Run "npm run admin:create" to make one.');
}
// "npm run dev" passes --port, because tools that launch dev servers tend to set PORT for the web server.
const arg = process.argv.indexOf('--port'), port = Number(arg > 0 ? process.argv[arg + 1] : process.env.PORT ?? 8787), host = process.env.HOST ?? '127.0.0.1';
const app = buildApp(db, { logger: process.env.NOX_LOG === '1' });
await app.listen({ port, host });
// Finish running requests, then close the database so that everything is in the main file.
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => { setTimeout(() => process.exit(1), 8000).unref(); void app.close().then(() => { db.close(); process.exit(0); }); });
console.log(`Nox Metro server: http://${host === '127.0.0.1' ? 'localhost' : host}:${port}`);
