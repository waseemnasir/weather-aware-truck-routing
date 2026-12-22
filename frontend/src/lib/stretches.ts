/** The route as stretches of equal risk, by mile and by time. */

import type { RoutePlan } from "../api/types";
import type { SegmentLevel } from "./risk";

export interface Stretch {
  level: SegmentLevel;
  fromMile: number;
  toMile: number;
  fromTime: number; // ms since 1970
  toTime: number;
}

/**
 * A checkpoint speaks for the road halfway to its neighbours, the same rule the API
 * counts miles by. Neighbours with the same level become one stretch.
 */
export function riskStretches(route: RoutePlan): Stretch[] {
  const stops = route.checkpoints.map((checkpoint) => ({
    level: checkpoint.risk?.level ?? ("unknown" as const),
    mile: checkpoint.mile,
    time: Date.parse(checkpoint.eta),
  }));
  const stretches: Stretch[] = [];
  stops.forEach((stop, i) => {
    const next = stops[i + 1] ?? stop;
    const toMile = (stop.mile + next.mile) / 2;
    const toTime = (stop.time + next.time) / 2;
    const last = stretches[stretches.length - 1];
    if (last?.level === stop.level) {
      last.toMile = toMile;
      last.toTime = toTime;
    } else {
      stretches.push({
        level: stop.level,
        fromMile: last?.toMile ?? stop.mile,
        toMile,
        fromTime: last?.toTime ?? stop.time,
        toTime,
      });
    }
  });
  return stretches;
}
