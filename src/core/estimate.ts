import type { Mode } from './schema.ts';

/**
 * Cruise speed (m/s), acceleration (m/s²), dwell with timetable slack (s), typical daytime headway (s).
 * Metro, light rail and commuter values are fitted to published timetables, every city weighing the same.
 * `npx tsx scripts/check-estimates.ts` measures the fit, and docs/ROUTING.md explains it.
 */
const P: Record<Mode, [number, number, number, number]> = {
  metro: [16, 0.9, 28, 300], light_rail: [19, 0.9, 54, 480], monorail: [15, 0.8, 30, 420], commuter: [21, 0.7, 50, 900], people_mover: [11, 0.9, 25, 240],
};
/** Running time between two stops from distance alone: accelerate, cruise, brake, then dwell. */
export function estimateRunSec(meters: number, mode: Mode): number {
  const [v, a, dwell] = P[mode];
  const ramp = (v * v) / a;
  const run = meters >= ramp ? meters / v + v / a : 2 * Math.sqrt(meters / a);
  return Math.max(45, Math.round(run + dwell));
}
export const estimateHeadway = (mode: Mode) => P[mode][3];
/** Walking inside or between stations at 1.1 m/s, with a fixed allowance for stairs and wayfinding. */
export const estimateWalkSec = (meters: number, street: boolean) => Math.max(street ? 180 : 120, Math.round(meters / 1.1 + (street ? 120 : 75)));
