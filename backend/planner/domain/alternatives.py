"""Telling routes apart, and what to keep off to find another one."""

from __future__ import annotations

import math
from typing import NamedTuple

from planner.domain.geo import METERS_PER_DEGREE, LatLon, Polyline

CELL_DEG = 0.01  # about 1 km
SAMPLE_STEP_M = 500.0

Corridor = frozenset[tuple[int, int]]


class Box(NamedTuple):
    southwest: LatLon
    northeast: LatLon


def corridor_cells(
    line: Polyline, *, cell_deg: float = CELL_DEG, step_m: float = SAMPLE_STEP_M
) -> Corridor:
    """The grid cells (about 1 km across) that a route passes through."""
    steps = max(1, math.ceil(line.length_m / step_m))
    cells = set()
    for k in range(steps + 1):
        point = line.point_at(line.length_m * k / steps)
        cells.add((math.floor(point.lat / cell_deg), math.floor(point.lon / cell_deg)))
    return frozenset(cells)


def shared_share(candidate: Corridor, other: Corridor) -> float:
    """How much of the candidate route runs where the other one does, from 0 to 1."""
    if not candidate:
        return 1.0
    return len(candidate & other) / len(candidate)


def middle_box(line: Polyline, side_m: float) -> Box:
    """A square around the middle of a route. A route that keeps off it runs elsewhere."""
    middle = line.point_at(line.length_m / 2)
    half_lat = side_m / 2 / METERS_PER_DEGREE
    half_lon = half_lat / math.cos(math.radians(middle.lat))
    return Box(
        LatLon(middle.lat - half_lat, middle.lon - half_lon),
        LatLon(middle.lat + half_lat, middle.lon + half_lon),
    )
