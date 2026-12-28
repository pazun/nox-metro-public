/** Bring the stopping patterns of a line in step with the operator's timetable: expresses that run, and none that do not. */
export interface OfficialRun { ids: (string | null)[]; /** Trains on an ordinary weekday. */ n: number }
export interface PatternChange { add: string[][]; drop: number[] }
const key = (a: string, b: string) => `${a}|${b}`;
const hops = (s: string[]) => s.slice(1).map((x, i): [string, string] => [s[i], x]);

/**
 * `ours`: the runs we have. `runs`: the operator's. `midday(a, b)`: trains from a to b between 10:00 and 15:00.
 * Only the choice of stops changes. Every station and every stretch of track that we show stays.
 */
export function matchPatterns(ours: string[][], runs: OfficialRun[], midday: (a: string, b: string) => number): PatternChange {
  const none: PatternChange = { add: [], drop: [] }, total = runs.reduce((s, r) => s + r.n, 0); if (!total || !ours.length) return none;
  const official = new Map<string, number>(); for (const r of runs) for (let i = 1; i < r.ids.length; i++) { const [a, b] = [r.ids[i - 1], r.ids[i]]; if (a && b && a !== b) official.set(key(a, b), (official.get(key(a, b)) ?? 0) + r.n); }
  const known = new Set(ours.flat());
  /** Another run calls somewhere between the two, so a train that goes straight from a to b skips stops. */
  const skips = (a: string, b: string) => [...ours, ...runs.map((r) => r.ids)].some((s) => { const i = s.indexOf(a), j = s.indexOf(b); return i >= 0 && j - i > 1 && s.slice(i + 1, j).some((x) => x && known.has(x)); });
  const drop: number[] = [];
  for (const [i, s] of ours.entries()) {
    // One such hop could be a gap in the matching, so nothing of the run's own hops past stations may be in the timetable.
    const own = hops(s).filter(([a, b]) => skips(a, b) || skips(b, a)); if (!own.length || own.some(([a, b]) => official.has(key(a, b)) || official.has(key(b, a)))) continue;
    const left = ours.filter((_, j) => j !== i && !drop.includes(j)), at = new Set(left.flat()), linked = new Set(left.flatMap((x) => hops(x).map(([a, b]) => key(a, b))));
    if (s.every((x) => at.has(x)) && hops(s).every(([a, b]) => linked.has(key(a, b)) || own.some(([c, d]) => c === a && d === b))) drop.push(i);
  }
  const have = new Set(ours.filter((_, i) => !drop.includes(i)).flatMap((s) => hops(s).map(([a, b]) => key(a, b)))), add: string[][] = [];
  const common = (a: string, b: string) => (official.get(key(a, b)) ?? 0) >= Math.max(4, total * 0.03);
  // The way back of what was added, wherever the operator runs it too. Without it we would show a one-way express.
  const back = () => new Set(add.flatMap((s) => hops(s)).map(([a, b]) => key(b, a)).filter((k) => official.has(k) && !have.has(k)));
  for (const round of [1, 2]) { const owed = round > 1 ? back() : new Set<string>(); for (const r of [...runs].sort((a, b) => b.n - a.n)) {
    if (add.length >= 16 || (round === 1 && r.n < 4) || r.ids.some((x) => !x)) continue;
    const s = (r.ids as string[]).filter((x, i, a) => x !== a[i - 1]), fresh = hops(s).filter(([a, b]) => !have.has(key(a, b)));
    // A new hop has to skip stops of ours. Anything else is a difference in the track, which a person should look at.
    if (s.length < 3 || new Set(s).size < s.length - 1 || !fresh.length || !fresh.every(([a, b]) => skips(a, b))) continue;
    // Expresses come in many variants that differ further down the line, so it is the hop that has to be common, not the variant.
    if (round === 1 ? !fresh.every(([a, b]) => common(a, b)) || !hops(s).every(([a, b]) => midday(a, b) > 0) : !fresh.some(([a, b]) => owed.has(key(a, b))) || !fresh.every(([a, b]) => owed.has(key(a, b)) || common(a, b))) continue;
    add.push(s); for (const [a, b] of fresh) have.add(key(a, b));
  } }
  return { add, drop };
}
