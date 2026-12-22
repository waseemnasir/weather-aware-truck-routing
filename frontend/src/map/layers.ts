/** The map's sources and layers: the routes, their checkpoints, and trips not planned yet. */

import type {
  CircleLayerSpecification,
  ExpressionSpecification,
  LineLayerSpecification,
} from "@maplibre/maplibre-gl-style-spec";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { Plan, RoutePlan } from "../api/types";
import type { Position } from "../lib/geo";
import {
  EMPTY_COLLECTION,
  checkpointPoints,
  riskStarts,
  routeLines,
  tripArcs,
} from "../lib/mapData";
import { prefersStillness } from "../lib/motion";
import { RISK_COLOR } from "../lib/risk";

/** A light basemap that leaves the colour to the routes; free, no key needed. */
export const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

const INK = "#12201b";
const SIGN_GREEN = "#006747";
const CLEAR = "rgba(0, 103, 71, 0)";
const END = 2; // a stop beyond the end of a line, for lines that are drawn in full

export const SOURCES = { routes: "routes", checkpoints: "checkpoints", arcs: "arcs" } as const;

/**
 * Every route has its own road and checkpoint layers, of which only the selected route's
 * can be seen. Switching routes then only changes opacity, which MapLibre does at once;
 * changing a filter would send all lines through its worker again.
 */
const SLOTS = [0, 1, 2]; // the planner compares at most three routes
const casing = (slot: number) => `route-${slot}-casing`;
const road = (slot: number) => `route-${slot}-road`;
const stops = (slot: number) => `route-${slot}-checkpoints`;

const OTHER_ROUTES = "other-routes";
const OTHER_STOPS = "other-checkpoints";
const ARCS = "arcs";
const COMET = "arcs-comet";

export const HIT_AREA = "route-hit-area";
export const CHECKPOINT_LAYERS = [OTHER_STOPS, ...SLOTS.map(stops)];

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

type Size = number | ExpressionSpecification;

/** One size for a whole trip on screen, another for a close look at the road. */
const byZoom = (far: Size, near: Size): ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  4,
  far,
  9,
  near,
];

const greyRoad: LineLayerSpecification["paint"] = {
  "line-gradient": upTo("#74827c", 1),
  "line-width": byZoom(["case", hovered, 5.5, 3.5], ["case", hovered, 8, 5.5]),
  "line-opacity": ["case", hovered, 1, 0.7],
};
const smallStop: CircleLayerSpecification["paint"] = {
  "circle-radius": byZoom(["case", hovered, 6, 2.5], ["case", hovered, 8, 4.5]),
  "circle-color": riskColor,
  "circle-stroke-color": "#ffffff",
  "circle-stroke-width": 1,
  "circle-opacity": 0,
  "circle-stroke-opacity": 0,
};

export function addTripLayers(map: MapLibreMap): void {
  const withLength = { type: "geojson", data: EMPTY_COLLECTION, lineMetrics: true } as const;
  map.addSource(SOURCES.arcs, withLength);
  map.addSource(SOURCES.routes, withLength);
  map.addSource(SOURCES.checkpoints, { type: "geojson", data: EMPTY_COLLECTION });

  map.addLayer({
    id: ARCS,
    type: "line",
    source: SOURCES.arcs,
    layout: rounded,
    paint: { "line-color": SIGN_GREEN, "line-width": 3, "line-opacity": 0.4 },
  });
  map.addLayer({
    id: COMET,
    type: "line",
    source: SOURCES.arcs,
    layout: rounded,
    paint: { "line-width": 6, "line-gradient": upTo(CLEAR, 1) },
  });

  map.addLayer({
    id: OTHER_ROUTES,
    type: "line",
    source: SOURCES.routes,
    layout: rounded,
    paint: greyRoad,
  });
  map.addLayer({
    id: OTHER_STOPS,
    type: "circle",
    source: SOURCES.checkpoints,
    paint: smallStop,
  });

  // A dark road with the risk painted down its middle stays readable on top of the heatmap,
  // which uses the same colours.
  for (const slot of SLOTS) {
    const filter: ExpressionSpecification = ["==", ["get", "slot"], slot];
    map.addLayer({
      id: casing(slot),
      type: "line",
      source: SOURCES.routes,
      filter,
      layout: rounded,
      paint: { "line-gradient": upTo(INK, 0), "line-width": byZoom(7, 12), "line-opacity": 0 },
    });
    map.addLayer({
      id: road(slot),
      type: "line",
      source: SOURCES.routes,
      filter,
      layout: rounded,
      paint: { "line-gradient": upTo(INK, 0), "line-width": byZoom(4, 7), "line-opacity": 0 },
    });
    map.addLayer({
      id: stops(slot),
      type: "circle",
      source: SOURCES.checkpoints,
      filter,
      paint: {
        "circle-radius": byZoom(["case", hovered, 7, 3], ["case", hovered, 10, 6]),
        "circle-color": riskColor,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": byZoom(1.25, 2),
        "circle-opacity": 0,
        "circle-stroke-opacity": 0,
      },
    });
  }

  // A wide invisible line over every route, so routes are easy to hover and click.
  map.addLayer({
    id: HIT_AREA,
    type: "line",
    source: SOURCES.routes,
    paint: { "line-color": "#000000", "line-opacity": 0, "line-width": 20 },
  });

  warmUp(map);
}

/**
 * Draws a line, a dot and a picture that nobody can see, the way the trip will be drawn.
 *
 * The first drawing of each kind makes the browser compile a shader, which can take a tenth
 * of a second: better while the page loads than when the roads and the weather should move.
 */
function warmUp(map: MapLibreMap): void {
  const [west, north] = map.getCenter().toArray();
  const [east, south] = [west + 1, north - 1];
  const corners: Position[] = [
    [west, north],
    [east, north],
    [east, south],
    [west, south],
  ];
  map.addSource("warm-up", {
    type: "geojson",
    data: { type: "LineString", coordinates: corners },
    lineMetrics: true,
  });
  map.addSource("warm-up-picture", {
    type: "canvas",
    canvas: document.createElement("canvas"), // empty, so see-through
    animate: false,
    coordinates: corners as [Position, Position, Position, Position],
  });
  map.addLayer({
    id: "warm-up-line",
    type: "line",
    source: "warm-up",
    layout: rounded,
    paint: { ...greyRoad, "line-gradient": upTo(CLEAR, 1) },
  });
  map.addLayer({
    id: "warm-up-dots",
    type: "circle",
    source: "warm-up",
    paint: { ...smallStop, "circle-opacity": 0.01 }, // at 0 it would not be drawn at all
  });
  map.addLayer({ id: "warm-up-picture", type: "raster", source: "warm-up-picture" });
  map.once("idle", () => {
    for (const id of ["warm-up-line", "warm-up-dots", "warm-up-picture"]) map.removeLayer(id);
    for (const id of ["warm-up", "warm-up-picture"]) map.removeSource(id);
  });
}

export function setPlanData(map: MapLibreMap, plan: Plan | undefined): void {
  const data = {
    [SOURCES.routes]: plan ? routeLines(plan) : EMPTY_COLLECTION,
    [SOURCES.checkpoints]: plan ? checkpointPoints(plan) : EMPTY_COLLECTION,
  };
  for (const [id, collection] of Object.entries(data)) {
    map.removeFeatureState({ source: id });
    map.getSource<GeoJSONSource>(id)?.setData(collection);
  }
}

/** Puts one route's road on top of the others, which stay grey. */
export function selectRoute(map: MapLibreMap, selected: number): void {
  for (const slot of SLOTS) {
    const opacity = slot === selected ? 1 : 0;
    map.setPaintProperty(casing(slot), "line-opacity", opacity);
    map.setPaintProperty(road(slot), "line-opacity", opacity);
    if (slot !== selected) setOpacity(map, stops(slot), 0);
  }
}

/** Draws the selected route from its origin up to `share` of the way. */
export function drawRoute(map: MapLibreMap, route: RoutePlan, slot: number, share: number): void {
  setGradient(map, casing(slot), upTo(INK, share));
  setGradient(map, road(slot), riskUpTo(route, share));
  if (share === 1) setOpacity(map, stops(slot), 1);
}

export function drawOtherRoutes(map: MapLibreMap, share: number): void {
  setGradient(map, OTHER_ROUTES, upTo("#74827c", share));
  setOpacity(map, OTHER_STOPS, share === 1 ? 0.8 : 0);
}

/** Curves for trips without routes: the examples, or the trip being filled in. */
export function setArcs(map: MapLibreMap, trips: [Position, Position][]): void {
  map.getSource<GeoJSONSource>(SOURCES.arcs)?.setData(tripArcs(trips));
}

const COMET_MS = 1500;
const COMET_TAIL = 0.4;

/** Sends a light along the arc, again and again, until the returned function is called. */
export function runComet(map: MapLibreMap): () => void {
  if (prefersStillness()) return () => {};
  const start = performance.now();
  let frame = requestAnimationFrame(function step(now) {
    const head = (((now - start) / COMET_MS) % 1) * (1 + COMET_TAIL);
    setGradient(map, COMET, comet(head));
    frame = requestAnimationFrame(step);
  });
  return () => {
    cancelAnimationFrame(frame);
    if (map.style) setGradient(map, COMET, upTo(CLEAR, 1)); // the whole map may be gone
  };
}

function setGradient(map: MapLibreMap, layer: string, gradient: ExpressionSpecification): void {
  map.setPaintProperty(layer, "line-gradient", gradient, { validate: false });
}

function setOpacity(map: MapLibreMap, layer: string, opacity: number): void {
  map.setPaintProperty(layer, "circle-opacity", opacity);
  map.setPaintProperty(layer, "circle-stroke-opacity", opacity);
}

/** One colour up to `share` of the line, and nothing after it. */
function upTo(color: string, share: number): ExpressionSpecification {
  return ["step", ["line-progress"], color, share < 1 ? share : END, CLEAR];
}

/** The route's risk colours up to `share` of the line, and nothing after it. */
function riskUpTo(route: RoutePlan, share: number): ExpressionSpecification {
  const [first, ...rest] = riskStarts(route);
  const steps: (number | string)[] = [];
  let last = 0;
  for (const { level, start } of rest) {
    if (start <= last || start >= share) continue; // stops must rise, up to where we are
    steps.push(start, RISK_COLOR[level]);
    last = start;
  }
  const color = RISK_COLOR[first?.level ?? "unknown"];
  return [
    "step",
    ["line-progress"],
    color,
    ...steps,
    share < 1 ? share : END,
    CLEAR,
  ] as ExpressionSpecification;
}

/** A light with its head at `head` and a tail behind it; past the end only the tail is left. */
function comet(head: number): ExpressionSpecification {
  const from = Math.max(0, head - COMET_TAIL);
  const to = Math.min(1, head);
  if (to - from < 0.01) return upTo(CLEAR, 1);
  const end = to < 0.99 ? [to + 0.005, CLEAR] : [];
  return [
    "interpolate",
    ["linear"],
    ["line-progress"],
    from,
    CLEAR,
    to,
    SIGN_GREEN,
    ...end,
  ] as ExpressionSpecification;
}
