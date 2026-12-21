"""Distances and positions along a route line (WGS84 degrees, metres)."""

from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from itertools import pairwise
from typing import NamedTuple

EARTH_RADIUS_M = 6_371_008.8  # mean Earth radius
METERS_PER_DEGREE = math.pi * EARTH_RADIUS_M / 180  # along a meridian
METERS_PER_MILE = 1_609.344


class LatLon(NamedTuple):
    lat: float
    lon: float


def haversine_m(a: LatLon, b: LatLon) -> float:
    """Great-circle distance between two points, in metres."""
    lat1, lat2 = math.radians(a.lat), math.radians(b.lat)
    dlat = lat2 - lat1
    dlon = math.radians(b.lon - a.lon)
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(min(1.0, h)))


@dataclass(frozen=True)
class Polyline:
    """A route line, with the distance from its start to every vertex."""

    points: tuple[LatLon, ...]
    cumulative_m: tuple[float, ...]

    @classmethod
    def from_points(cls, points: Iterable[tuple[float, float]]) -> Polyline:
        vertices = tuple(LatLon(*point) for point in points)
        if not vertices:
            raise ValueError("a polyline needs at least one point")
        cumulative = [0.0]
        for a, b in pairwise(vertices):
            cumulative.append(cumulative[-1] + haversine_m(a, b))
        return cls(vertices, tuple(cumulative))

    @property
    def length_m(self) -> float:
        return self.cumulative_m[-1]

    def point_at(self, distance_m: float) -> LatLon:
        """The point `distance_m` metres from the start, clamped to the ends."""
        if distance_m <= 0:
            return self.points[0]
        if distance_m >= self.length_m:
            return self.points[-1]
        i = bisect_right(self.cumulative_m, distance_m)
        start, end = self.cumulative_m[i - 1], self.cumulative_m[i]
        share = (distance_m - start) / (end - start)
        a, b = self.points[i - 1], self.points[i]
        return LatLon(a.lat + (b.lat - a.lat) * share, a.lon + (b.lon - a.lon) * share)

    def slice(self, start_m: float, end_m: float) -> list[LatLon]:
        """The part of the line between two distances, with interpolated end points."""
        start_m, end_m = max(0.0, start_m), min(self.length_m, end_m)
        first = bisect_right(self.cumulative_m, start_m)  # first vertex after the start
        last = bisect_left(self.cumulative_m, end_m)  # first vertex at or after the end
        return [self.point_at(start_m), *self.points[first:last], self.point_at(end_m)]


def simplify(points: Sequence[LatLon], tolerance_m: float) -> list[LatLon]:
    """Douglas-Peucker: drops vertices closer than `tolerance_m` to the simplified line.

    Each chord is measured in a flat projection centred on it, which is plenty
    for the tens of metres a drawn route can be off by.
    """
    count = len(points)
    if count < 3:
        return list(points)
    lats = [p.lat for p in points]
    lons = [p.lon for p in points]
    keep = [False] * count
    keep[0] = keep[-1] = True
    tolerance_sq = tolerance_m * tolerance_m
    stack = [(0, count - 1)]
    while stack:
        first, last = stack.pop()
        if last - first < 2:
            continue
        lat0, lon0 = lats[first], lons[first]
        x_scale = math.cos(math.radians((lat0 + lats[last]) / 2)) * METERS_PER_DEGREE
        dx = (lons[last] - lon0) * x_scale
        dy = (lats[last] - lat0) * METERS_PER_DEGREE
        length_sq = dx * dx + dy * dy
        worst_sq, worst = -1.0, first
        for i in range(first + 1, last):
            px = (lons[i] - lon0) * x_scale
            py = (lats[i] - lat0) * METERS_PER_DEGREE
            t = 0.0 if length_sq == 0 else min(1.0, max(0.0, (px * dx + py * dy) / length_sq))
            ex, ey = px - t * dx, py - t * dy
            distance_sq = ex * ex + ey * ey
            if distance_sq > worst_sq:
                worst_sq, worst = distance_sq, i
        if worst_sq > tolerance_sq:
            keep[worst] = True
            stack.append((first, worst))
            stack.append((worst, last))
    return [point for point, kept in zip(points, keep, strict=True) if kept]
