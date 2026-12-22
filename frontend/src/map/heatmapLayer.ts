/** Puts the painted forecast on the map, under the routes and the place names. */

import type { CanvasSource, Map as MapLibreMap } from "maplibre-gl";
import type { Forecast } from "../api/queries";
import type { HeatmapData, HeatmapMetric } from "../api/types";
import { HeatmapField } from "../lib/heatmap";

const HEATMAP = "weather-heatmap"; // both the source and its layer
const FADE = { duration: 500, delay: 0 };

/** One picture of the forecast. */
export interface HeatmapFrame {
  metric: HeatmapMetric;
  hour: number;
  /** Lets rain and snow glide from hour to hour, for playback. */
  smooth: boolean;
  /** The metric being switched away from, and how far the switch has come. */
  blend: { from: HeatmapMetric; share: number };
}

export class HeatmapPainter {
  readonly canvas = document.createElement("canvas");
  readonly data: HeatmapData;
  private readonly field: HeatmapField;
  private readonly image: ImageData;

  constructor({ data, mix }: Forecast) {
    this.data = data;
    this.field = new HeatmapField(data, mix);
    this.canvas.width = mix.width;
    this.canvas.height = mix.height;
    this.image = new ImageData(mix.width, mix.height);
  }

  paint({ metric, hour, smooth, blend }: HeatmapFrame): void {
    this.field.paint(metric, hour, this.image.data, smooth, blend);
    this.canvas.getContext("2d")?.putImageData(this.image, 0, 0);
  }

  levelShares(metric: HeatmapMetric): number[][] {
    return this.field.levelShares(metric);
  }
}

/** `opacity` is where the layer starts: 0 to fade in, 1 to take over from the one before it. */
export function addHeatmapLayer(map: MapLibreMap, painter: HeatmapPainter, opacity: 0 | 1): void {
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
    {
      id: HEATMAP,
      type: "raster",
      source: HEATMAP,
      paint: {
        "raster-fade-duration": 0,
        "raster-opacity": opacity,
        "raster-opacity-transition": FADE,
      },
    },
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
export function showFrame(map: MapLibreMap, painter: HeatmapPainter, frame: HeatmapFrame): void {
  painter.paint(frame);
  const source = map.getSource<CanvasSource>(HEATMAP);
  source?.play();
  source?.pause();
}

export function setHeatmapVisible(map: MapLibreMap, visible: boolean): void {
  if (map.getLayer(HEATMAP)) map.setPaintProperty(HEATMAP, "raster-opacity", visible ? 1 : 0);
}
