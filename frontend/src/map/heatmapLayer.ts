/** Puts the painted forecast on the map, under the routes and the place names. */

import type { CanvasSource, Map as MapLibreMap } from "maplibre-gl";
import type { HeatmapData, HeatmapMetric } from "../api/types";
import { HeatmapField } from "../lib/heatmap";

const HEATMAP = "weather-heatmap"; // both the source and its layer

export class HeatmapPainter {
  readonly canvas = document.createElement("canvas");
  readonly data: HeatmapData;
  private readonly field: HeatmapField;
  private readonly image: ImageData;

  constructor(data: HeatmapData) {
    this.data = data;
    this.field = new HeatmapField(data);
    this.canvas.width = this.field.width;
    this.canvas.height = this.field.height;
    this.image = new ImageData(this.field.width, this.field.height);
  }

  paint(metric: HeatmapMetric, hour: number, smooth: boolean): void {
    this.field.paint(metric, hour, this.image.data, smooth);
    this.canvas.getContext("2d")?.putImageData(this.image, 0, 0);
  }
}

export function addHeatmapLayer(map: MapLibreMap, painter: HeatmapPainter): void {
  const { west, south, east, north } = painter.data.bounds;
  map.addSource(HEATMAP, {
    type: "canvas",
    canvas: painter.canvas,
    animate: false, // repainted on demand by showFrame, not on every screen refresh
    coordinates: [
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ],
  });
  const firstLabel = map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
  map.addLayer(
    { id: HEATMAP, type: "raster", source: HEATMAP, paint: { "raster-fade-duration": 0 } },
    firstLabel,
  );
}

export function removeHeatmapLayer(map: MapLibreMap): void {
  // The map may already be gone when the whole page unmounts.
  if (!map.style || !map.getLayer(HEATMAP)) return;
  map.removeLayer(HEATMAP);
  map.removeSource(HEATMAP);
}

/** Repaints the canvas for a moment and hands MapLibre exactly one new frame. */
export function showFrame(
  map: MapLibreMap,
  painter: HeatmapPainter,
  metric: HeatmapMetric,
  hour: number,
  smooth: boolean,
): void {
  painter.paint(metric, hour, smooth);
  const source = map.getSource<CanvasSource>(HEATMAP);
  source?.play();
  source?.pause();
}

export function setHeatmapVisible(map: MapLibreMap, visible: boolean): void {
  if (map.getLayer(HEATMAP)) {
    map.setLayoutProperty(HEATMAP, "visibility", visible ? "visible" : "none");
  }
}
