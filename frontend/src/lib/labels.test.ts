import { describe, expect, it } from "vitest";
import { findSpots, labelOffset, type Box, type Point, type Size, type Spot } from "./labels";

const STAGE: Box = { left: 0, top: 0, right: 400, bottom: 200 };
const LABEL: Size = [90, 26];

/** A straight road of 101 points. */
function road([x1, y1]: Point, [x2, y2]: Point): Point[] {
  return Array.from({ length: 101 }, (_, i) => [
    x1 + ((x2 - x1) * i) / 100,
    y1 + ((y2 - y1) * i) / 100,
  ]);
}

function boxOf(spot: Spot, way: Point[], [width, height] = LABEL): Box {
  const [x, y] = way[spot.index]!;
  const [dx, dy] = labelOffset(spot.side, [width, height]);
  return {
    left: x + dx - width / 2,
    top: y + dy - height / 2,
    right: x + dx + width / 2,
    bottom: y + dy + height / 2,
  };
}

const overlap = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe("findSpots", () => {
  it("puts a label beside the middle of a lonely road, not on it", () => {
    const only = road([200, 10], [200, 190]);
    const [spot] = findSpots([only], [LABEL], STAGE, []);
    expect(spot).toEqual({ index: 50, side: "right" });
    expect(boxOf(spot!, only).left).toBeGreaterThan(200);
  });

  it("keeps the labels of close roads apart, inside the map and off its buttons", () => {
    // Three routes up a small map, as on a phone.
    const roads = [
      road([190, 180], [170, 40]),
      road([190, 180], [195, 40]),
      road([190, 180], [225, 40]),
    ];
    const taken = [{ left: 350, top: 0, right: 400, bottom: 90 }];
    const spots = findSpots(roads, [LABEL, LABEL, LABEL], STAGE, taken);
    const boxes = spots.map((spot, i) => boxOf(spot!, roads[i]!));
    for (const [i, box] of boxes.entries()) {
      expect(box.left).toBeGreaterThanOrEqual(STAGE.left);
      expect(box.right).toBeLessThanOrEqual(STAGE.right);
      for (const other of [...taken, ...boxes.slice(i + 1)])
        expect(overlap(box, other)).toBe(false);
    }
  });

  it("points at the stretch where a road is on its own", () => {
    const shared = road([20, 100], [380, 100]);
    const detour = shared.map(([x, y]): Point => [x, x > 230 && x < 300 ? 30 : y]);
    const [spot] = findSpots([detour, shared], [LABEL, LABEL], STAGE, []);
    expect(detour[spot!.index]![1]).toBe(30);
  });

  it("leaves out a label that has no room", () => {
    const only = road([20, 10], [20, 30]);
    const narrow = { left: 0, top: 0, right: 40, bottom: 40 };
    expect(findSpots([only], [LABEL], narrow, [])).toEqual([null]);
  });

  it("lets a label stay when the map moves a little", () => {
    const before: Spot = { index: 44, side: "left" };
    const only = road([200, 10], [200, 190]);
    expect(findSpots([only], [LABEL], STAGE, [], [before])).toEqual([before]);
  });
});
