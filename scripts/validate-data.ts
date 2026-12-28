/** Data gate for CI: every committed network must parse, pass validation without errors and match the catalogue. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CatalogEntry } from '../src/core/schema.ts';
import { checkTimetable, type TimetableDoc } from '../src/core/timetable.ts';
import { parseBundle, validate } from '../src/core/validate.ts';

const D = join(import.meta.dirname, '../data'), read = (p: string) => JSON.parse(readFileSync(join(D, p), 'utf8'));
const catalog = new Map((read('catalog.json') as CatalogEntry[]).map((e) => [e.id, e]));
let failed = 0, warnings = 0, n = 0, tables = 0;
const fail = (id: string, m: string) => { failed++; console.error(`${id}: ${m}`); };
for (const f of readdirSync(join(D, 'networks')).filter((x) => x.endsWith('.json'))) {
  const id = f.slice(0, -5); n++;
  const { bundle, issues } = parseBundle({ network: read(`networks/${f}`), geometry: read(`geometry/${f}`), layout: read(`layouts/${f}`) });
  if (!bundle) { fail(id, issues.slice(0, 3).map((i) => i.message).join('; ')); continue; }
  const r = validate(bundle.network, bundle.layout), e = catalog.get(id);
  warnings += r.warnings;
  for (const i of r.issues.filter((x) => x.severity === 'error').slice(0, 5)) fail(id, i.message);
  if (bundle.network.id !== id || bundle.layout.networkId !== id || bundle.geometry.networkId !== id) fail(id, 'file name and network id differ');
  if (!bundle.network.sources.length) fail(id, 'no sources listed');
  for (const s of bundle.network.sources) if (!s.license) fail(id, `source ${s.id} has no licence`);
  if (!e) fail(id, 'missing from data/catalog.json'); else if (e.counts.stations !== bundle.network.stations.filter((s) => s.status === 'open').length) fail(id, 'catalogue counts are out of date; run the assemble step');
  if (existsSync(join(D, `timetables/${f}`))) { tables++; for (const m of checkTimetable(bundle.network, read(`timetables/${f}`) as TimetableDoc).slice(0, 5)) fail(id, `timetable: ${m}`); }
  catalog.delete(id);
}
if (existsSync(join(D, 'timetables'))) for (const f of readdirSync(join(D, 'timetables'))) if (!existsSync(join(D, `networks/${f}`))) fail(f, 'timetable without a network');
for (const id of catalog.keys()) fail(id, 'listed in the catalogue but has no network file');
console.log(`${n} networks and ${tables} timetables checked, ${failed} errors, ${warnings} warnings`);
process.exit(failed ? 1 : 0);
