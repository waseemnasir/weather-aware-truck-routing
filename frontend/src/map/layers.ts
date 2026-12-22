/** The map's sources and layers for a trip plan, and how the selected route is shown. */

import type {
  ExpressionSpecification,
  FilterSpecification,
} from "@maplibre/maplibre-gl-style-spec";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { Plan } from "../api/types";
import {
  EMPTY_COLLECTION,
  checkpointPoints,
  riskSegments,
  routeLines,
  tripEnds,
} from "../lib/mapData";
import { RISK_COLOR } from "../lib/risk";

/** A light basemap that leaves the colour to the routes; free, no key needed. */
export const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

export const SOURCES = {
  lines: "route-lines",
  segments: "route-segments",
  checkpoints: "checkpoints",
  ends: "trip-ends",
} as const;

export const LAYERS = {
  otherRoutes: "other-routes",
  casing: "selected-route-casing",
  risk: "selected-route-risk",
  hitArea: "route-hit-area",
  otherCheckpoints: "other-checkpoints",
  checkpoints: "selected-checkpoints",
  ends: "trip-ends",
} as const;

const riskColor: ExpressionSpecification = [
  "match",
  ["get", "level"],
  "low",
  RISK_COLOR.low,
  "moderate",
  RISK_COLOR.moderate,
  "high",
  RISK_COLOR.high,
  "severe",
  RISK_COLOR.severe,
  "no_travel",
  RISK_COLOR.no_travel,
  RISK_COLOR.unknown,
];

const hovered: ExpressionSpecification = ["boolean", ["feature-state", "hover"], false];
const rounded = { "line-join": "round", "line-cap": "round" } as const;

export function addTripLayers(map: MapLibreMap): void {
  for (const id of Object.values(SOURCES)) {
    map.addSource(id, { type: "geojson", data: EMPTY_COLLECTION });
  }
  // Bottom to top: the other routes, the selected route, then the checkpoints.
  map.addLayer({
    id: LAYERS.otherRoutes,
    type: "line",
    source: SOURCES.lines,
    layout: rounded,
    paint: {
      "line-color": "#64748b",
      "line-width": ["case", hovered, 6, 4],
      "line-opacity": ["case", hovered, 0.9, 0.45],
    },
  });
  map.addLayer({
    id: LAYERS.casing,
    type: "line",
    source: SOURCES.lines,
    layout: rounded,
    paint: { "line-color": "#ffffff", "line-width": 11 },
  });
  map.addLayer({
    id: LAYERS.risk,
    type: "line",
    source: SOURCES.segments,
    layout: rounded,
    paint: { "line-color": riskColor, "line-width": 6 },
  });
  // A wide invisible line over every route, so routes are easy to hover and click.
  map.addLayer({
    id: LAYERS.hitArea,
    type: "line",
    source: SOURCES.lines,
    paint: { "line-color": "#000000", "line-opacity": 0, "line-width": 20 },
  });
  map.addLayer({
    id: LAYERS.otherCheckpoints,
    type: "circle",
    source: SOURCES.checkpoints,
    paint: {
      "circle-radius": ["case", hovered, 6, 4],
      "circle-color": riskColor,
      "circle-opacity": ["case", hovered, 1, 0.6],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1,
    },
  });
  map.addLayer({
    id: LAYERS.checkpoints,
    type: "circle",
    source: SOURCES.checkpoints,
    paint: {
      "circle-radius": ["case", hovered, 8, 5],
      "circle-color": riskColor,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2,
    },
  });
  map.addLayer({
    id: LAYERS.ends,
    type: "circle",
    source: SOURCES.ends,
    paint: {
      "circle-radius": 7,
      "circle-color": ["match", ["get", "kind"], "origin", "#0f172a", "#ffffff"],
      "circle-stroke-color": "#0f172a",
      "circle-stroke-width": 3,
    },
  });
  showRoute(map, null);
}

export function setPlanData(map: MapLibreMap, plan: Plan | undefined): void {
  const data = {
    [SOURCES.lines]: plan ? routeLines(plan) : EMPTY_COLLECTION,
    [SOURCES.segments]: plan ? riskSegments(plan) : EMPTY_COLLECTION,
    [SOURCES.checkpoints]: plan ? checkpointPoints(plan) : EMPTY_COLLECTION,
    [SOURCES.ends]: plan ? tripEnds(plan) : EMPTY_COLLECTION,
  };
  for (const [id, collection] of Object.entries(data)) {
    map.removeFeatureState({ source: id });
    map.getSource<GeoJSONSource>(id)?.setData(collection);
  }
}

/** Draws `routeId` in risk colours on top; the others stay grey underneath. */
export function showRoute(map: MapLibreMap, routeId: string | null): void {
  const selected: FilterSpecification = ["==", ["get", "route"], routeId ?? ""];
  const others: FilterSpecification = ["!=", ["get", "route"], routeId ?? ""];
  for (const id of [LAYERS.casing, LAYERS.risk, LAYERS.checkpoints]) map.setFilter(id, selected);
  for (const id of [LAYERS.otherRoutes, LAYERS.otherCheckpoints]) map.setFilter(id, others);
}
