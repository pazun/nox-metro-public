/** Asks the running server whether it is well. Exit code 0 is yes: node server/health.js [address] */
const at = process.argv[2] ?? `http://127.0.0.1:${process.env.PORT ?? 8787}`;
try {
  const r = await fetch(`${at}/api/health`, { signal: AbortSignal.timeout(5000) }), b = await r.json() as { ok: boolean };
  console.log(JSON.stringify(b)); process.exit(r.ok && b.ok ? 0 : 1);
} catch (e) { console.error(`No answer from ${at}: ${(e as Error).message}`); process.exit(1); }
export {};
