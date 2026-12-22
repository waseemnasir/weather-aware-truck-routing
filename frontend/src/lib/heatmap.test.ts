import { describe, expect, it } from "vitest";
import type { HeatmapData } from "../api/types";
import { HeatmapField, SEVERITY_RAMP, mixPixels, type PixelMix } from "./heatmap";
import { RISK_COLOR, RISK_LEVELS } from "./risk";

const GRID: [number, number][] = [-1.5, -0.5, 0.5, 1.5].flatMap((lat) =>
  [-1.5, -0.5, 0.5, 1.5].map((lon): [number, number] => [lon, lat]),
);
const CHECKPOINT: [number, number] = [0.12, -0.08]; // between the points of the grid
const STORM = GRID.length; // the checkpoint's index

/**
 * A calm 4 x 4 grid, one degree apart, with a thunderstorm over one checkpoint between
 * its points. The truck leaves at 15:30, so hour 0 is halfway through the first clock hour.
 */
function forecast(rainAtCheckpoint: number[], windEverywhere = [0, 0, 0]): HeatmapData {
  const points = [...GRID, CHECKPOINT];
  const hours = [0, 1, 2];
  const table = (size: number, perLevel: number) =>
    Array.from({ length: size }, (_, i) => Math.min(4.99, i / perLevel));
  return {
    departure: "2026-12-22T15:30:00Z",
    hours: 1,
    first_hour: "2026-12-22T15:00:00Z",
    cell_deg: 1,
    bounds: { west: -4, south: -4, east: 4, north: 4 },
    points,
    grid_points: GRID.length,
    wind: hours.flatMap((h) => points.map(() => windEverywhere[h]!)),
    rain: hours.flatMap((h) => points.map((_, i) => (i === STORM ? rainAtCheckpoint[h]! : 0))),
    snow: hours.flatMap(() => points.map(() => 0)),
    severity: { wind: table(801, 100), rain: table(201, 20), snow: table(501, 100) },
  };
}

const fieldOf = (data: HeatmapData) => new HeatmapField(data, mixPixels(data));

function pixelAt(
  { width, height }: PixelMix,
  rgba: Uint8ClampedArray,
  [lon, lat]: [number, number],
) {
  // Near the equator Web Mercator is as good as flat.
  const x = Math.floor(((lon + 4) / 8) * width);
  const y = Math.floor(((4 - lat) / 8) * height);
  const [r, g, b, alpha] = rgba.slice((y * width + x) * 4);
  const color = "#" + [r, g, b].map((part) => part!.toString(16).padStart(2, "0")).join("");
  return { color, alpha: alpha! };
}

function painted(data: HeatmapData, hour: number, smooth = false) {
  const mix = mixPixels(data);
  const rgba = new Uint8ClampedArray(mix.width * mix.height * 4);
  new HeatmapField(data, mix).paint("overall", hour, rgba, smooth);
  return (place: [number, number]) => pixelAt(mix, rgba, place);
}

describe("SEVERITY_RAMP", () => {
  it("shows the middle of every level in its legend colour", () => {
    RISK_LEVELS.forEach((level, i) => {
      const [r, g, b] = SEVERITY_RAMP.slice((i + 0.5) * 100 * 4);
      const color = "#" + [r, g, b].map((part) => part!.toString(16).padStart(2, "0")).join("");
      expect(color).toBe(RISK_COLOR[level]);
    });
  });
});

describe("HeatmapField", () => {
  it("shows a storm over a checkpoint that lies between the grid's points", () => {
    const at = painted(forecast([70, 70, 70]), 0); // severity 3.5
    expect(at(CHECKPOINT).color).toBe(RISK_COLOR.severe);
    expect(at([1.5, 1.5]).color).toBe(RISK_COLOR.low);
  });

  it("keeps rain to its clock hour, like the checkpoints do", () => {
    // Dry from 15:00, a downpour from 16:00: hour 0.4 is 15:54, hour 0.6 is 16:06.
    const storm = forecast([0, 70, 70]);
    expect(painted(storm, 0.4)(CHECKPOINT).color).toBe(RISK_COLOR.low);
    expect(painted(storm, 0.6)(CHECKPOINT).color).toBe(RISK_COLOR.severe);
  });

  it("lets rain glide between hours during playback", () => {
    const field = fieldOf(forecast([0, 70, 70]));
    expect(field.severitiesAt("rain", 0, true)[STORM]).toBeCloseTo(3.5 / 2);
    expect(field.severitiesAt("rain", 0)[STORM]).toBe(0);
  });

  it("moves the wind gradually from hour to hour", () => {
    const field = fieldOf(forecast([0, 0, 0], [100, 300, 300])); // 1.0, then 3.0
    expect(field.severitiesAt("wind", 0)[0]).toBeCloseTo(2);
    expect(field.severitiesAt("rain", 0)[0]).toBe(0);
    expect(field.severitiesAt("overall", 0)[0]).toBeCloseTo(2);
  });

  it("melts one metric into the next while the driver switches", () => {
    const data = forecast([70, 70, 70]); // rain 3.5 at the storm, no wind
    const mix = mixPixels(data);
    const field = new HeatmapField(data, mix);
    const rgba = new Uint8ClampedArray(mix.width * mix.height * 4);
    const colorAt = (share: number) => {
      field.paint("wind", 0, rgba, false, { from: "rain", share });
      return pixelAt(mix, rgba, CHECKPOINT).color;
    };
    expect(colorAt(0)).toBe(RISK_COLOR.severe);
    expect(colorAt(2 / 7)).toBe(RISK_COLOR.high); // the level between the two
    expect(colorAt(1)).toBe(RISK_COLOR.low);
  });

  it("counts how much of the corridor is at each level, hour by hour", () => {
    // The storm sits on a checkpoint, which is not part of the even grid.
    const field = fieldOf(forecast([70, 70, 70], [100, 300, 300]));
    expect(field.levelShares("rain")).toEqual([[1, 0, 0, 0, 0]]);
    const [wind] = field.levelShares("wind"); // 1.0 to 3.0, read at 16:00
    expect(wind![3]).toBeCloseTo(1);
  });

  it("fades out beyond the corridor", () => {
    const at = painted(forecast([0, 0, 0], [350, 350, 350]), 0);
    expect(at([0, 0]).alpha).toBeGreaterThan(150);
    expect(at([2.6, 0]).alpha).toBeLessThan(at([0, 0]).alpha);
    expect(at([3.8, 3.8]).alpha).toBe(0);
  });

  it("fades along a straight edge, not in scallops around the points", () => {
    const at = painted(forecast([0, 0, 0], [350, 350, 350]), 0);
    const overPoint = at([0.5, 2.5]).alpha;
    const betweenPoints = at([0, 2.5]).alpha;
    expect(betweenPoints).toBeGreaterThan(20);
    expect(Math.abs(overPoint - betweenPoints)).toBeLessThan(15);
  });

  it("leaves out points without a forecast", () => {
    const data = forecast([-1, 70, 70]);
    expect(painted(data, 0)(CHECKPOINT).color).toBe(RISK_COLOR.low); // from its neighbours
    data.wind.fill(-1);
    data.rain.fill(-1);
    data.snow.fill(-1);
    expect(painted(data, 0)(CHECKPOINT).alpha).toBe(0);
  });
});
