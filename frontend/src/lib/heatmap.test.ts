import { describe, expect, it } from "vitest";
import type { HeatmapData } from "../api/types";
import { HeatmapField, SEVERITY_RAMP } from "./heatmap";
import { RISK_COLOR, RISK_LEVELS } from "./risk";

/** A 4 x 3 grid with two active cells side by side in the middle row; 2 hours of data. */
function forecast(overall: number[]): HeatmapData {
  const zeros = overall.map(() => 0);
  return {
    departure: "2026-12-22T15:00:00Z",
    hours: 2,
    steps_per_level: 20,
    cols: 4,
    rows: 3,
    bounds: { west: -2, south: -1.5, east: 2, north: 1.5 },
    cells: [5, 6],
    metrics: { overall, wind: zeros, rain: zeros, snow: zeros },
  };
}

function pixel(field: HeatmapField, rgba: Uint8ClampedArray, col: number, row: number): number[] {
  const x = Math.floor(((col + 0.5) * field.width) / 4);
  const y = Math.floor(((row + 0.5) * field.height) / 3);
  return [...rgba.slice((y * field.width + x) * 4, (y * field.width + x) * 4 + 4)];
}

function hex([r, g, b]: number[]): string {
  return `#${[r, g, b].map((part) => part!.toString(16).padStart(2, "0")).join("")}`;
}

describe("SEVERITY_RAMP", () => {
  it("shows the middle of every level in its legend colour", () => {
    RISK_LEVELS.forEach((level, i) => {
      const step = (i + 0.5) * 100 * 4;
      expect(hex([...SEVERITY_RAMP.slice(step, step + 3)])).toBe(RISK_COLOR[level]);
    });
  });
});

describe("HeatmapField", () => {
  it("blends between hours", () => {
    const field = new HeatmapField(forecast([0, 20, 40, 60, 80, 80]));
    expect([...field.severitiesAt("overall", 0)]).toEqual([0, 1]);
    expect([...field.severitiesAt("overall", 0.5)]).toEqual([1, 2]);
    expect([...field.severitiesAt("overall", 2)]).toEqual([4, 4]);
    expect([...field.severitiesAt("overall", 99)]).toEqual([4, 4]); // clamped to the last hour
  });

  it("paints cells in their level's colour and leaves the rest of the map clear", () => {
    const field = new HeatmapField(forecast([30, 70, 30, 70, 30, 70])); // 1.5 and 3.5
    const rgba = new Uint8ClampedArray(field.width * field.height * 4);
    field.paint("overall", 1, rgba);
    // Pixels are a hair off the exact cell centre, so allow for a little blending.
    const [left, right] = [pixel(field, rgba, 1, 1), pixel(field, rgba, 2, 1)];
    expect(hex(left)).toBe(RISK_COLOR.moderate);
    expect(hex(right)).toBe(RISK_COLOR.severe);
    expect(left[3]).toBeGreaterThan(100);
    expect(pixel(field, rgba, 0, 0)[3]).toBe(0);
    expect(pixel(field, rgba, 3, 2)[3]).toBe(0);
  });

  it("leaves cells without a forecast clear", () => {
    const field = new HeatmapField(forecast([-1, -1, 20, 20, 20, 20]));
    const rgba = new Uint8ClampedArray(field.width * field.height * 4);
    field.paint("overall", 0, rgba);
    expect(rgba.every((value) => value === 0)).toBe(true);
    field.paint("overall", 1, rgba); // an hour later there is one
    expect(pixel(field, rgba, 1, 1)[3]).toBeGreaterThan(100);
  });
});
