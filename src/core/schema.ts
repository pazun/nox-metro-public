/**
 * Nox Metro network schema, version 1.
 *
 * Four concerns are kept apart on purpose:
 *   NetworkDoc   what exists: lines, stations, ordered services, transfers, provenance
 *   GeometryDoc  where the track runs on the ground
 *   LayoutDoc    how the schematic diagram is drawn
 *   routing      derived at run time from NetworkDoc only (see routing.ts)
 *
 * docs/DATA-MODEL.md documents every field. Bump SCHEMA_VERSION and add a step to migrate() on breaking changes.
 */
import { z } from 'zod';

export const SCHEMA_VERSION = 1;

export const id = z.string().min(1).max(120).regex(/^[A-Za-z0-9._:~-]+$/, 'Use letters, digits and . _ : ~ - only');
/** `local` is the name on the station signs; other keys are BCP 47 language codes. */
export const Names = z.object({ local: z.string() }).catchall(z.string());
export type Names = z.infer<typeof Names>;

export const Mode = z.enum(['metro', 'light_rail', 'monorail', 'commuter', 'people_mover']);
export type Mode = z.infer<typeof Mode>;
export const Status = z.enum(['open', 'construction', 'planned', 'closed']);
export type Status = z.infer<typeof Status>;
export const Basis = z.enum(['published', 'estimated', 'manual']);
export type Basis = z.infer<typeof Basis>;
export const LonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export type LonLat = z.infer<typeof LonLat>;
export const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a six-digit hex colour, for example #0f3f93');

export const Operator = z.object({ id, name: z.string(), url: z.string().optional() });

/**
 * What stands behind a line. official: stations, order and directions match the operator's own data.
 * cross-checked: an independent source (Wikidata's neighbouring stations) agrees. automatic: only machine checks of the map source.
 */
export const Evidence = z.enum(['official', 'cross-checked', 'automatic']);
export type Evidence = z.infer<typeof Evidence>;
export const LineCheck = z.object({ level: Evidence, source: z.string().optional(), date: z.string().optional(), note: z.string().optional() });
export type LineCheck = z.infer<typeof LineCheck>;

export const Line = z.object({
  id,
  /** Short public code, for example "4" or "U2". Falls back to the name when the operator uses none. */
  ref: z.string(),
  names: Names,
  mode: Mode,
  status: Status.default('open'),
  color: Color,
  /** True when the operator colour was unknown and one was assigned from the Nox palette. */
  colorAssigned: z.boolean().optional(),
  style: z.enum(['solid', 'cased', 'dashed']).default('solid'),
  operatorId: id.optional(),
  loop: z.boolean().optional(),
  openingHours: z.string().optional(),
  headwaySec: z.number().positive().optional(),
  headwayBasis: Basis.optional(),
  opened: z.string().optional(),
  sourceIds: z.array(z.string()).default([]),
  check: LineCheck.optional(),
  notes: z.string().optional(),
});
export type Line = z.infer<typeof Line>;

export const Entrance = z.object({
  coord: LonLat, ref: z.string().optional(), name: z.string().optional(), wheelchair: z.enum(['yes', 'limited', 'no']).optional(),
});
export const Station = z.object({
  id,
  names: Names,
  altNames: z.array(z.string()).default([]),
  coord: LonLat,
  /** Set when nobody has confirmed the position: it was read off the diagram or placed between neighbours. */
  coordBasis: z.enum(['estimated']).optional(),
  status: Status.default('open'),
  opened: z.string().optional(),
  code: z.string().optional(),
  /** Step-free access. "unknown" is a real answer: the source does not say. */
  wheelchair: z.enum(['yes', 'limited', 'no', 'unknown']).default('unknown'),
  accessibilitySource: z.string().optional(),
  entrances: z.array(Entrance).default([]),
  /** Time to change between two lines that both call at this station. */
  interchangeSec: z.number().nonnegative().optional(),
  interchangeBasis: Basis.optional(),
  openingHours: z.string().optional(),
  address: z.string().optional(),
  website: z.string().optional(),
  wikidata: z.string().optional(),
  sourceIds: z.array(z.string()).default([]),
  notes: z.string().optional(),
});
export type Station = z.infer<typeof Station>;

/** One directed run of trains: the ordered stations a service calls at. Two directions are two services. */
export const Service = z.object({
  id,
  lineId: id,
  stations: z.array(id).min(2),
  status: Status.default('open'),
  headsign: z.string().optional(),
  sourceIds: z.array(z.string()).default([]),
});
export type Service = z.infer<typeof Service>;

/** Running time between two consecutive calls. Directed; when the reverse is missing the forward value is used. */
export const Segment = z.object({
  /** Set where trains are much rarer than on the rest of the line, for example on a branch. */ headwaySec: z.number().positive().optional(),
  lineId: id, from: id, to: id,
  seconds: z.number().positive(),
  meters: z.number().nonnegative().optional(),
  basis: Basis,
  source: z.string().optional(),
});
export type Segment = z.infer<typeof Segment>;

/** A walk between two different stations. */
export const Transfer = z.object({
  from: id, to: id,
  seconds: z.number().nonnegative(),
  meters: z.number().nonnegative().optional(),
  basis: Basis,
  kind: z.enum(['in-station', 'street']).default('in-station'),
  /** "mapped": the source states the link. "inferred": same name and close by, so Nox Metro proposed it. */
  evidence: z.enum(['mapped', 'inferred', 'manual']).default('mapped'),
  wheelchair: z.enum(['yes', 'limited', 'no', 'unknown']).default('unknown'),
  source: z.string().optional(),
});
export type Transfer = z.infer<typeof Transfer>;

export const Source = z.object({
  id: z.string(), title: z.string(), url: z.string().optional(), license: z.string().optional(),
  retrieved: z.string().optional(), note: z.string().optional(),
});
export type Source = z.infer<typeof Source>;

export const Coverage = z.object({
  /**
   * The weakest link decides. official and cross-checked need that evidence for every open line; incomplete means a
   * known gap. Files from before schema note 1.1 say verified or partial, which only ever meant automatic checks.
   */
  status: z.preprocess((v) => (v === 'verified' || v === 'partial' ? 'automatic' : v === 'missing' ? 'incomplete' : v), z.enum(['official', 'cross-checked', 'automatic', 'incomplete'])),
  checks: z.array(z.object({ id: z.string(), ok: z.boolean(), text: z.string() })).default([]),
  gaps: z.array(z.string()).default([]),
  updated: z.string().optional(),
});
export type Coverage = z.infer<typeof Coverage>;

/** A long closure or change that explains what the map shows. Not live information: `checked` says when it was true. */
export const Notice = z.object({ text: z.string().min(1), source: z.string().optional(), until: z.string().optional(), checked: z.string() });
export type Notice = z.infer<typeof Notice>;

export const NetworkDoc = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id,
  city: Names,
  /** ISO 3166-1 alpha-2 */
  country: z.string().length(2),
  names: Names,
  aliases: z.array(z.string()).default([]),
  center: LonLat,
  website: z.string().optional(),
  opened: z.string().optional(),
  operators: z.array(Operator).default([]),
  lines: z.array(Line),
  stations: z.array(Station),
  services: z.array(Service),
  segments: z.array(Segment).default([]),
  transfers: z.array(Transfer).default([]),
  sources: z.array(Source).default([]),
  coverage: Coverage,
  notices: z.array(Notice).optional(),
});
export type NetworkDoc = z.infer<typeof NetworkDoc>;

/** Track shapes keyed by `lineId|from|to` (from < to), encoded with the precision-5 polyline algorithm. */
export const GeometryDoc = z.object({ schemaVersion: z.literal(1), networkId: id, shapes: z.record(z.string(), z.string()) });
export type GeometryDoc = z.infer<typeof GeometryDoc>;

export const XY = z.tuple([z.number(), z.number()]);
export type XY = z.infer<typeof XY>;
export const LayoutNode = z.object({ id, stations: z.array(id).min(1), x: z.number(), y: z.number(), pinned: z.boolean().optional() });
export type LayoutNode = z.infer<typeof LayoutNode>;
/** `lines` are the ids drawn along the edge; `points` are bends strictly between the two nodes. */
export const LayoutEdge = z.object({ a: id, b: id, lines: z.array(id).min(1), points: z.array(XY).default([]), curved: z.boolean().optional(),
  /** Bends were placed by hand, so moving a station leaves them alone. */ manual: z.boolean().optional() });
export type LayoutEdge = z.infer<typeof LayoutEdge>;
export const LayoutLabel = z.object({
  dx: z.number(), dy: z.number(), anchor: z.enum(['start', 'middle', 'end']), lines: z.number().int().min(1).optional(), pinned: z.boolean().optional(),
});
export type LayoutLabel = z.infer<typeof LayoutLabel>;
export const LayoutDoc = z.object({
  schemaVersion: z.literal(1), networkId: id,
  origin: z.enum(['generated', 'refined']).default('generated'),
  nodes: z.array(LayoutNode), edges: z.array(LayoutEdge), labels: z.record(z.string(), LayoutLabel).default({}),
});
export type LayoutDoc = z.infer<typeof LayoutDoc>;

/** Everything needed to show, route and edit one network. This is also the portable export format. */
export const Bundle = z.object({ network: NetworkDoc, geometry: GeometryDoc, layout: LayoutDoc });
export type Bundle = z.infer<typeof Bundle>;

export interface CatalogEntry {
  id: string; city: Names; country: string; names: Names; aliases: string[]; center: LonLat;
  modes: Mode[]; colors: string[]; operators: string[]; opened?: string;
  counts: { lines: number; stations: number; interchanges: number; services: number };
  coverage: Coverage; publishedTimes: number; hasMetro: boolean; updated: string;
  /** Open lines per kind of evidence, and the oldest and newest day the evidence is from. */
  evidence: { official: number; crossChecked: number; automatic: number; from?: string; to?: string };
}

export const segKey = (lineId: string, a: string, b: string) => (a < b ? `${lineId}|${a}|${b}` : `${lineId}|${b}|${a}`);

/** Bring an older export up to the current schema. Version 1 is the first, so this only checks the number. */
export function migrate(raw: unknown): unknown {
  const v = (raw as { schemaVersion?: number; network?: { schemaVersion?: number } } | null);
  const n = v?.network?.schemaVersion ?? v?.schemaVersion;
  if (n !== undefined && n > SCHEMA_VERSION) throw new Error(`This file uses schema ${n}, but this version of Nox Metro reads up to ${SCHEMA_VERSION}. Update Nox Metro first.`);
  return raw;
}
