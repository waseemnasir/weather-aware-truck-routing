"""Telling routes apart, and detour points for when the provider offers too few."""

from __future__ import annotations

import math
from collections.abc import Sequence

from planner.domain.geo import METERS_PER_DEGREE, LatLon, Polyline

CELL_DEG = 0.01  # about 1 km
SAMPLE_STEP_M = 500.0
# Sideways offsets for detour points, as a share of the straight-line trip length.
DETOUR_OFFSETS = (0.15, -0.15, 0.3, -0.3)

Corridor = frozenset[tuple[int, int]]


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


def detour_points(
    origin: LatLon, destination: LatLon, offsets: Sequence[float] = DETOUR_OFFSETS
) -> list[LatLon]:
    """Points beside the middle of the straight origin-destination line.

    Each offset is a share of the straight-line length; positive offsets lie to
    the left of the direction of travel. Routing through one of these points
    gives an alternative that uses a different corridor.
    """
    mid_lat = (origin.lat + destination.lat) / 2
    x_scale = math.cos(math.radians(mid_lat)) * METERS_PER_DEGREE  # metres per degree of lon
    dx = (destination.lon - origin.lon) * x_scale
    dy = (destination.lat - origin.lat) * METERS_PER_DEGREE
    length = math.hypot(dx, dy)
    if length == 0:
        return []
    left_x, left_y = -dy / length, dx / length
    return [
        LatLon(
            origin.lat + (dy / 2 + left_y * share * length) / METERS_PER_DEGREE,
            origin.lon + (dx / 2 + left_x * share * length) / x_scale,
        )
        for share in offsets
    ]
