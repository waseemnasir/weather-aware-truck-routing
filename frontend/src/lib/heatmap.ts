/** Turns the forecast grid into pixels: blends it in time and space, then colours it. */

import type { HeatmapData, HeatmapMetric } from "../api/types";
import { mercator } from "./geo";
import { RISK_COLOR, RISK_LEVELS } from "./risk";

const PIXELS_PER_CELL = 12;
const TOP_SEVERITY = RISK_LEVELS.length; // severities run from 0 up to (not including) 5
const STEPS_PER_LEVEL = 100;
const RAMP_STEPS = TOP_SEVERITY * STEPS_PER_LEVEL;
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

/** The ramp with one number per colour, laid out like a canvas pixel (little-endian RGBA). */
const RAMP_PIXELS = new Uint32Array(SEVERITY_RAMP.buffer);

const HOUR_MS = 3_600_000;
const REACH = 1.6; // points farther from a pixel than this many grid cells do not count
// The corridor fades out where the weights of the points around a pixel add up to less
// than this. The distance to the nearest point would do too, but it scallops the edge.
const FULL_WEIGHT = 0.35;

/** Which points every pixel of the corridor is mixed from, and how much of each. */
export interface PixelMix {
  width: number;
  height: number;
  pixels: Uint32Array; // the pixels inside the corridor
  fade: Float32Array; // 1 inside the corridor, falling to 0 at its edge
  // The points around pixel p are entries starts[p] to starts[p + 1] of these two lists.
  starts: Uint32Array;
  neighbors: Uint16Array;
  weights: Float32Array;
}

/**
 * Every pixel is a weighted average of the points around it. The weight grows without
 * limit towards a point, so the colour at a checkpoint is exactly the checkpoint's own.
 */
export function mixPixels({
  points,
  bounds,
  cell_deg,
}: Pick<HeatmapData, "points" | "bounds" | "cell_deg">): PixelMix {
  const [left, top] = mercator([bounds.west, bounds.north]);
  const [right, bottom] = mercator([bounds.east, bounds.south]);
  const cell = cell_deg / 360;
  const cols = Math.round((right - left) / cell);
  const rows = Math.round((bottom - top) / cell);
  const width = cols * PIXELS_PER_CELL;

  // Positions in cells from the top left, and which points lie in each cell.
  const places = points.map((point) => {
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
          let total = 0;
          const first = weights.length;
          for (const point of nearby) {
            const place = places[point]!;
            const distance = Math.hypot(place.x - x, place.y - y);
            if (distance >= REACH) continue;
            // Franke and Little's weights: huge up close, fading to nothing at REACH.
            const weight = ((REACH - distance) / (REACH * Math.max(distance, 0.02))) ** 2;
            neighbors.push(point);
            weights.push(weight);
            total += weight;
          }
          const inside = Math.min(1, total / FULL_WEIGHT);
          if (inside < 0.05) {
            neighbors.length = weights.length = first;
            continue;
          }
          for (let i = first; i < weights.length; i++) weights[i]! /= total;
          pixels.push((row * PIXELS_PER_CELL + py) * width + col * PIXELS_PER_CELL + px);
          fade.push(inside * inside * (3 - 2 * inside));
          starts.push(weights.length);
        }
      }
    }
  }
  return {
    width,
    height: rows * PIXELS_PER_CELL,
    pixels: Uint32Array.from(pixels),
    fade: Float32Array.from(fade),
    starts: Uint32Array.from(starts),
    neighbors: Uint16Array.from(neighbors),
    weights: Float32Array.from(weights),
  };
}

/**
 * The forecast, ready to paint at any moment.
 *
 * The mix of points in every pixel never changes. With it, painting a frame is a few
 * multiplications per pixel, which lets the time slider keep up with the hand.
 */
export class HeatmapField {
  private readonly data: HeatmapData;
  private readonly mix: PixelMix;
  private readonly readings: { wind: Int16Array; rain: Int16Array; snow: Int16Array };
  private readonly lead: number; // hours from the first forecast hour to the departure
  private readonly severities: Float32Array; // per point, at the moment being painted
  private readonly outgoing: Float32Array; // the same for the metric being switched away from

  constructor(data: HeatmapData, mix: PixelMix) {
    this.data = data;
    this.mix = mix;
    this.readings = {
      wind: Int16Array.from(data.wind),
      rain: Int16Array.from(data.rain),
      snow: Int16Array.from(data.snow),
    };
    this.lead = (Date.parse(data.departure) - Date.parse(data.first_hour)) / HOUR_MS;
    this.severities = new Float32Array(data.points.length);
    this.outgoing = new Float32Array(data.points.length);
  }

  /**
   * Severity at each point, `hour` hours after departure; NaN = no forecast.
   *
   * It follows the checkpoints' rule: wind moves gradually from hour to hour, rain and
   * snow are whatever falls during the clock hour. For playback, `smooth` lets rain and
   * snow glide as well, so the animation does not jump every time the clock strikes.
   */
  severitiesAt(
    metric: HeatmapMetric,
    hour: number,
    smooth = false,
    result = this.severities,
  ): Float32Array {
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
      result[point] = worst;
    }
    return result;
  }

  /**
   * How much of the corridor is at each risk level, for every hour after departure:
   * shares[hour][level], read in the middle of the hour. Only the even grid counts;
   * the checkpoints crowd along the roads and would tip the scales.
   */
  levelShares(metric: HeatmapMetric): number[][] {
    return Array.from({ length: this.data.hours }, (_, hour) => {
      const known = this.severitiesAt(metric, hour + 0.5)
        .subarray(0, this.data.grid_points)
        .filter((severity) => severity >= 0);
      const shares = RISK_LEVELS.map(() => 0);
      for (const severity of known) shares[Math.floor(severity)]! += 1 / known.length;
      return shares;
    });
  }

  /**
   * Paints the corridor into RGBA pixels (width x height); everything else stays clear.
   * `blend` is for the moment the driver switches metrics: the old picture melts into the new.
   */
  paint(
    metric: HeatmapMetric,
    hour: number,
    rgba: Uint8ClampedArray,
    smooth = false,
    blend?: { from: HeatmapMetric; share: number },
  ): void {
    const severities = this.severitiesAt(metric, hour, smooth);
    if (blend && blend.share < 1) {
      const before = this.severitiesAt(blend.from, hour, smooth, this.outgoing);
      for (let i = 0; i < severities.length; i++) {
        severities[i] = before[i]! + (severities[i]! - before[i]!) * blend.share;
      }
    }
    const { pixels, fade, starts, neighbors, weights } = this.mix;
    const out = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4);
    // This runs millions of times a second while the forecast plays, so it is kept bare.
    for (let p = 0, i = 0; p < pixels.length; p++) {
      const end = starts[p + 1]!;
      let severity = 0;
      for (; i < end; i++) severity += severities[neighbors[i]!]! * weights[i]!;
      if (Number.isNaN(severity)) severity = this.averageOfKnown(severities, p);
      if (Number.isNaN(severity)) {
        out[pixels[p]!] = 0; // no forecast anywhere around here
        continue;
      }
      const color = RAMP_PIXELS[Math.round(severity * STEPS_PER_LEVEL)]!;
      const strength = fade[p]!;
      out[pixels[p]!] =
        strength === 1 ? color : (color & 0xffffff) | (Math.round((color >>> 24) * strength) << 24);
    }
  }

  /** What the points around pixel `p` average to without those that have no forecast. */
  private averageOfKnown(severities: Float32Array, p: number): number {
    const { starts, neighbors, weights } = this.mix;
    let sum = 0;
    let known = 0;
    for (let i = starts[p]!; i < starts[p + 1]!; i++) {
      const severity = severities[neighbors[i]!]!;
      if (Number.isNaN(severity)) continue;
      sum += severity * weights[i]!;
      known += weights[i]!;
    }
    return sum / known; // NaN when none is known
  }
}

/** Severity of a reading; readings beyond the table are as severe as its last entry. */
function lookUp(table: number[], reading: number): number {
  return reading < 0 ? NaN : table[Math.min(Math.round(reading), table.length - 1)]!;
}
