import type { Plan, RoutePlan } from "../api/types";

export type Position = [number, number]; // [lon, lat]
export type Bounds = [southWest: Position, northEast: Position];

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

/** Compass direction from one nearby place to another, in degrees clockwise from north. */
export function heading([lon1, lat1]: Position, [lon2, lat2]: Position): number {
  const eastward = (lon2 - lon1) * Math.cos((lat1 * Math.PI) / 180);
  return (Math.atan2(eastward, lat2 - lat1) * 180) / Math.PI;
}

/** How much of the ground a pixel of the map covers. At zoom 0 the world is 512 pixels wide. */
export function kmPerPixel(zoom: number, lat: number): number {
  const parallelKm = 2 * Math.PI * EARTH_RADIUS_KM * Math.cos((lat * Math.PI) / 180);
  return parallelKm / (512 * 2 ** zoom);
}

/** Web Mercator, the plane the map is drawn on: 0 to 1 eastwards, and 0 to 1 southwards. */
export function mercator([lon, lat]: Position): [number, number] {
  const y = Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI;
  return [(lon + 180) / 360, (1 - y) / 2];
}

function fromMercator(x: number, y: number): Position {
  return [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
}

const ARC_POINTS = 48;
const ARC_BOW = 0.18; // how far an arc bends away from the straight line, by its length

/** A curve that bows north, for a trip whose roads are not known yet. */
export function arcBetween(from: Position, to: Position): Position[] {
  const [x1, y1] = mercator(from);
  const [x2, y2] = mercator(to);
  const bow = x2 >= x1 ? ARC_BOW : -ARC_BOW;
  const bendX = (x1 + x2) / 2 + bow * (y2 - y1);
  const bendY = (y1 + y2) / 2 - bow * (x2 - x1);
  return Array.from({ length: ARC_POINTS + 1 }, (_, i) => {
    const t = i / ARC_POINTS;
    const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2];
    return fromMercator(a * x1 + b * bendX + c * x2, a * y1 + b * bendY + c * y2);
  });
}

/** The whole route line. Neighbouring segments share their end points; keep each once. */
export function routeCoordinates(route: RoutePlan): Position[] {
  return route.segments.flatMap((segment, i) =>
    i === 0 ? segment.coordinates : segment.coordinates.slice(1),
  );
}

export function boundsOf(positions: Position[]): Bounds | null {
  if (positions.length === 0) return null;
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of positions) {
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
  }
  return [
    [west, south],
    [east, north],
  ];
}

export function planBounds(plan: Pick<Plan, "routes">): Bounds | null {
  return boundsOf(plan.routes.flatMap(routeCoordinates));
}

/**
 * Where to pin the routes' labels. `sizes` are theirs, in Mercator units like the map.
 *
 * A label goes where its route lies farthest from the others. If it would cover an
 * earlier label there, it moves to the best place where it does not.
 */
export function labelPositions(
  routes: RoutePlan[],
  sizes: [width: number, height: number][],
): (Position | null)[] {
  const placed: { x: number; y: number; width: number; height: number }[] = [];
  return routes.map((route, i) => {
    const [width, height] = sizes[i]!;
    let best: Position | null = null;
    let bestRoom = 0; // 1 or more is clear of every label, less than 1 covers one
    for (const spot of labelSpots(
      route,
      routes.filter((other) => other !== route),
    )) {
      const [x, y] = mercator(spot);
      const room = Math.min(
        ...placed.map((label) =>
          Math.max(
            (2 * Math.abs(x - label.x)) / (width + label.width),
            (2 * Math.abs(y - label.y)) / (height + label.height),
          ),
        ),
      );
      if (room > bestRoom || !best) [best, bestRoom] = [spot, room];
      if (room >= 1) break;
    }
    if (best) {
      const [x, y] = mercator(best);
      placed.push({ x, y, width, height });
    }
    return best;
  });
}

/** Checkpoints in the middle half of a route, those farthest from the other routes first. */
function labelSpots(route: RoutePlan, others: RoutePlan[]): Position[] {
  const at = ({ checkpoints }: RoutePlan) => checkpoints.map((c): Position => [c.lon, c.lat]);
  const points = at(route);
  const elsewhere = others.flatMap(at).map(mercator);
  if (elsewhere.length === 0) return points.slice(Math.floor(points.length / 2));
  return points
    .slice(Math.floor(points.length * 0.25), Math.ceil(points.length * 0.75) + 1)
    .map((point) => {
      const [x, y] = mercator(point);
      let gap = Infinity; // squared: long trips have half a million pairs to go through
      for (const [otherX, otherY] of elsewhere) {
        gap = Math.min(gap, (x - otherX) ** 2 + (y - otherY) ** 2);
      }
      return { point, gap };
    })
    .sort((a, b) => b.gap - a.gap)
    .map(({ point }) => point);
}
