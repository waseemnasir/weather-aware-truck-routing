/** Where the truck is along a route at a given moment. */

import type { Checkpoint, RoutePlan } from "../api/types";
import { distanceKm, heading, routeCoordinates, type Position } from "./geo";

export interface TruckProgress {
  position: Position;
  mile: number;
  /** Degrees clockwise from north. */
  heading: number;
  /** The checkpoint whose weather the truck is in; null once it has arrived. */
  checkpoint: Checkpoint | null;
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

/** `time` in ms since 1970; `truckKm` is the ground that the drawn truck covers on the map. */
type ProgressAt = (time: number, truckKm: number) => TruckProgress;

/**
 * Finds the truck's place on the route at any moment; after its arrival it stays at the
 * destination. Times come from the checkpoints' ETAs. The place is found along the drawn
 * line, so the truck never cuts a corner, and both its ends stay on the road.
 */
export function truckProgress(route: RoutePlan): ProgressAt | null {
  const line = routeCoordinates(route);
  const etas = route.checkpoints.map((checkpoint) => Date.parse(checkpoint.eta));
  const miles = route.checkpoints.map((checkpoint) => checkpoint.mile);
  if (line.length < 2 || etas.length < 2) return null;

  const along = [0];
  for (let i = 1; i < line.length; i++) {
    along.push(along[i - 1]! + distanceKm(line[i - 1]!, line[i]!));
  }
  const kmPerMile = along[along.length - 1]! / (miles[miles.length - 1]! || 1);
  const lons = line.map(([lon]) => lon);
  const lats = line.map(([, lat]) => lat);
  const placeAt = (km: number): Position => [
    interpolate(along, lons, km),
    interpolate(along, lats, km),
  ];

  return (time, truckKm) => {
    const mile = interpolate(etas, miles, time);
    const i = Math.min(lastAtOrBelow(miles, mile), miles.length - 2);
    const nearest = mile - miles[i]! < miles[i + 1]! - mile ? i : i + 1;
    const km = mile * kmPerMile;
    return {
      mile,
      position: placeAt(km),
      heading: heading(placeAt(km - truckKm / 2), placeAt(km + truckKm / 2)),
      checkpoint: time > etas[etas.length - 1]! ? null : route.checkpoints[nearest]!,
    };
  };
}
