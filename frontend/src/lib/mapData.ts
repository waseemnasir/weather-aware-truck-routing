/** GeoJSON for the map, built from a plan. */

import type { FeatureCollection, LineString, Point } from "geojson";
import type { Plan } from "../api/types";
import { routeCoordinates } from "./geo";
import type { SegmentLevel } from "./risk";

export const EMPTY_COLLECTION: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Checkpoint feature ids must be numbers for MapLibre's feature state. */
export function checkpointFeatureId(routeIndex: number, checkpointIndex: number): number {
  return routeIndex * 10_000 + checkpointIndex;
}

export function routeLines(plan: Plan): FeatureCollection<LineString, { route: string }> {
  return {
    type: "FeatureCollection",
    features: plan.routes.map((route, i) => ({
      type: "Feature",
      id: i,
      properties: { route: route.id },
      geometry: { type: "LineString", coordinates: routeCoordinates(route) },
    })),
  };
}

export function riskSegments(
  plan: Plan,
): FeatureCollection<LineString, { route: string; level: SegmentLevel }> {
  return {
    type: "FeatureCollection",
    features: plan.routes.flatMap((route) =>
      route.segments.map((segment) => ({
        type: "Feature" as const,
        properties: { route: route.id, level: segment.level },
        geometry: { type: "LineString" as const, coordinates: segment.coordinates },
      })),
    ),
  };
}

export function checkpointPoints(
  plan: Plan,
): FeatureCollection<Point, { route: string; index: number; level: SegmentLevel }> {
  return {
    type: "FeatureCollection",
    features: plan.routes.flatMap((route, routeIndex) =>
      route.checkpoints.map((checkpoint) => ({
        type: "Feature" as const,
        id: checkpointFeatureId(routeIndex, checkpoint.index),
        properties: {
          route: route.id,
          index: checkpoint.index,
          level: checkpoint.risk?.level ?? ("unknown" as const),
        },
        geometry: { type: "Point" as const, coordinates: [checkpoint.lon, checkpoint.lat] },
      })),
    ),
  };
}

export function tripEnds(plan: Plan): FeatureCollection<Point, { kind: "origin" | "destination" }> {
  const line = plan.routes[0] ? routeCoordinates(plan.routes[0]) : [];
  const first = line[0];
  const last = line[line.length - 1];
  if (!first || !last) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { kind: "origin" },
        geometry: { type: "Point", coordinates: first },
      },
      {
        type: "Feature",
        properties: { kind: "destination" },
        geometry: { type: "Point", coordinates: last },
      },
    ],
  };
}
