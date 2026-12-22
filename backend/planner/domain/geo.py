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
    """Drops vertices while the line stays within about `tolerance_m` of all of them.

    One pass over the route (Zhao and Saalfeld's sleeve method): seen from the last kept
    vertex, every new vertex narrows the fan of directions that pass close enough to all
    vertices so far. When a vertex falls outside the fan, the one before it is kept and
    the fan starts afresh from there. The cost grows with the number of vertices, not
    faster, which matters for truck routes with 15,000 of them.
    """
    if len(points) < 3:
        return list(points)
    kept = [points[0]]
    fan = _Fan(points[0], tolerance_m)
    previous = points[0]
    for point in points[1:]:
        if not fan.admits(point):
            kept.append(previous)
            fan = _Fan(previous, tolerance_m)
            fan.admits(point)
        previous = point
    kept.append(points[-1])
    return kept


class _Fan:
    """The directions from `origin` that pass within the tolerance of every point admitted."""

    def __init__(self, origin: LatLon, tolerance_m: float) -> None:
        self.origin = origin
        self.tolerance_m = tolerance_m
        self.x_scale = math.cos(math.radians(origin.lat)) * METERS_PER_DEGREE
        self.farthest_m = 0.0
        self.axis: float | None = None  # direction of the first point beyond the tolerance
        self.low = self.high = 0.0  # edges of the fan, relative to the axis

    def admits(self, point: LatLon) -> bool:
        """Narrows the fan to include `point`; False (and unchanged) if it cannot."""
        dx = (point.lon - self.origin.lon) * self.x_scale
        dy = (point.lat - self.origin.lat) * METERS_PER_DEGREE
        distance_m = math.hypot(dx, dy)
        if distance_m < self.farthest_m - self.tolerance_m:
            return False  # the road doubles back
        if distance_m > self.tolerance_m:
            direction = math.atan2(dy, dx)
            half = math.asin(self.tolerance_m / distance_m)
            if self.axis is None:
                self.axis, self.low, self.high = direction, -half, half
            else:
                offset = math.remainder(direction - self.axis, math.tau)
                if not self.low <= offset <= self.high:
                    return False
                self.low = max(self.low, offset - half)
                self.high = min(self.high, offset + half)
        self.farthest_m = max(self.farthest_m, distance_m)
        return True
