/** Finds room on the map for the labels of the routes. All lengths are pixels on the screen. */

export type Point = [x: number, y: number];
export type Size = [width: number, height: number];

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** On which side of its road a label stands. */
export type Side = "right" | "left" | "top" | "bottom";

export interface Spot {
  /** The point of the road the label points at. */
  index: number;
  side: Side;
}

export const LABEL_GAP = 13; // from the middle of the road to the label; its tail spans most of it

const SIDES: Side[] = ["right", "left", "top", "bottom"];
const AIR = 3; // kept free around a label
const APART = 40; // this far from the other roads there is no doubt whose label it is
const STAY = 30; // how much better a new spot must be before a label moves there
const LEFT_OUT = 250; // worse than any spot, so a label is only left out when none is free
const ANCHORS = 50; // points per road to try

interface Option {
  spot: Spot | null;
  box: Box | null;
  cost: number;
}

/** From the point on the road to the middle of the label. */
export function labelOffset(side: Side, [width, height]: Size): Point {
  const across = width / 2 + LABEL_GAP;
  const up = height / 2 + LABEL_GAP;
  return { right: [across, 0], left: [-across, 0], top: [0, -up], bottom: [0, up] }[side] as Point;
}

/**
 * The best spot for each route's label, or null for one that finds no room.
 *
 * A label stands beside its road, inside `stage` and clear of `taken` and of the others. It
 * should hide little road, be far from the other routes and near the middle of its own.
 * `previous` spots are kept while they are about as good as the best, so labels do not hop
 * about when the map moves a little.
 */
export function findSpots(
  roads: Point[][],
  sizes: Size[],
  stage: Box,
  taken: Box[],
  previous: (Spot | null)[] = [],
): (Spot | null)[] {
  const shown = roads.map((road) => road.filter((point) => contains(stage, point)));
  const steps = roads.map(averageStep);
  const options = roads.map((road, i) => {
    const found: Option[] = [];
    const every = Math.max(1, Math.floor(road.length / ANCHORS));
    for (let index = 0; index < road.length; index += every) {
      const point = road[index]!;
      const share = index / (road.length - 1);
      if (share < 0.1 || share > 0.9 || !contains(stage, point)) continue;
      const doubt = APART - Math.min(APART, distanceToOthers(point, shown, i));
      for (const side of SIDES) {
        const box = around(point, labelOffset(side, sizes[i]!), sizes[i]!);
        if (!inside(box, stage) || taken.some((other) => overlap(box, other))) continue;
        const stays = previous[i]?.index === index && previous[i].side === side;
        const cost = doubt + 60 * Math.abs(share - 0.5) + hiddenRoad(box, shown, steps);
        found.push({ spot: { index, side }, box, cost: stays ? cost - STAY : cost });
      }
    }
    found.push({ spot: null, box: null, cost: LEFT_OUT });
    return found.sort((a, b) => a.cost - b.cost);
  });
  return cheapest(options).map(({ spot }) => spot);
}

/** One option for each label, with the lowest cost in total, so that no two boxes overlap. */
function cheapest(options: Option[][]): Option[] {
  const atLeast = options.map((_, i) =>
    options.slice(i).reduce((sum, [first]) => sum + first!.cost, 0),
  );
  let best: Option[] = [];
  let least = Infinity;
  (function choose(chosen: Option[], cost: number) {
    const i = chosen.length;
    if (i === options.length) {
      [best, least] = [chosen, cost];
      return;
    }
    for (const option of options[i]!) {
      if (cost + option.cost + (atLeast[i + 1] ?? 0) >= least) return; // they only get worse
      const { box } = option;
      if (box && chosen.some((other) => other.box && overlap(box, other.box))) continue;
      choose([...chosen, option], cost + option.cost);
    }
  })([], 0);
  return best;
}

function around([x, y]: Point, [dx, dy]: Point, [width, height]: Size): Box {
  const [right, bottom] = [x + dx + width / 2 + AIR, y + dy + height / 2 + AIR];
  return { left: right - width - 2 * AIR, top: bottom - height - 2 * AIR, right, bottom };
}

const contains = (box: Box, [x, y]: Point) =>
  x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

const inside = (box: Box, outer: Box) =>
  box.left >= outer.left &&
  box.right <= outer.right &&
  box.top >= outer.top &&
  box.bottom <= outer.bottom;

const overlap = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function averageStep(road: Point[]): number {
  const length = road
    .slice(1)
    .reduce((sum, [x, y], i) => sum + Math.hypot(x - road[i]![0], y - road[i]![1]), 0);
  return length / Math.max(1, road.length - 1);
}

function hiddenRoad(box: Box, roads: Point[][], steps: number[]): number {
  return roads.reduce(
    (sum, road, i) => sum + road.filter((point) => contains(box, point)).length * steps[i]!,
    0,
  );
}

function distanceToOthers([x, y]: Point, roads: Point[][], own: number): number {
  let nearest = Infinity;
  roads.forEach((road, i) => {
    if (i === own) return;
    for (const [otherX, otherY] of road) {
      nearest = Math.min(nearest, Math.hypot(x - otherX, y - otherY));
    }
  });
  return nearest;
}
