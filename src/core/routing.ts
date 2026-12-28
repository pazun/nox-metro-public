/**
 * Journey planner.
 *
 * Graph: one "on board" node per call of each directed service, plus one "alighted" node per (station, line) and one
 * "arrived on foot" node per station. Because riders are attached to a service and not just to a line, branches,
 * short workings, one-way loops and express patterns behave correctly: a train only goes where its service goes.
 * See docs/ROUTING.md.
 */
import { estimateHeadway, estimateRunSec } from './estimate.ts';
import { haversine } from './geo.ts';
import { fold } from './text.ts';
import { DAYS, type DayKind, type Timetable } from './timetable.ts';
import type { Mode, NetworkDoc, Service, Station, Transfer } from './schema.ts';

/** A moment to travel: day of the week (0 is Sunday) and minutes after midnight, in the city's own time. */
export interface When { weekday: number; minute: number }
export interface PlanOptions { stepFree?: boolean; excludeModes?: Mode[]; maxResults?: number; /** Used only with a timetable. Without it the planner assumes an ordinary weekday around noon. */ when?: When }
export interface RideLeg {
  kind: 'ride'; lineId: string; from: string; to: string; stations: string[]; seconds: number; waitSec: number;
  estimated: boolean; towards: string[]; /** Other lines whose trains make the same stops on this trip. */ also: string[]; loop?: 'clockwise' | 'anticlockwise'; serviceIds: string[];
  /** Only with a timetable and a time: minutes after midnight of the last train for this ride, and of the first one when the rider waits for it. */ lastTrain?: number; firstTrain?: number; allNight?: boolean;
}
export interface WalkLeg { kind: 'walk'; from: string; to: string; seconds: number; meters?: number; street: boolean; estimated: boolean; inferred: boolean }
/** A change of line inside one station has equal `from` and `to`. */
export type Leg = RideLeg | WalkLeg;
export type JourneyTag = 'fastest' | 'fewest-changes' | 'least-walking';
export interface Journey {
  legs: Leg[]; seconds: number; changes: number; stops: number; walkSec: number; tags: JourneyTag[];
  /** True when any part of the total is an estimate. Waiting time always is, so this is almost always true. */
  estimated: boolean; ridePublished: boolean;
  accessUnknown: string[]; accessBarriers: string[];
}
export type PlanError = 'same-station' | 'unknown-station' | 'not-open' | 'no-service' | 'disconnected' | 'not-step-free' | 'no-trains-now';
export interface PlanResult { journeys: Journey[]; error?: PlanError; stations?: string[]; /** With `no-trains-now`: the next minute after midnight at which the trip works again. */ next?: number }

interface Edge { to: number; sec: number; change: number; walk: number; info?: { board?: string; wait?: number; first?: number; walk?: Transfer | 'inside'; at?: string } }
interface Run { service: Service; calls: string[]; sec: number[]; est: boolean[]; /** Longest wait between trains on each section, where it differs from the line's. */ gap: number[]; /** Trains go round without ending: after the last call comes the second one. */ round: boolean }

export class Router {
  readonly net: NetworkDoc;
  readonly stations: Map<string, Station>;
  private runs: Run[] = [];
  private lineOf = new Map<string, NetworkDoc['lines'][0]>();
  private atStation = new Map<string, { run: number; i: number }[]>();
  private walks = new Map<string, { to: string; t: Transfer }[]>();
  private timetable?: Timetable;
  constructor(net: NetworkDoc, timetable?: Timetable) {
    this.net = net; this.timetable = timetable;
    this.stations = new Map(net.stations.map((s) => [s.id, s]));
    this.lineOf = new Map(net.lines.map((l) => [l.id, l]));
    const seg = new Map(net.segments.map((s) => [`${s.lineId}|${s.from}|${s.to}`, s]));
    for (const service of net.services) {
      const line = this.lineOf.get(service.lineId);
      if (!line || line.status !== 'open' || service.status !== 'open') continue;
      const calls: string[] = [], sec: number[] = [], est: boolean[] = [], gap: number[] = [];
      let acc = 0, e = false, g = 0, prev: string | null = null;
      for (const id of service.stations) {
        const st = this.stations.get(id);
        if (!st) continue;
        if (prev) {
          const s = seg.get(`${line.id}|${prev}|${id}`) ?? seg.get(`${line.id}|${id}|${prev}`);
          acc += s ? s.seconds : estimateRunSec(haversine(this.stations.get(prev)!.coord, st.coord), line.mode);
          e ||= !s || s.basis === 'estimated'; g = Math.max(g, s?.headwaySec ?? 0);
        }
        prev = id;
        // Trains run through unopened and closed stations without stopping.
        if (st.status !== 'open') continue;
        if (calls.length) { sec.push(acc); est.push(e); gap.push(g); }
        acc = 0; e = false; g = 0; calls.push(id);
      }
      if (calls.length < 2) continue;
      const run = this.runs.push({ service, calls, sec, est, gap, round: calls.length > 3 && calls[0] === calls.at(-1) }) - 1;
      calls.forEach((id, i) => { const l = this.atStation.get(id); if (l) l.push({ run, i }); else this.atStation.set(id, [{ run, i }]); });
    }
    for (const t of net.transfers) {
      if (this.stations.get(t.from)?.status !== 'open' || this.stations.get(t.to)?.status !== 'open') continue;
      for (const [a, b] of [[t.from, t.to], [t.to, t.from]]) { const l = this.walks.get(a); if (l) l.push({ to: b, t }); else this.walks.set(a, [{ to: b, t }]); }
    }
  }
  /** Stations a traveller means by the same name: Asakusa is one place, although four operators each have a station there. */
  private place(id: string): Set<string> {
    const names = (s: Station) => [s.names.en, s.names.local].filter(Boolean).map((x) => fold(x!)), own = names(this.stations.get(id)!), out = new Set([id]);
    for (const w of this.walks.get(id) ?? []) if (w.t.kind === 'in-station' && names(this.stations.get(w.to)!).some((x) => own.includes(x))) out.add(w.to);
    return out;
  }
  linesAt(id: string): string[] { return [...new Set((this.atStation.get(id) ?? []).map((x) => this.runs[x.run].service.lineId))]; }
  /** Half the usual gap between trains. `at` is a moment within the timetable, when one is known. */
  waitSec(lineId: string, at?: When): number {
    const l = this.lineOf.get(lineId)!, t = at && this.timetable?.gapSec(lineId, this.day(at.weekday), at.minute);
    return Math.min(900, Math.round((t ?? l.headwaySec ?? estimateHeadway(l.mode)) / 2));
  }
  private day(weekday: number): DayKind { return DAYS[weekday === 6 ? 1 : weekday === 0 ? 2 : 0]; }
  /**
   * Is there a train on this section at this moment? `wait` counts the seconds until the first one, `last` is the end of
   * service. Null when the last train has left. Undefined when no timetable covers the section.
   */
  private running(line: string, from: string, to: string, w: When): { wait: number; first?: number; last?: number; all?: boolean } | null | undefined {
    const t = this.timetable; if (!t) return undefined;
    // Trains after midnight belong to the day before.
    const late = t.span(line, from, to, this.day((w.weekday + 6) % 7)), now = t.span(line, from, to, this.day(w.weekday)); if (late === undefined && now === undefined) return undefined;
    if (late === 'all-night' && w.minute < 300) return { wait: 0, all: true }; if (Array.isArray(late) && w.minute + 1440 <= late[1] + 1) return { wait: 0, last: late[1] };
    if (now === 'all-night') return { wait: 0, all: true }; if (!now) return null;
    if (w.minute < now[0]) return { wait: Math.round((now[0] - w.minute) * 60), first: now[0], last: now[1] };
    if (w.minute > now[1] + 1) return null;
    const pause = t.pauses(line, from, to, this.day(w.weekday)).find(([a, b]) => w.minute > a + 1 && w.minute < b);
    return pause ? { wait: Math.round((pause[1] - w.minute) * 60), first: pause[1], last: now[1] } : { wait: 0, last: now[1] };
  }

  plan(from: string, to: string, opt: PlanOptions = {}): PlanResult {
    if (from === to) return { journeys: [], error: 'same-station' };
    const A = this.stations.get(from), B = this.stations.get(to);
    if (!A || !B) return { journeys: [], error: 'unknown-station', stations: [!A && from, !B && to].filter(Boolean) as string[] };
    const shut = [A, B].filter((s) => s.status !== 'open');
    if (shut.length) return { journeys: [], error: 'not-open', stations: shut.map((s) => s.id) };
    const dead = [A, B].filter((s) => !this.atStation.has(s.id) && !this.walks.has(s.id));
    if (dead.length) return { journeys: [], error: 'no-service', stations: dead.map((s) => s.id) };
    if (opt.stepFree) {
      const no = [A, B].filter((s) => s.wheelchair === 'no');
      if (no.length) return { journeys: [], error: 'not-step-free', stations: no.map((s) => s.id) };
    }
    if (!this.timetable) opt = { ...opt, when: undefined };
    const found = new Map<string, Journey>();
    const run = (perChange: number, ban?: string) => {
      const j = this.search(from, to, perChange, opt, ban);
      if (!j) return null;
      const key = j.legs.map((l) => (l.kind === 'ride' ? `${l.lineId}:${l.from}:${l.to}` : `w${l.to}`)).join('/');
      if (!found.has(key)) found.set(key, j);
      return found.get(key)!;
    };
    const fast = run(1);
    if (!fast && opt.when && this.search(from, to, 1, { ...opt, when: undefined })) {
      // Look ahead in half hours for the next time it works, up to the following evening.
      for (let m = 30; m <= 1440; m += 30) { const at = Math.floor((opt.when.minute + m) / 30) * 30, w = { weekday: (opt.when.weekday + Math.floor(at / 1440)) % 7, minute: at % 1440 }, j = this.search(from, to, 1, { ...opt, when: w }); if (j) { const f = j.legs.find((l): l is RideLeg => l.kind === 'ride')!; return { journeys: [], error: 'no-trains-now', next: f.firstTrain ?? w.minute }; } }
      return { journeys: [], error: 'no-trains-now' };
    }
    if (!fast) return { journeys: [], error: opt.stepFree && this.search(from, to, 1, { ...opt, stepFree: false }) ? 'not-step-free' : 'disconnected' };
    run(240); run(7200);
    for (const l of new Set(fast.legs.flatMap((l) => (l.kind === 'ride' ? [l.lineId] : [])))) run(120, l);
    let list = [...found.values()].sort((a, b) => a.seconds - b.seconds || a.changes - b.changes);
    const best = list[0], few = Math.min(...list.map((j) => j.changes));
    // Keep an alternative only when it is competitive, or when it saves a change.
    list = list.filter((j) => j === best || j.seconds <= best.seconds * 1.45 + 240 || (j.changes === few && j.changes < best.changes && j.seconds <= best.seconds * 2.2 + 600));
    list = list.filter((j, i) => !list.slice(0, i).some((k) => k.seconds <= j.seconds && k.changes <= j.changes && k.legs.length <= j.legs.length && sameLines(k, j)));
    list = list.slice(0, opt.maxResults ?? 4);
    list[0].tags.push('fastest');
    const fewest = Math.min(...list.map((j) => j.changes));
    list.find((j) => j.changes === fewest)!.tags.push('fewest-changes');
    if (list.length > 1) { const w = Math.min(...list.map((j) => j.walkSec)); const lw = list.filter((j) => j.walkSec === w); if (lw.length === 1 && !lw[0].tags.length) lw[0].tags.push('least-walking'); }
    return { journeys: list };
  }

  private search(from: string, to: string, perChange: number, opt: PlanOptions, ban?: string): Journey | null {
    // Node keys are interned lazily: b|run|i on board, a|station|line alighted, w|station on foot.
    const ids = new Map<string, number>(), keys: string[] = [];
    const node = (k: string) => { let n = ids.get(k); if (n === undefined) { n = keys.push(k) - 1; ids.set(k, n); } return n; };
    const cost: number[] = [], clock: number[] = [], prev: number[] = [], via: Edge[] = [], done: boolean[] = [];
    const heap = new Heap();
    const near = this.place(to), one = near.has(from), starts = one ? new Set([from]) : this.place(from), goals = one ? new Set([to]) : near;
    for (const s of starts) if (!opt.stepFree || s === from || this.stations.get(s)!.wheelchair !== 'no') { const n = node(`w|${s}`); cost[n] = 0; clock[n] = 0; heap.push(0, n); }
    const banned = new Set(opt.excludeModes ?? []);
    const blocked = (s: string) => !!opt.stepFree && this.stations.get(s)!.wheelchair === 'no';
    let goal = -1;
    /** The city's time after so many seconds of travel. */
    const after = (sec: number): When | undefined => { if (!opt.when) return undefined; const m = opt.when.minute + sec / 60; return { weekday: (opt.when.weekday + Math.floor(m / 1440)) % 7, minute: m % 1440 }; };
    const edges = (k: string, time: number): Edge[] => {
      const p = k.split('|'), out: Edge[] = [];
      if (p[0] === 'b') {
        const r = this.runs[+p[1]], i = +p[2];
        const n = i + 1 < r.calls.length ? i + 1 : r.round ? 1 : 0;
        // The last trains of the night often end short. A train that has gone past its last departure here goes no further.
        const w = i > 0 && n > 1 ? after(time) : undefined, on = w && this.running(r.service.lineId, r.calls[n - 1], r.calls[n], w);
        // A section with rarer trains than the one before costs the extra wait for a train that goes there.
        const base = this.waitSec(r.service.lineId, w), had = Math.max(base, Math.min(1800, r.gap[n - 2] / 2 || 0)), more = n > 1 ? Math.max(0, Math.min(1800, r.gap[n - 1] / 2) - had) : 0;
        if (n && on !== null && !(on && on.wait > 1200)) out.push({ to: node(`b|${p[1]}|${n}`), sec: r.sec[n - 1] + more, change: 0, walk: 0 });
        if (!blocked(r.calls[i]) || goals.has(r.calls[i])) out.push({ to: node(`a|${r.calls[i]}|${r.service.lineId}`), sec: 0, change: 0, walk: 0 });
        return out;
      }
      const st = p[1], line = p[0] === 'a' ? p[2] : null, s = this.stations.get(st)!;
      for (const { run, i } of this.atStation.get(st) ?? []) {
        const r = this.runs[run], l = r.service.lineId, lm = this.lineOf.get(l)!;
        if (i === r.calls.length - 1 || l === ban || banned.has(lm.mode)) continue;
        const inside = line === null ? 0 : line === l ? 20 : (s.interchangeSec ?? 150);
        const w = after(time + inside), on = w && this.running(l, st, r.calls[i + 1], w); if (on === null || (on && on.wait > 3600)) continue;
        const wait = on?.wait ? on.wait : Math.max(this.waitSec(l, w), Math.min(1800, Math.round(r.gap[i] / 2)));
        out.push({ to: node(`b|${run}|${i}`), sec: inside + wait, change: line === null ? 0 : 1, walk: inside, info: { board: l, wait, ...(on?.wait && { first: on.first }), ...(line !== null && { walk: 'inside' as const }), at: st } });
      }
      for (const { to: t, t: tr } of this.walks.get(st) ?? []) {
        if (blocked(t) || (opt.stepFree && tr.wheelchair === 'no')) continue;
        out.push({ to: node(`w|${t}`), sec: tr.seconds, change: starts.has(st) || goals.has(t) ? 0 : 1, walk: tr.seconds, info: { walk: tr } });
      }
      return out;
    };
    while (heap.size) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = true;
      const k = keys[u];
      const [kind, where] = k.split('|');
      if (kind !== 'b' && goals.has(where) && prev[u] !== undefined) { goal = u; break; }
      for (const e of edges(k, clock[u])) {
        const c = cost[u] + e.sec + e.change * perChange + e.walk * 0.1;
        if (cost[e.to] === undefined || c < cost[e.to] - 1e-9) { cost[e.to] = c; clock[e.to] = clock[u] + e.sec; prev[e.to] = u; via[e.to] = e; heap.push(c, e.to); }
      }
    }
    if (goal < 0) return null;
    const path: { key: string; e?: Edge }[] = [];
    for (let n = goal; n !== undefined; n = prev[n]) path.unshift({ key: keys[n], e: via[n] });
    return this.build(path, banned, after);
  }

  private build(path: { key: string; e?: Edge }[], banned: Set<Mode>, after: (sec: number) => When | undefined): Journey {
    const legs: Leg[] = [];
    let ride: RideLeg | null = null;
    for (const { key, e } of path) {
      const p = key.split('|');
      if (p[0] === 'b') {
        const r = this.runs[+p[1]], i = +p[2];
        if (e?.info?.board) {
          const st = r.calls[i];
          if (e.info.walk === 'inside') legs.push({ kind: 'walk', from: st, to: st, seconds: e.walk, street: false, estimated: this.stations.get(st)!.interchangeBasis !== 'published', inferred: false });
          ride = { kind: 'ride', lineId: r.service.lineId, from: st, to: st, stations: [st], seconds: 0, waitSec: e.info.wait ?? this.waitSec(r.service.lineId), ...(e.info.first !== undefined && { firstTrain: e.info.first }), estimated: false, towards: [], also: [], serviceIds: [r.service.id] };
          legs.push(ride);
        } else if (ride) { ride.stations.push(r.calls[i]); ride.to = r.calls[i]; ride.seconds += r.sec[i - 1]; ride.estimated ||= r.est[i - 1]; ride.waitSec = Math.max(ride.waitSec, Math.min(1800, Math.round(r.gap[i - 1] / 2))); }
      } else if (e?.info?.walk && e.info.walk !== 'inside') {
        const t = e.info.walk, to = p[1], from = t.from === to ? t.to : t.from;
        const last = legs.at(-1);
        if (last?.kind === 'walk' && last.from !== last.to) Object.assign(last, { to, seconds: last.seconds + t.seconds, meters: last.meters !== undefined && t.meters !== undefined ? last.meters + t.meters : undefined, street: last.street || t.kind === 'street', estimated: last.estimated || t.basis === 'estimated', inferred: last.inferred || t.evidence === 'inferred' });
        else legs.push({ kind: 'walk', from, to, seconds: t.seconds, meters: t.meters, street: t.kind === 'street', estimated: t.basis === 'estimated', inferred: t.evidence === 'inferred' });
      }
    }
    let time = 0;
    for (const l of legs) {
      if (l.kind === 'walk') { time += l.seconds; continue; }
      const w = after(time); this.direct(l, banned, w);
      if (w) {
        // The ride ends for the night when any section on the way does, seen from the moment of boarding.
        let ride = 0, last = Infinity, all = true, known = false; const run = this.runs.find((r) => r.service.id === l.serviceIds[0]);
        for (let i = 1; i < l.stations.length; i++) { const on = this.running(l.lineId, l.stations[i - 1], l.stations[i], after(time + l.waitSec + ride)!); if (on) { known = true; if (!on.all) { all = false; if (on.last !== undefined) last = Math.min(last, on.last - ride / 60); } } const k = run ? run.calls.findIndex((x, n) => x === l.stations[i - 1] && run.calls[n + 1] === l.stations[i]) : -1; ride += k >= 0 ? run!.sec[k] : l.seconds / (l.stations.length - 1); }
        if (known && all) l.allNight = true; else if (last < Infinity) l.lastTrain = Math.floor(last);
      }
      time += l.waitSec + l.seconds;
    }
    const rides = legs.filter((l): l is RideLeg => l.kind === 'ride'), walks = legs.filter((l): l is WalkLeg => l.kind === 'walk');
    const touched = [...new Set([...rides.flatMap((r) => [r.from, r.to])])];
    return {
      legs, tags: [], seconds: rides.reduce((s, l) => s + l.seconds + l.waitSec, 0) + walks.reduce((s, l) => s + l.seconds, 0),
      changes: Math.max(0, rides.length - 1), stops: rides.reduce((s, l) => s + l.stations.length - 1, 0), walkSec: walks.reduce((s, l) => s + l.seconds, 0),
      estimated: true, ridePublished: rides.length > 0 && rides.every((r) => !r.estimated),
      accessUnknown: touched.filter((s) => this.stations.get(s)!.wheelchair === 'unknown'), accessBarriers: touched.filter((s) => this.stations.get(s)!.wheelchair === 'no'),
    };
  }

  /** Every service of the line that makes this exact trip is a train the rider can take. */
  private direct(l: RideLeg, banned: Set<Mode>, at?: When) {
    const want = l.stations.join('>'), towards = new Set<string>(), services = new Set<string>(), also = new Set<string>(), others = new Set<string>();
    for (const { run } of this.atStation.get(l.from) ?? []) {
      const r = this.runs[run];
      const whole = `>${(r.round ? [...r.calls, ...r.calls.slice(1)] : r.calls).join('>')}>`;
      if (!whole.includes(`>${want}>`)) continue;
      if (at && l.stations.length > 1 && r.service.lineId !== l.lineId && this.running(r.service.lineId, l.stations[0], l.stations[1], at) === null) continue;
      if (r.service.lineId !== l.lineId) { if (!banned.has(this.lineOf.get(r.service.lineId)!.mode)) { also.add(r.service.lineId); if (!r.round) others.add(r.calls.at(-1)!); } continue; }
      services.add(r.service.id);
      const end = r.calls.at(-1)!;
      if (r.round) l.loop = this.spin(r.calls); else towards.add(end);
    }
    l.serviceIds = [...services]; l.towards = [...new Set([...towards, ...others])]; l.also = [...also];
    // Whichever comes first will do, so several lines together mean a shorter wait.
    if (also.size && l.firstTrain === undefined) l.waitSec = Math.round(1 / [l.waitSec, ...l.also.map((x) => this.waitSec(x, at))].reduce((s, w) => s + 1 / w, 0));
  }
  private spin(calls: string[]): 'clockwise' | 'anticlockwise' {
    let a = 0;
    for (let i = 1; i < calls.length; i++) { const p = this.stations.get(calls[i - 1])!.coord, q = this.stations.get(calls[i])!.coord; a += p[0] * q[1] - q[0] * p[1]; }
    return a < 0 ? 'clockwise' : 'anticlockwise';
  }
  /** Stations that can be reached from `from`; used by the validator and the editor. */
  reachable(from: string): Set<string> {
    const seen = new Set([from]), q = [from];
    while (q.length) {
      const s = q.pop()!;
      const go = (t: string) => { if (!seen.has(t)) { seen.add(t); q.push(t); } };
      for (const { run, i } of this.atStation.get(s) ?? []) for (const t of this.runs[run].calls.slice(i + 1)) go(t);
      for (const w of this.walks.get(s) ?? []) go(w.to);
    }
    return seen;
  }
}
/** The same trip on the same lines, or on lines that are interchangeable for it. */
const sameLines = (a: Journey, b: Journey) => {
  const f = (j: Journey) => j.legs.filter((l): l is RideLeg => l.kind === 'ride'), x = f(a), y = f(b);
  return x.length === y.length && x.every((l, i) => l.lineId === y[i].lineId || (l.from === y[i].from && l.to === y[i].to && l.also.includes(y[i].lineId)));
};

class Heap {
  private a: [number, number][] = [];
  get size() { return this.a.length; }
  push(k: number, v: number) {
    const a = this.a; let i = a.push([k, v]) - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop(): number {
    const a = this.a, top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) { let m = i; const l = 2 * i + 1, r = l + 1; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; }
    }
    return top[1];
  }
}
