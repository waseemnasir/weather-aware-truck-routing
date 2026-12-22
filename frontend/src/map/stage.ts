/** The part of the map that the panels leave free, and how the camera fills it. */

import type { Map as MapLibreMap, PaddingOptions } from "maplibre-gl";
import type { Bounds } from "../lib/geo";
import type { Box } from "../lib/labels";

const PIN_PX = 40; // the destination's pin stands this high above its place
const CONTROLS_PX = 64; // the buttons in the corner, and half a pin beside them

/** How far the panels reach over the map on each side. `stage` fills what they leave free. */
export function insets(map: MapLibreMap, stage: HTMLElement): Required<PaddingOptions> {
  const all = map.getContainer().getBoundingClientRect();
  const free = stage.getBoundingClientRect();
  return {
    top: free.top - all.top,
    right: all.right - free.right,
    bottom: all.bottom - free.bottom,
    left: free.left - all.left,
  };
}

/** Moves the camera until `bounds` fill the free part of the map. */
export function frame(
  map: MapLibreMap,
  stage: HTMLElement,
  bounds: Bounds,
  duration: number,
): void {
  map.resize(); // on phones the forecast panel may just have taken some of the map's height
  const { top, right, bottom, left } = insets(map, stage);
  const margin = Math.min(64, 0.1 * Math.min(stage.clientWidth, stage.clientHeight));
  const padding = {
    top: top + Math.max(margin, PIN_PX),
    right: right + Math.max(margin, CONTROLS_PX),
    bottom: bottom + margin,
    left: left + margin,
  };
  // Around a single place, show enough of the country to see where it is.
  const [[west, south], [east, north]] = bounds;
  const maxZoom = west === east && south === north ? 6 : 8.5;
  map.fitBounds(bounds, { padding, maxZoom, duration });
}

/** The boxes on the map that its buttons take. */
export function controlBoxes(map: MapLibreMap): Box[] {
  const all = map.getContainer();
  const { left, top } = all.getBoundingClientRect();
  return [...all.querySelectorAll(".maplibregl-ctrl")]
    .map((control) => control.getBoundingClientRect())
    .filter((box) => box.width > 0)
    .map((box) => ({
      left: box.left - left,
      top: box.top - top,
      right: box.right - left,
      bottom: box.bottom - top,
    }));
}
