/** index.html with a title, description and share preview for the page that was asked for. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CatalogEntry } from '../src/core/schema.ts';
import { pickName } from '../src/core/text.ts';
import type { Db } from './db.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const files = new Map<string, string>();
/** The public address: NOX_PUBLIC_URL, or what the browser asked for when that looks like a host name. */
function origin(req: FastifyRequest): string {
  const set = process.env.NOX_PUBLIC_URL?.replace(/\/+$/, ''); if (set && /^https?:\/\/[^\s"<>]+$/.test(set)) return set;
  return /^[\w.-]+(:\d+)?$|^\[[\da-f:]+\](:\d+)?$/i.test(req.host) ? `${req.protocol}://${req.host}` : '';
}
export function page(db: Db, dist: string, req: FastifyRequest, reply: FastifyReply) {
  let html = files.get(dist); if (!html) files.set(dist, (html = readFileSync(join(dist, 'index.html'), 'utf8')));
  const base = origin(req), path = req.url.split(/[?#]/)[0], id = /^\/([a-z0-9-]+)\/?$/.exec(path)?.[1];
  const row = id ? (db.prepare("SELECT c.entry FROM catalog c JOIN networks n ON n.id = c.network_id WHERE n.id = ? AND n.state = 'published'").pluck().get(id) as string | undefined) : undefined;
  if (row) {
    const e = JSON.parse(row) as CatalogEntry, city = pickName(e.city, 'en'), n = e.counts;
    const title = `${city} metro map and journey planner | Nox Metro`, text = `${pickName(e.names, 'en')}: ${n.lines} ${n.lines === 1 ? 'line' : 'lines'} and ${n.stations} stations on one diagram. Plan a trip and see where to change.`;
    html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`).replace(/(<meta (?:name|property)="(?:og:|twitter:)?title" content=")[^"]*/g, (_, a: string) => a + esc(title)).replace(/(<meta (?:name|property)="(?:og:|twitter:)?description" content=")[^"]*/g, (_, a: string) => a + esc(text));
  }
  if (base) html = html.replace(/(<meta (?:name|property)="(?:og|twitter):image" content=")\//g, (_, a: string) => `${a}${esc(base)}/`).replace('</head>', () => `  <meta property="og:url" content="${esc(base + path)}">\n  </head>`);
  return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').send(html);
}
