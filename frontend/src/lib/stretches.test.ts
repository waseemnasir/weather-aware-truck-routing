import { describe, expect, it } from "vitest";
import type { Checkpoint, RoutePlan } from "../api/types";
import type { RiskLevel } from "./risk";
import { riskStretches } from "./stretches";

/** A truck doing 60 mph, with a checkpoint at each of these miles. */
function route(levels: [mile: number, level: RiskLevel | null][]): RoutePlan {
  const checkpoints = levels.map(([mile, level], index) => ({
    index,
    mile,
    eta: new Date(mile * 60_000).toISOString(),
    risk: level && { level },
  }));
  return { checkpoints: checkpoints as Checkpoint[] } as RoutePlan;
}

describe("riskStretches", () => {
  it("gives every checkpoint the road halfway to its neighbours", () => {
    const stretches = riskStretches(
      route([
        [0, "low"],
        [10, "severe"],
        [20, "low"],
      ]),
    );
    expect(stretches.map((s) => [s.level, s.fromMile, s.toMile])).toEqual([
      ["low", 0, 5],
      ["severe", 5, 15],
      ["low", 15, 20],
    ]);
    expect(stretches[1]!.fromTime).toBe(5 * 60_000);
    expect(stretches[1]!.toTime).toBe(15 * 60_000);
  });

  it("joins neighbours with the same level and covers the whole route", () => {
    const stretches = riskStretches(
      route([
        [0, "low"],
        [10, "low"],
        [20, null],
        [26, null],
      ]),
    );
    expect(stretches.map((s) => [s.level, s.fromMile, s.toMile])).toEqual([
      ["low", 0, 15],
      ["unknown", 15, 26],
    ]);
  });
});
