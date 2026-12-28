/**
 * Step 4. Replace estimated running times and headways with timetable values from the operators' own data.
 *
 * For every pair of consecutive stops we take the mean departure-to-departure time over the trips of a typical weekday
 * (see official.ts), match both stops to stations by distance and name, and keep the value for lines that really have
 * that section. Raw feeds stay in .cache; only the derived per-section numbers are stored.
 */
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import type { NetworkDoc } from '../../src/core/schema.ts';
import { feedInfo, feedKey, feedRegister } from './feeds.ts';
import { CACHE, pool, readJson, writeJson } from './lib.ts';
import { sections } from './match.ts';
import { official } from './official.ts';

export interface PublishedTimes { network: string; feed: string; publisher: string; url: string; license: string; retrieved: string; segments: [line: string, from: string, to: string, sec: number][]; headways: Record<string, number>; /** Sections with much rarer trains than their line. */ rare: [line: string, from: string, to: string, headwaySec: number][]; stopsMatched: string; estimateError: number }
const only = process.argv.slice(2).filter((a) => !a.startsWith('--')), all = feedRegister(), feeds = all.filter((f) => !only.length || only.includes(f.network));
const S = join(CACHE, 'stage'), report: Record<string, unknown>[] = [];
if (!only.length) rmSync(join(S, 'times'), { recursive: true, force: true });
await pool(feeds, 4, async (f) => {
  const key = feedKey(f);
  try {
    const d = await official(f, all), info = await feedInfo(f), net = readJson<NetworkDoc>(join(S, `networks/${f.network}.json`)), types = new Set(f.types);
    const pairs = d.pairs.filter(([r]) => types.has(d.routes[r].type)); if (!pairs.length) return;
    const find = sections(net, d);
    const acc = new Map<string, { sum: number; n: number }>(), hw = new Map<string, number>();
    for (const [rid, a, b, sec, n, mid] of pairs) {
      if (!(sec >= 25 && sec <= 2400)) continue;
      const hit = find(rid, a, b); if (!hit) continue;
      for (const l of hit.lines) {
        const k = `${l}|${hit.from}|${hit.to}`, q = acc.get(k) ?? { sum: 0, n: 0 }; q.sum += sec * n; q.n += n; acc.set(k, q);
        if (hit.sure) hw.set(k, (hw.get(k) ?? 0) + mid);
      }
    }
    // TfL lists only the trains that leave from a terminus, so those that start part-way are missing in one direction. Trains come back, so the busier direction counts for both.
    if (key === 'tfl') for (const [k, v] of [...hw]) { const [l, a, b] = k.split('|'), r = `${l}|${b}|${a}`; if ((hw.get(r) ?? 0) < v && hw.has(r)) hw.set(r, v); }
    const segs: PublishedTimes['segments'] = []; let err = 0, errN = 0;
    for (const s of net.segments) { const q = acc.get(`${s.lineId}|${s.from}|${s.to}`); if (!q) continue; const sec = Math.round(q.sum / q.n); if ((s.meters ?? 0) / sec > 45) continue; segs.push([s.lineId, s.from, s.to, sec]); err += Math.abs(s.seconds - sec) / sec; errN++; }
    const headways: Record<string, number> = {};
    // Trains per section over the five hours from 10:00 to 15:00. The line gets its middle value, rare sections their own.
    const rare: PublishedTimes['rare'] = [], byLine = new Map<string, [string, number][]>();
    for (const [k, v] of hw) if (v > 0) { const l = k.slice(0, k.indexOf('|')); byLine.set(l, [...(byLine.get(l) ?? []), [k, 18000 / v]]); }
    for (const [l, v] of byLine) {
      v.sort((x, y) => x[1] - y[1]); const h = Math.round(v[v.length >> 1][1]); if (h < 60 || h > 3600) continue; headways[l] = h;
      for (const [k, x] of v) if (x > h * 1.4 && x >= h + 120) { const [, a, b] = k.split('|'); rare.push([l, a, b, Math.min(7200, Math.round(x))]); }
    }
    const out: PublishedTimes = { network: f.network, feed: key, publisher: f.publisher, url: info.url, license: info.license, retrieved: d.retrieved, segments: segs, headways, rare, stopsMatched: find.matched(), estimateError: errN ? +(err / errN).toFixed(3) : 0 };
    writeJson(join(S, `times/${f.network}~${key}.json`), out, false);
    report.push({ network: f.network, feed: key, day: d.day, stops: out.stopsMatched, segs: `${segs.length}/${net.segments.length}`, headways: Object.keys(headways).length, estErr: out.estimateError });
  } catch (e) { report.push({ network: f.network, feed: key, day: 'FAILED ' + String((e as Error).message).slice(0, 60) }); }
});
console.table(report.sort((a, b) => String(a.network).localeCompare(String(b.network))));
