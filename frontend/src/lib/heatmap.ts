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

/**
 * The forecast grid, ready to paint at any moment.
 *
 * Which cells a pixel lies between never changes, so it is worked out once.
 * Painting a frame is then four multiplications and one write per pixel, which
 * is what lets the time slider keep up with the hand.
 */
export class HeatmapField {
  readonly width: number;
  readonly height: number;
  private readonly data: HeatmapData;
  // Per cell, at the hour being painted. One extra slot stands for "outside the corridor".
  private readonly severities: Float32Array;
  private readonly pixels: Uint32Array; // the pixels with at least one cell nearby
  private readonly corners: Uint16Array; // the four cells around each of those pixels
  private readonly weights: Float32Array; // how much each of the four counts; they add up to 1
  private readonly fade: Float32Array; // 1 inside the corridor, falling to 0 at its edge

  constructor(data: HeatmapData) {
    this.data = data;
    this.width = data.cols * PIXELS_PER_CELL;
    this.height = data.rows * PIXELS_PER_CELL;
    this.severities = new Float32Array(data.cells.length + 1);

    // Slot of every grid cell, with a border so pixels at the rim have four neighbours too.
    const outside = data.cells.length;
    const stride = data.cols + 2;
    const slots = new Uint16Array(stride * (data.rows + 2)).fill(outside);
    data.cells.forEach((cell, slot) => {
      slots[(Math.floor(cell / data.cols) + 1) * stride + (cell % data.cols) + 1] = slot;
    });

    const pixels: number[] = [];
    const corners: number[] = [];
    const weights: number[] = [];
    const fade: number[] = [];
    for (let y = 0; y < this.height; y++) {
      const gridY = (y + 0.5) / PIXELS_PER_CELL + 0.5; // cell centres sit on whole numbers
      const down = gridY % 1;
      for (let x = 0; x < this.width; x++) {
        const gridX = (x + 0.5) / PIXELS_PER_CELL + 0.5;
        const right = gridX % 1;
        const corner = Math.floor(gridY) * stride + Math.floor(gridX);
        const cells = [corner, corner + 1, corner + stride, corner + stride + 1].map(
          (index) => slots[index]!,
        );
        const shares = [
          (1 - down) * (1 - right),
          (1 - down) * right,
          down * (1 - right),
          down * right,
        ].map((share, i) => (cells[i] === outside ? 0 : share));
        const covered = shares.reduce((sum, share) => sum + share, 0);
        if (covered === 0) continue;
        pixels.push(y * this.width + x);
        corners.push(...cells);
        weights.push(...shares.map((share) => share / covered));
        fade.push(covered * covered * (3 - 2 * covered));
      }
    }
    this.pixels = Uint32Array.from(pixels);
    this.corners = Uint16Array.from(corners);
    this.weights = Float32Array.from(weights);
    this.fade = Float32Array.from(fade);
  }

  /** Severity of each cell at a (fractional) hour after departure; NaN = no forecast. */
  severitiesAt(metric: HeatmapMetric, hour: number): Float32Array {
    const { cells, hours, steps_per_level: steps, metrics } = this.data;
    const clamped = Math.min(Math.max(hour, 0), hours);
    const before = Math.floor(clamped);
    const after = Math.min(before + 1, hours);
    const share = clamped - before;
    const values = metrics[metric];
    for (let slot = 0; slot < cells.length; slot++) {
      const a = values[before * cells.length + slot]!;
      const b = values[after * cells.length + slot]!;
      // Without a forecast on one side there is nothing to blend: take the nearer hour.
      const value = a < 0 || b < 0 ? (share < 0.5 ? a : b) : a + (b - a) * share;
      this.severities[slot] = value < 0 ? NaN : value / steps;
    }
    return this.severities.subarray(0, cells.length);
  }

  /** Paints the corridor into RGBA pixels (width x height); everything else stays clear. */
  paint(metric: HeatmapMetric, hour: number, rgba: Uint8ClampedArray): void {
    this.severitiesAt(metric, hour);
    const { severities, corners, weights, pixels, fade } = this;
    const out = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4);
    for (let p = 0, i = 0; p < pixels.length; p++, i += 4) {
      const severity =
        severities[corners[i]!]! * weights[i]! +
        severities[corners[i + 1]!]! * weights[i + 1]! +
        severities[corners[i + 2]!]! * weights[i + 2]! +
        severities[corners[i + 3]!]! * weights[i + 3]!;
      if (!(severity >= 0)) {
        out[pixels[p]!] = 0; // next to a cell without a forecast
        continue;
      }
      const step = Math.round((severity / TOP_SEVERITY) * RAMP_STEPS);
      const alpha = Math.round(SEVERITY_RAMP[step * 4 + 3]! * fade[p]!);
      out[pixels[p]!] = RAMP_RGB[step]! | (alpha << 24);
    }
  }
}
