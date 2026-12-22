import { describe, expect, it } from "vitest";
import type { Checkpoint, RoutePlan } from "../api/types";
import {
  arcBetween,
  distanceKm,
  heading,
  labelPositions,
  planBounds,
  routeCoordinates,
} from "./geo";

function checkpoint(index: number, lon: number, lat: number): Checkpoint {
  return {
    index,
    mile: index * 25,
    lat,
    lon,
    eta: "2026-12-22T15:00:00Z",
    timezone: null,
    weather: null,
    risk: null,
  };
}

function route(id: string, points: [number, number][]): RoutePlan {
  return {
    id,
    rank: 1,
    recommended: false,
    fastest: false,
    via: [],
    distance_miles: 100,
    duration_s: 3600,
    traffic_delay_s: 0,
    arrival: "2026-12-22T16:00:00Z",
    risk: {
      miles: { low: 100, moderate: 0, high: 0, severe: 0, no_travel: 0 },
      unknown_miles: 0,
      average: 0,
      worst: "low",
    },
    segments: [
      { level: "low", coordinates: points.slice(0, 2) },
      { level: "severe", coordinates: points.slice(1) },
    ],
    checkpoints: points.map(([lon, lat], i) => checkpoint(i, lon, lat)),
  };
}

describe("distanceKm", () => {
  it("measures great-circle distance", () => {
    expect(distanceKm([0, 0], [0, 1])).toBeCloseTo(111.2, 1);
  });
});

describe("heading", () => {
  it("is the compass direction, also far from the equator", () => {
    expect(heading([0, 0], [0, 1])).toBeCloseTo(0);
    expect(heading([0, 0], [1, 0])).toBeCloseTo(90);
    expect(heading([0, 60], [-0.2, 60.1])).toBeCloseTo(-45, 0); // a degree is half as wide here
  });
});

describe("arcBetween", () => {
  it("runs from place to place and bows north, whichever way the trip goes", () => {
    for (const [from, to] of [
      [-100, -90],
      [-90, -100],
    ] as const) {
      const arc = arcBetween([from, 40], [to, 40]);
      expect(arc[0]![0]).toBeCloseTo(from);
      expect(arc[arc.length - 1]![0]).toBeCloseTo(to);
      expect(arc[Math.floor(arc.length / 2)]![1]).toBeGreaterThan(40.5);
    }
  });
});

describe("routeCoordinates", () => {
  it("joins segments without repeating their shared end points", () => {
    const line = route("A", [
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(routeCoordinates(line)).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
  });
});

describe("planBounds", () => {
  it("covers every route", () => {
    const routes = [
      route("A", [
        [0, 0],
        [1, 1],
        [2, 0],
      ]),
      route("B", [
        [0, 0],
        [1, -3],
        [2, 0],
      ]),
    ];
    expect(planBounds({ routes })).toEqual([
      [0, -3],
      [2, 1],
    ]);
  });
});

describe("labelPositions", () => {
  const small: [number, number] = [0.0001, 0.0001];

  it("puts a label where its route is farthest from the others", () => {
    const shared = route("A", [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ]);
    const detour = route("B", [
      [0, 0],
      [1, 0.1],
      [2, 1],
      [3, 0.1],
      [4, 0],
    ]);
    expect(labelPositions([detour, shared], [small, small])[0]).toEqual([2, 1]);
  });

  it("moves a label that would cover another one", () => {
    const line = (id: string, lat: number) =>
      route(
        id,
        [0, 1, 2, 3, 4, 5, 6].map((lon) => [lon, lon === 3 ? 2 * lat : lat]),
      );
    const routes = [line("A", 0.1), line("B", -0.1)];
    expect(labelPositions(routes, [small, small])).toEqual([
      [3, 0.2],
      [3, -0.2],
    ]);
    const [width, height] = [1.5 / 360, 1 / 360]; // one and a half degrees by one
    const [first, second] = labelPositions(routes, [
      [width, height],
      [width, height],
    ]);
    expect(first).toEqual([3, 0.2]);
    expect(Math.abs(second![0] - 3)).toBe(2);
  });

  it("uses the middle when the route is alone", () => {
    const only = route("A", [
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(labelPositions([only], [small])).toEqual([[1, 0]]);
  });
});
