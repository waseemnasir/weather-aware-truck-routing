import type { Plan, RoutePlan } from "../api/types";
import { interpolate } from "./interpolate";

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

/** `count` places at equal steps along a line, equal as the map draws them. */
export function evenlyAlong(line: Position[], count: number): Position[] {
  const points = line.map(mercator);
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    const [[x1, y1], [x2, y2]] = [points[i - 1]!, points[i]!];
    along.push(along[i - 1]! + Math.hypot(x2 - x1, y2 - y1));
  }
  const lons = line.map(([lon]) => lon);
  const lats = line.map(([, lat]) => lat);
  return Array.from({ length: count }, (_, i) => {
    const at = (i / (count - 1)) * along[along.length - 1]!;
    return [interpolate(along, lons, at), interpolate(along, lats, at)];
  });
}
