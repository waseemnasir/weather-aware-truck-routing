/** Turns the forecast grid into pixels: blends it in time and space, then colours it. */

import type { HeatmapData, HeatmapMetric } from "../api/types";
import { RISK_COLOR, RISK_LEVELS } from "./risk";

const PIXELS_PER_CELL = 12;
const TOP_SEVERITY = RISK_LEVELS.length; // severities run from 0 up to (not including) 5
const RAMP_STEPS = 500; // 100 colours per risk level
const EDGE_BLEND = 0.08; // how much of a level is spent blending into the next colour

/** Opacity at the bottom and top of each level: calm weather barely tints the map. */
const OPACITY: [number, number][] = [
  [0.06, 0.36],
  [0.52, 0.6],
  [0.62, 0.68],
  [0.7, 0.76],
  [0.78, 0.84],
];

/** RGBA for every severity. Each level keeps its legend colour, with a narrow blend between. */
export const SEVERITY_RAMP: Uint8ClampedArray = (() => {
  const stops = RISK_LEVELS.flatMap((level, i) => {
    const rgb = [1, 3, 5].map((at) => parseInt(RISK_COLOR[level].slice(at, at + 2), 16));
    const [bottom, top] = OPACITY[i]!;
    return [
      { at: i + EDGE_BLEND, color: [...rgb, bottom * 255] },
      { at: i + 1 - EDGE_BLEND, color: [...rgb, top * 255] },
    ];
  });
  const ramp = new Uint8ClampedArray((RAMP_STEPS + 1) * 4);
  for (let step = 0; step <= RAMP_STEPS; step++) {
    const severity = (step / RAMP_STEPS) * TOP_SEVERITY;
    const next = stops.findIndex((stop) => stop.at >= severity);
    const after = stops[next === -1 ? stops.length - 1 : next]!;
    const before = stops[next === -1 ? stops.length - 1 : Math.max(0, next - 1)]!;
    const share = after.at > before.at ? (severity - before.at) / (after.at - before.at) : 0;
    for (let c = 0; c < 4; c++) {
      ramp[step * 4 + c] = before.color[c]! + (after.color[c]! - before.color[c]!) * share;
    }
  }
  return ramp;
})();

/** The ramp's colours as one number each, laid out like a canvas pixel (little-endian RGBA). */
const RAMP_RGB = Uint32Array.from(
  { length: RAMP_STEPS + 1 },
  (_, i) =>
    SEVERITY_RAMP[i * 4]! | (SEVERITY_RAMP[i * 4 + 1]! << 8) | (SEVERITY_RAMP[i * 4 + 2]! << 16),
);

const HOUR_MS = 3_600_000;
// Distances between a pixel and the forecast points around it, in grid cells.
const REACH = 1.6; // points farther away do not count
const FADE_FROM = 0.8; // the corridor starts to fade this far from its nearest point,
const FADE_TO = 1.5; // and is gone here

/** Web Mercator, from 0 to 1: the map's own projection, so the image lines up with it. */
function mercator([lon, lat]: [number, number]): [number, number] {
  const y = Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI;
  return [(lon + 180) / 360, (1 - y) / 2];
}

/**
 * The forecast, ready to paint at any moment.
 *
 * Every pixel is a weighted average of the points around it. The weight grows without
 * limit towards a point, so the colour at a checkpoint is exactly the checkpoint's own.
 * The weights never change and are worked out once; painting a frame is then a few
 * multiplications per pixel, which lets the time slider keep up with the hand.
 */
export class HeatmapField {
  readonly width: number;
  readonly height: number;
  private readonly data: HeatmapData;
  private readonly readings: { wind: Int16Array; rain: Int16Array; snow: Int16Array };
  private readonly lead: number; // hours from the first forecast hour to the departure
  private readonly severities: Float32Array; // per point, at the moment being painted
  private readonly pixels: Uint32Array; // the pixels inside the corridor
  private readonly fade: Float32Array; // 1 inside the corridor, falling to 0 at its edge
  // The points around pixel p are entries starts[p] to starts[p + 1] of these two lists.
  private readonly starts: Uint32Array;
  private readonly neighbors: Uint16Array;
  private readonly weights: Float32Array;

  constructor(data: HeatmapData) {
    this.data = data;
    this.readings = {
      wind: Int16Array.from(data.wind),
      rain: Int16Array.from(data.rain),
      snow: Int16Array.from(data.snow),
    };
    this.lead = (Date.parse(data.departure) - Date.parse(data.first_hour)) / HOUR_MS;
    this.severities = new Float32Array(data.points.length);

    const { west, north, east, south } = data.bounds;
    const [left, top] = mercator([west, north]);
    const [right, bottom] = mercator([east, south]);
    const cell = data.cell_deg / 360;
    const cols = Math.round((right - left) / cell);
    const rows = Math.round((bottom - top) / cell);
    this.width = cols * PIXELS_PER_CELL;
    this.height = rows * PIXELS_PER_CELL;

    // Positions in cells from the top left, and which points lie in each cell.
    const places = data.points.map((point) => {
      const [x, y] = mercator(point);
      return { x: (x - left) / cell, y: (y - top) / cell };
    });
    const inCell: number[][] = Array.from({ length: cols * rows }, () => []);
    places.forEach(({ x, y }, point) => inCell[Math.floor(y) * cols + Math.floor(x)]?.push(point));

    const pixels: number[] = [];
    const fade: number[] = [];
    const starts: number[] = [0];
    const neighbors: number[] = [];
    const weights: number[] = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const nearby: number[] = [];
        for (let r = Math.max(0, row - 2); r <= Math.min(rows - 1, row + 2); r++) {
          for (let c = Math.max(0, col - 2); c <= Math.min(cols - 1, col + 2); c++) {
            nearby.push(...inCell[r * cols + c]!);
          }
        }
        if (nearby.length === 0) continue;
        for (let py = 0; py < PIXELS_PER_CELL; py++) {
          const y = row + (py + 0.5) / PIXELS_PER_CELL;
          for (let px = 0; px < PIXELS_PER_CELL; px++) {
            const x = col + (px + 0.5) / PIXELS_PER_CELL;
            let nearest = Infinity;
            let total = 0;
            const first = weights.length;
            for (const point of nearby) {
              const place = places[point]!;
              const distance = Math.hypot(place.x - x, place.y - y);
              if (distance >= REACH) continue;
              nearest = Math.min(nearest, distance);
              // Franke and Little's weights: huge up close, fading to nothing at REACH.
              const weight = ((REACH - distance) / (REACH * Math.max(distance, 0.02))) ** 2;
              neighbors.push(point);
              weights.push(weight);
              total += weight;
            }
            const outside = Math.min(1, Math.max(0, (nearest - FADE_FROM) / (FADE_TO - FADE_FROM)));
            if (outside === 1) {
              neighbors.length = weights.length = first;
              continue;
            }
            for (let i = first; i < weights.length; i++) weights[i]! /= total;
            pixels.push((row * PIXELS_PER_CELL + py) * this.width + col * PIXELS_PER_CELL + px);
            fade.push(1 - outside * outside * (3 - 2 * outside));
            starts.push(weights.length);
          }
        }
      }
    }
    this.pixels = Uint32Array.from(pixels);
    this.fade = Float32Array.from(fade);
    this.starts = Uint32Array.from(starts);
    this.neighbors = Uint16Array.from(neighbors);
    this.weights = Float32Array.from(weights);
  }

  /**
   * Severity at each point, `hour` hours after departure; NaN = no forecast.
   *
   * It follows the checkpoints' rule: wind moves gradually from hour to hour, rain and
   * snow are whatever falls during the clock hour. For playback, `smooth` lets rain and
   * snow glide as well, so the animation does not jump every time the clock strikes.
   */
  severitiesAt(metric: HeatmapMetric, hour: number, smooth = false): Float32Array {
    const { severity, points } = this.data;
    const { wind, rain, snow } = this.readings;
    const count = points.length;
    const lastHour = wind.length / count - 1;
    const since = Math.min(Math.max(hour + this.lead, 0), lastHour);
    const now = Math.floor(since);
    const share = since - now;
    const here = now * count;
    const next = Math.min(now + 1, lastHour) * count;

    const falling = (values: Int16Array, table: number[], point: number): number => {
      const current = lookUp(table, values[here + point]!);
      if (!smooth) return current;
      const later = lookUp(table, values[next + point]!);
      return Number.isNaN(later) ? current : current + (later - current) * share;
    };
    for (let point = 0; point < count; point++) {
      let worst = -1;
      if (metric === "overall" || metric === "wind") {
        const from = wind[here + point]!;
        const to = wind[next + point]!;
        worst = lookUp(severity.wind, from < 0 || to < 0 ? from : from + (to - from) * share);
      }
      if (metric === "overall" || metric === "rain") {
        worst = Math.max(worst, falling(rain, severity.rain, point));
      }
      if (metric === "overall" || metric === "snow") {
        worst = Math.max(worst, falling(snow, severity.snow, point));
      }
      this.severities[point] = worst;
    }
    return this.severities;
  }

  /** Paints the corridor into RGBA pixels (width x height); everything else stays clear. */
  paint(metric: HeatmapMetric, hour: number, rgba: Uint8ClampedArray, smooth = false): void {
    const severities = this.severitiesAt(metric, hour, smooth);
    const { pixels, fade, starts, neighbors, weights } = this;
    const out = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4);
    for (let p = 0; p < pixels.length; p++) {
      let sum = 0;
      let known = 0;
      for (let i = starts[p]!; i < starts[p + 1]!; i++) {
        const severity = severities[neighbors[i]!]!;
        if (severity >= 0) {
          sum += severity * weights[i]!;
          known += weights[i]!;
        }
      }
      if (known === 0) {
        out[pixels[p]!] = 0; // no forecast around here
        continue;
      }
      const step = Math.round((sum / known / TOP_SEVERITY) * RAMP_STEPS);
      const alpha = Math.round(SEVERITY_RAMP[step * 4 + 3]! * fade[p]!);
      out[pixels[p]!] = RAMP_RGB[step]! | (alpha << 24);
    }
  }
}

/** Severity of a reading; readings beyond the table are as severe as its last entry. */
function lookUp(table: number[], reading: number): number {
  return reading < 0 ? NaN : table[Math.min(Math.round(reading), table.length - 1)]!;
}
