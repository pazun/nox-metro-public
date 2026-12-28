/**
 * Corrections to the source data that were checked against an operator, each with its reason and source.
 * They live in data/catalog/corrections.json and are applied on every run. One that no longer fits is reported, so it can be removed.
 */
import { join } from 'node:path';
import type { LonLat } from '../../src/core/schema.ts';
import { DATA, readJson } from './lib.ts';

export interface Correction {
  network: string; line?: string;
  /** insert: add a skipped call. remove: take a call out. drop-patterns: delete runs that call there. mirror: add the return run of runs that end or start there. cut: end runs at the station, dropping the side towards `skips`. add-run: add a pattern missing from the source, in both directions, along `stops`. transfer: people can walk between the two stations of `between`, through a passage or, with `walk: street`, outside the gates. */
  do: 'insert' | 'remove' | 'drop-patterns' | 'mirror' | 'cut' | 'transfer' | 'add-station' | 'rename' | 'add-run';
  station: string; between?: [string, string]; walk?: 'street'; skips?: string[]; stops?: string[]; name?: string; en?: string; coord?: LonLat; wikidata?: string; why: string; source: string; checked: string;
}
export const corrections = () => readJson<Correction[]>(join(DATA, 'catalog/corrections.json'));
type Run = [string, string[]];

/** Apply one correction to the runs of a line. `at` finds a station id by name. Returns the new runs and how many changed. */
export function correctRuns(c: Correction, runs: Run[], at: (name: string) => string | undefined): { runs: Run[]; changed: number } {
  const id = at(c.station); let changed = 0;
  if (!id) return { runs, changed };
  if (c.do === 'add-run') {
    const seq = (c.stops ?? []).map(at);
    if (seq.length < 2 || seq.some((x) => !x)) return { runs, changed };
    const ids = seq as string[], key = `nox:${ids.join('-')}`;
    if (runs.some(([, s]) => s.join('>').includes(ids.join('>')))) return { runs, changed };
    return { runs: [...runs, [key, ids], [`${key}#return`, [...ids].reverse()]], changed: 2 };
  }
  if (c.do === 'drop-patterns') { const left = runs.filter(([, s]) => !s.includes(id)); return { runs: left, changed: runs.length - left.length }; }
  if (c.do === 'remove') return { runs: runs.map(([k, s]) => { if (!s.includes(id)) return [k, s] as Run; changed++; return [k, s.filter((x) => x !== id).filter((x, i, a) => x !== a[i - 1])] as Run; }).filter(([, s]) => s.length > 1), changed };
  if (c.do === 'insert') {
    const [a, b] = c.between!.map(at);
    if (!a || !b) return { runs, changed };
    return { runs: runs.map(([k, s]) => [k, s.flatMap((x, i) => { const p = s[i - 1]; if (i && ((p === a && x === b) || (p === b && x === a))) { changed++; return [id, x]; } return [x]; })] as Run), changed };
  }
  if (c.do === 'cut') {
    const beyond = at(c.skips![0]);
    return { runs: runs.map(([k, s]) => { const i = s.indexOf(id), j = beyond ? s.indexOf(beyond) : -1; if (i < 0 || j < 0) return [k, s] as Run; changed++; return [k, j > i ? s.slice(0, i + 1) : s.slice(i)] as Run; }).filter(([, s]) => s.length > 1), changed };
  }
  if (c.do === 'mirror') {
    const skip = (c.skips ?? []).map(at), have = new Set(runs.map(([, s]) => s.join('>'))), extra: Run[] = [];
    for (const [k, s] of runs) { if ((s[0] !== id && s.at(-1) !== id) || skip.some((x) => x && s.includes(x))) continue; const r = [...s].reverse(); if (!have.has(r.join('>'))) { extra.push([`${k}#return`, r]); changed++; } }
    return { runs: [...runs, ...extra], changed };
  }
  return { runs, changed };
}
