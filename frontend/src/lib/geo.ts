import type { Plan, RoutePlan } from "../api/types";

export type Position = [number, number]; // [lon, lat]

const EARTH_RADIUS_KM = 6371.0088;

export function distanceKm([lon1, lat1]: Position, [lon2, lat2]: Position): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** The whole route line. Neighbouring segments share their end points; keep each once. */
export function routeCoordinates(route: RoutePlan): Position[] {
  return route.segments.flatMap((segment, i) =>
    i === 0 ? segment.coordinates : segment.coordinates.slice(1),
  );
}

export function planBounds(plan: Pick<Plan, "routes">): [Position, Position] | null {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const route of plan.routes) {
    for (const [lon, lat] of routeCoordinates(route)) {
      west = Math.min(west, lon);
      south = Math.min(south, lat);
      east = Math.max(east, lon);
      north = Math.max(north, lat);
    }
  }
  return Number.isFinite(west)
    ? [
        [west, south],
        [east, north],
      ]
    : null;
}

/**
 * Where to pin a route's label: the checkpoint in the middle half of the route
 * that lies farthest from every other route, so labels sit where routes differ.
 */
export function labelPosition(route: RoutePlan, others: RoutePlan[]): Position | null {
  const points: Position[] = route.checkpoints.map((c) => [c.lon, c.lat]);
  if (points.length === 0) return null;
  const middle = points[Math.floor(points.length / 2)]!;
  const otherPoints: Position[] = others.flatMap((other) =>
    other.checkpoints.map((c): Position => [c.lon, c.lat]),
  );
  if (otherPoints.length === 0) return middle;

  const candidates = points.slice(
    Math.floor(points.length * 0.25),
    Math.ceil(points.length * 0.75) + 1,
  );
  let best = middle;
  let bestGap = -1;
  for (const point of candidates) {
    const gap = Math.min(...otherPoints.map((other) => distanceKm(point, other)));
    if (gap > bestGap) {
      best = point;
      bestGap = gap;
    }
  }
  return best;
}
