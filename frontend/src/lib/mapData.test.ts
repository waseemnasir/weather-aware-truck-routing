import { describe, expect, it } from "vitest";
import { riskStarts } from "./mapData";

describe("riskStarts", () => {
  it("measures along the flat map, where northern miles are longer", () => {
    const starts = riskStarts({
      segments: [
        {
          level: "low",
          coordinates: [
            [-100, 30],
            [-100, 40],
          ],
        },
        {
          level: "severe",
          coordinates: [
            [-100, 40],
            [-100, 50],
          ],
        },
      ],
    });
    expect(starts.map(({ level }) => level)).toEqual(["low", "severe"]);
    expect(starts[0]!.start).toBe(0);
    expect(starts[1]!.start).toBeGreaterThan(0.4);
    expect(starts[1]!.start).toBeLessThan(0.48); // half of the miles, but less of the map
  });
});
