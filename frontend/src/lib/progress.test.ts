import { describe, expect, it } from "vitest";
import type { RoutePlan } from "../api/types";
import { truckProgress } from "./progress";

const START = Date.parse("2026-12-22T15:00:00Z");
const minutes = (count: number) => START + count * 60_000;

/** One degree east, then one degree north: about 138 miles with a corner halfway. */
const route = {
  segments: [
    {
      level: "low",
      coordinates: [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
    },
  ],
  checkpoints: [
    { mile: 0, eta: new Date(minutes(0)).toISOString() },
    { mile: 69, eta: new Date(minutes(60)).toISOString() }, // an hour to the corner
    { mile: 138, eta: new Date(minutes(240)).toISOString() }, // then three slow hours
  ],
} as unknown as RoutePlan;

describe("truckProgress", () => {
  const progress = truckProgress(route)!;
  const at = (time: number) => progress(time, 10);

  it("starts at the origin and waits there before departure", () => {
    expect(at(minutes(0))).toMatchObject({ mile: 0, position: [0, 0] });
    expect(at(minutes(-30)).mile).toBe(0);
  });

  it("follows the drawn line at the pace of the checkpoints' ETAs", () => {
    const beforeCorner = at(minutes(30));
    expect(beforeCorner.mile).toBeCloseTo(34.5);
    expect(beforeCorner.position[0]).toBeCloseTo(0.5, 2);
    expect(beforeCorner.position[1]).toBeCloseTo(0, 2);

    const afterCorner = at(minutes(150));
    expect(afterCorner.mile).toBeCloseTo(103.5);
    expect(afterCorner.position[0]).toBeCloseTo(1, 2);
    expect(afterCorner.position[1]).toBeCloseTo(0.5, 2);
  });

  it("points the truck along the road", () => {
    expect(at(minutes(30)).heading).toBeCloseTo(90, 1); // east, then north
    expect(at(minutes(150)).heading).toBeCloseTo(0, 1);
  });

  it("keeps both ends of the truck on the road, however long it is drawn", () => {
    const nineMilesBeforeCorner = minutes((60 * 60) / 69);
    expect(progress(nineMilesBeforeCorner, 10).heading).toBeCloseTo(90, 1);
    const turning = progress(nineMilesBeforeCorner, 60).heading; // its front is past the corner
    expect(turning).toBeGreaterThan(50);
    expect(turning).toBeLessThan(80);
  });

  it("is in the weather of the nearest checkpoint until it arrives", () => {
    expect(at(minutes(29)).checkpoint?.mile).toBe(0);
    expect(at(minutes(31)).checkpoint?.mile).toBe(69);
    expect(at(minutes(240)).checkpoint?.mile).toBe(138);
    expect(at(minutes(241))).toMatchObject({ mile: 138, checkpoint: null });
  });
});
