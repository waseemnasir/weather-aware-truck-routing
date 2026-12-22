/** GeoJSON for the map, built from a plan. */

import type { FeatureCollection, LineString, Point } from "geojson";
import type { Plan, RoutePlan } from "../api/types";
import { arcBetween, mercator, routeCoordinates, type Position } from "./geo";
import type { SegmentLevel } from "./risk";

export const EMPTY_COLLECTION: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Checkpoint feature ids must be numbers for MapLibre's feature state. */
export function checkpointFeatureId(routeIndex: number, checkpointIndex: number): number {
  return routeIndex * 10_000 + checkpointIndex;
}

export function routeLines(plan: Plan): FeatureCollection<LineString> {
  return {
    type: "FeatureCollection",
    features: plan.routes.map((route, i) => ({
      type: "Feature",
      id: i,
      properties: { route: route.id, slot: i },
      geometry: { type: "LineString", coordinates: routeCoordinates(route) },
    })),
  };
}

export function checkpointPoints(plan: Plan): FeatureCollection<Point> {
  return {
    type: "FeatureCollection",
    features: plan.routes.flatMap((route, slot) =>
      route.checkpoints.map((checkpoint) => ({
        type: "Feature" as const,
        id: checkpointFeatureId(slot, checkpoint.index),
        properties: {
          route: route.id,
          slot,
          index: checkpoint.index,
          level: checkpoint.risk?.level ?? ("unknown" as const),
        },
        geometry: { type: "Point" as const, coordinates: [checkpoint.lon, checkpoint.lat] },
      })),
    ),
  };
}

/** Curves between places, for trips that have no routes yet. */
export function tripArcs(trips: [Position, Position][]): FeatureCollection<LineString> {
  return {
    type: "FeatureCollection",
    features: trips.map(([from, to]) => ({
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: arcBetween(from, to) },
    })),
  };
}

/**
 * Where each stretch of equal risk starts along the route, from 0 to 1.
 *
 * MapLibre measures "line-progress" on its flat map, where a mile in the north is longer
 * than one in the south, so the miles of the plan would put the colours in the wrong place.
 */
export function riskStarts(
  route: Pick<RoutePlan, "segments">,
): { level: SegmentLevel; start: number }[] {
  const lengths = route.segments.map(({ coordinates }) => {
    const points = coordinates.map(mercator);
    return points
      .slice(1)
      .reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i]![0], y - points[i]![1]), 0);
  });
  const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
  let passed = 0;
  return route.segments.map(({ level }, i) => {
    const start = passed / total;
    passed += lengths[i]!;
    return { level, start };
  });
}
