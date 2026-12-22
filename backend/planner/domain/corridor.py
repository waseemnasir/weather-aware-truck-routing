"""A grid of weather points over the corridor around a trip's routes.

The grid is square in Web Mercator, the map's own projection, so the frontend can
lay it over the map as an image and it lines up exactly. Cells sit on a fixed
world-wide lattice, so overlapping trips ask for the same points and share the
cached forecasts.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

from planner.domain.geo import METERS_PER_DEGREE, LatLon, Polyline, haversine_m

# Cell sizes to choose from, in degrees of longitude (0.25 is about 13 mi at 40N).
CELL_SIZES_DEG = (0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0, 1.25, 1.5, 2.0, 3.0)
MAX_CELLS = 200  # each cell is one Open-Meteo location


def mercator(point: LatLon) -> tuple[float, float]:
    """Web Mercator position from 0 to 1: x runs east from 180W, y runs south from 85N."""
    y = math.asinh(math.tan(math.radians(point.lat))) / math.pi
    return (point.lon + 180) / 360, (1 - y) / 2


def unproject(x: float, y: float) -> LatLon:
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y))))
    return LatLon(lat, x * 360 - 180)


@dataclass(frozen=True)
class CorridorGrid:
    """Cells within the corridor, inside a cols x rows box whose row 0 is the north."""

    cols: int
    rows: int
    northwest: LatLon  # outer corners of the box
    southeast: LatLon
    cells: tuple[int, ...]  # row-major indices of the cells near a route
    centers: tuple[LatLon, ...]  # the middle of each of those cells


def corridor_half_width_m(route_length_m: float) -> float:
    """How far the corridor reaches to each side: 30 km on short trips, up to 80 km (50 mi)."""
    return min(80_000.0, max(30_000.0, 0.1 * route_length_m))


def corridor_grid(
    lines: Sequence[Polyline], half_width_m: float, max_cells: int = MAX_CELLS
) -> CorridorGrid:
    """The finest grid that covers every route's corridor with at most `max_cells` cells."""
    line = lines[0]
    lat = line.point_at(line.length_m / 2).lat
    # A straight corridor from end to end is the least the grid has to cover.
    least_area_m2 = haversine_m(line.points[0], line.points[-1]) * 2 * half_width_m
    for size_deg in CELL_SIZES_DEG[:-1]:
        cell_m = size_deg * METERS_PER_DEGREE * math.cos(math.radians(lat))
        if least_area_m2 / cell_m**2 > 2 * max_cells:
            continue  # far too fine for this trip; skip the work of counting
        cells = _cells_near(lines, half_width_m, size_deg / 360)
        if len(cells) <= max_cells:
            return _grid(cells, size_deg / 360)
    coarsest = CELL_SIZES_DEG[-1] / 360
    return _grid(_cells_near(lines, half_width_m, coarsest), coarsest)


def _cells_near(
    lines: Sequence[Polyline], half_width_m: float, size: float
) -> set[tuple[int, int]]:
    """(row, col) of every lattice cell a route crosses or passes within `half_width_m` of."""
    near: set[tuple[int, int]] = set()
    for line in lines:
        steps = max(1, math.ceil(line.length_m / (half_width_m / 4)))
        for k in range(steps + 1):
            point = line.point_at(line.length_m * k / steps)
            x, y = mercator(point)
            near.add((math.floor(y / size), math.floor(x / size)))
            # Mercator stretches distances by 1/cos(lat), the same in every direction.
            radius = half_width_m / (360 * METERS_PER_DEGREE * math.cos(math.radians(point.lat)))
            for row in range(math.floor((y - radius) / size), math.floor((y + radius) / size) + 1):
                dy = (row + 0.5) * size - y
                for col in range(
                    math.floor((x - radius) / size), math.floor((x + radius) / size) + 1
                ):
                    dx = (col + 0.5) * size - x
                    if dx * dx + dy * dy <= radius * radius:
                        near.add((row, col))
    return near


def _grid(cells: set[tuple[int, int]], size: float) -> CorridorGrid:
    # One empty cell all round, so the drawn corridor can fade out at its edges.
    top = min(row for row, _ in cells) - 1
    left = min(col for _, col in cells) - 1
    rows = max(row for row, _ in cells) - top + 2
    cols = max(col for _, col in cells) - left + 2
    ordered = sorted(cells)
    return CorridorGrid(
        cols=cols,
        rows=rows,
        northwest=unproject(left * size, top * size),
        southeast=unproject((left + cols) * size, (top + rows) * size),
        cells=tuple((row - top) * cols + (col - left) for row, col in ordered),
        centers=tuple(unproject((col + 0.5) * size, (row + 0.5) * size) for row, col in ordered),
    )
