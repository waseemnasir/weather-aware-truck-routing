"""Distances and positions along a route line (WGS84 degrees, metres)."""

from __future__ import annotations

import math
from bisect import bisect_right
from collections.abc import Iterable
from dataclasses import dataclass
from itertools import pairwise
from typing import NamedTuple

EARTH_RADIUS_M = 6_371_008.8  # mean Earth radius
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
