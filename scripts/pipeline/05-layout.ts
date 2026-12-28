/**
 * Step 5. Generate schematic layouts in parallel processes. `--force` regenerates networks that already have one.
 * `--deep <id>...` spends more time on large networks: every setting gets its own process and the best diagram wins.
 */
import { fork } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { DEEP, drawGraph, generateLayout } from '../../src/core/layout/index.ts';
import { labelInputs } from '../../src/core/layout/export.ts';
import { labelTrouble, placeLabels } from '../../src/core/layout/labels.ts';
import { buildScene } from '../../src/core/layout/render.ts';
import type { GeometryDoc, NetworkDoc, LayoutDoc } from '../../src/core/schema.ts';
import { CACHE, readJson, writeJson } from './lib.ts';

const S = join(CACHE, 'stage');
if (process.send) {
  process.on('message', (task: string) => {
    const [id, v] = task.split('#');
    const net = readJson<NetworkDoc>(join(S, `networks/${id}.json`)), geo = readJson<GeometryDoc>(join(S, `geometry/${id}.json`));
    const t = Date.now();
    try {
      const r = generateLayout(net, geo, v ? { only: Number(v), budgetMs: 100_000 } : { budgetMs: 45_000 });
      writeJson(join(S, v ? `layouts-deep/${id}.${v}.json` : `layouts/${id}.json`), r.layout);
      // The best track is no use when the names around it cannot be told apart.
      const scene = v ? buildScene(net, r.layout) : null, muddle = scene ? labelTrouble(scene, placeLabels(scene, labelInputs(net, r.layout, scene, 'en'))) : 0; r.score += muddle * 5;
      process.send!({ id: task, muddle, ms: Date.now() - t, score: Math.round(r.score), tight: +r.tight.toFixed(1), crossings: r.crossings, nodes: r.layout.nodes.length });
    } catch (e) { process.send!({ id: task, error: String((e as Error).stack) }); }
  });
} else {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--')), deep = process.argv.includes('--deep'), force = process.argv.includes('--force') || only.length > 0;
  /** After a refresh a network may have new stations or links that its old layout does not draw. */
  const stale = (id: string) => {
    const net = readJson<NetworkDoc>(join(S, `networks/${id}.json`)), old = readJson<LayoutDoc>(join(S, `layouts/${id}.json`)), node = new Map(old.nodes.flatMap((n) => n.stations.map((s) => [s, n.id] as const))), next = new Map<string, string[]>();
    for (const e of old.edges) for (const l of e.lines) for (const [x, y] of [[e.a, e.b], [e.b, e.a]]) next.set(`${l}|${x}`, [...(next.get(`${l}|${x}`) ?? []), y]);
    // Trains that skip stops have no edge of their own, but the line must lead from one call to the next.
    const leads = (l: string, a: string, b: string) => { const seen = new Set([a]), q = [a]; for (let x = q.pop(); x; x = q.pop()) { if (x === b) return true; for (const y of next.get(`${l}|${x}`) ?? []) if (!seen.has(y)) { seen.add(y); q.push(y); } } return false; };
    // Interchanges found since then change which stations share a symbol.
    if (old.origin !== 'refined') { const g = drawGraph(net, null), key = (x: string[]) => [...x].sort().join('+'), had = new Set(old.nodes.map((x) => key(x.stations))); if (g.nodes.size !== old.nodes.length || [...g.nodes.values()].some((x) => !had.has(key(x.stations)))) return true; }
    const alive = new Set(net.stations.map((x) => x.id)); if (old.nodes.some((x) => x.stations.some((y) => !alive.has(y)))) return true;
    return net.services.some((s) => s.stations.some((x, i) => { const a = node.get(x), b = i ? node.get(s.stations[i - 1]) : a; return !a || !b || !leads(s.lineId, a, b); }));
  };
  const size = (id: string) => readJson<NetworkDoc>(join(S, `networks/${id}.json`)).stations.length;
  const ids = readdirSync(join(S, 'networks')).map((f) => f.replace('.json', '')).filter((id) => (!only.length || only.includes(id)) && (force || !existsSync(join(S, `layouts/${id}.json`)) || stale(id)));
  const queue = ids.map((id) => [id, size(id)] as const).sort((a, b) => b[1] - a[1]).flatMap(([id]) => deep ? Array.from({ length: DEEP }, (_, i) => `${id}#${i}`) : [id]);
  const out: any[] = [], t0 = Date.now(), total = queue.length;
  await Promise.all(Array.from({ length: Math.min(Math.max(1, Number(process.env.NOX_JOBS) || availableParallelism() - 2), queue.length) }, () => new Promise<void>((done) => {
    const p = fork(import.meta.filename, [], { execArgv: ['--import', 'tsx'] });
    const next = () => { const id = queue.shift(); if (id) p.send(id); else { p.disconnect(); done(); } };
    p.on('message', (m: any) => { out.push(m); if (m.error) console.error('FAILED', m.id, m.error); next(); });
    next();
  })));
  if (deep) for (const id of ids) { const best = out.filter((m) => !m.error && m.id.startsWith(`${id}#`)).sort((a, b) => a.score - b.score)[0]; if (best) { writeJson(join(S, `layouts/${id}.json`), readJson(join(S, `layouts-deep/${best.id.replace('#', '.')}.json`))); console.log(`${id}: setting ${best.id.split('#')[1]}, score ${best.score}, ${best.crossings} crossings, ${best.muddle} unclear names`); } }
  const bad = out.filter((m) => m.error);
  console.log(`${total} layouts in ${((Date.now() - t0) / 1000).toFixed(0)}s, ${bad.length} failed`);
  console.table(out.sort((a, b) => b.ms - a.ms).slice(0, 14));
  if (bad.length) process.exit(1);
}
