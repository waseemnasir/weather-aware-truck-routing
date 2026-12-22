/** The map under the trip: OpenFreeMap's Positron in the app's own tones; free, no key needed. */

import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import type { Map as MapLibreMap } from "maplibre-gl";
import style from "./basemap.json";
import outlineUrl from "./outline.json?url";

/**
 * The style comes with the app, so a trip can be drawn at once, even while the map tiles are
 * slow or their server is down. Until they arrive, an outline of North America fills in.
 */
export const BASEMAP = {
  ...style,
  sources: {
    ...style.sources,
    // With no deeper zoom levels it is a single tile, and so appears in one piece.
    outline: { type: "geojson", data: outlineUrl, maxzoom: 0 },
  },
} as unknown as StyleSpecification;

/** Takes the outline away once there are tiles: from close by it is too coarse. */
export function retireOutline(map: MapLibreMap): void {
  map.on("sourcedata", function retire({ sourceId, tile, isSourceLoaded }) {
    if (sourceId !== "openmaptiles" || !tile || !isSourceLoaded) return;
    map.off("sourcedata", retire);
    map.setPaintProperty("outline-water", "fill-opacity", 0);
    map.setPaintProperty("outline-borders", "line-opacity", 0);
  });
}
