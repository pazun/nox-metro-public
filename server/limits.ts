/** A ceiling on requests per address, so that one visitor cannot use up a small server. Counts live in memory. */
import type { FastifyReply, FastifyRequest } from 'fastify';

export function limiter(max: number, perMs = 60_000, now: () => number = Date.now) {
  const seen = new Map<string, { n: number; until: number }>();
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const t = now(); let w = seen.get(req.ip);
    if (!w || w.until <= t) {
      if (seen.size > 10_000) for (const [k, v] of seen) if (v.until <= t) seen.delete(k);
      seen.set(req.ip, (w = { n: 0, until: t + perMs }));
    }
    if (++w.n > max) return reply.code(429).header('retry-after', Math.ceil((w.until - t) / 1000)).send({ error: 'Too many requests from this address. Wait a minute, then try again.' });
  };
}
