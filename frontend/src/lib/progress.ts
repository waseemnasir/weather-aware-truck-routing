/** Where the truck is along a route at a given moment. */

import type { RoutePlan } from "../api/types";
import { distanceKm, routeCoordinates, type Position } from "./geo";

export interface TruckProgress {
  position: Position;
  mile: number;
}

/** Index of the last value that is <= target; `values` must be ascending. */
function lastAtOrBelow(values: number[], target: number): number {
  let low = 0;
  let high = values.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (values[middle]! <= target) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Reads `ys` at `x`, linearly between the points of `xs`. */
function interpolate(xs: number[], ys: number[], x: number): number {
  const i = Math.min(lastAtOrBelow(xs, x), xs.length - 2);
  const span = xs[i + 1]! - xs[i]!;
  const share = span > 0 ? Math.min(1, Math.max(0, (x - xs[i]!) / span)) : 0;
  return ys[i]! + (ys[i + 1]! - ys[i]!) * share;
}

/**
 * A function from a moment (ms since 1970) to the truck's place on the route, or
 * null once it has arrived. Times come from the checkpoints' ETAs; the place is
 * found along the drawn line, so the truck never cuts a corner.
 */
export function truckProgress(route: RoutePlan): (time: number) => TruckProgress | null {
  const line = routeCoordinates(route);
  const etas = route.checkpoints.map((checkpoint) => Date.parse(checkpoint.eta));
  const miles = route.checkpoints.map((checkpoint) => checkpoint.mile);
  if (line.length < 2 || etas.length < 2) return () => null;

  const along = [0];
  for (let i = 1; i < line.length; i++) {
    along.push(along[i - 1]! + distanceKm(line[i - 1]!, line[i]!));
  }
  const kmPerMile = along[along.length - 1]! / (miles[miles.length - 1]! || 1);
  const lons = line.map(([lon]) => lon);
  const lats = line.map(([, lat]) => lat);

  return (time) => {
    if (time > etas[etas.length - 1]!) return null;
    const mile = interpolate(etas, miles, time);
    const km = mile * kmPerMile;
    return { mile, position: [interpolate(along, lons, km), interpolate(along, lats, km)] };
  };
}
