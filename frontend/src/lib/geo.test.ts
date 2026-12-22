import { describe, expect, it } from "vitest";
import type { Checkpoint, RoutePlan } from "../api/types";
import { distanceKm, labelPosition, planBounds, routeCoordinates } from "./geo";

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

describe("labelPosition", () => {
  it("picks the point where the route is farthest from the others", () => {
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
    expect(labelPosition(detour, [shared])).toEqual([2, 1]);
  });

  it("uses the middle when the route is alone", () => {
    const only = route("A", [
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(labelPosition(only, [])).toEqual([1, 0]);
  });
});
