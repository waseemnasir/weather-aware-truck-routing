import pytest

from planner.domain.corridor import (
    MAX_CELLS,
    corridor_grid,
    corridor_half_width_m,
    mercator,
    unproject,
)
from planner.domain.geo import LatLon, Polyline, haversine_m

DENVER, SALT_LAKE_CITY = LatLon(39.74, -104.99), LatLon(40.76, -111.89)
NEW_YORK, LOS_ANGELES = LatLon(40.71, -74.01), LatLon(34.05, -118.24)


def grid_between(*stops: LatLon):
    line = Polyline.from_points(stops)
    half_width_m = corridor_half_width_m(line.length_m)
    return corridor_grid([line], half_width_m), line, half_width_m


def test_mercator_round_trip():
    assert mercator(LatLon(0, 0)) == pytest.approx((0.5, 0.5))
    back = unproject(*mercator(DENVER))
    assert (back.lat, back.lon) == pytest.approx((DENVER.lat, DENVER.lon))


def test_every_cell_is_near_the_route():
    grid, line, half_width_m = grid_between(DENVER, SALT_LAKE_CITY)
    samples = [line.point_at(line.length_m * k / 400) for k in range(401)]
    for center in grid.centers:
        gap = min(haversine_m(center, sample) for sample in samples)
        assert gap <= half_width_m * 1.03


def test_the_grid_has_an_empty_border_to_fade_into():
    grid, _, _ = grid_between(DENVER, SALT_LAKE_CITY)
    assert len(grid.cells) == len(grid.centers) == len(set(grid.cells))
    for cell in grid.cells:
        row, col = divmod(cell, grid.cols)
        assert 0 < row < grid.rows - 1
        assert 0 < col < grid.cols - 1


@pytest.mark.parametrize("stops", [(DENVER, SALT_LAKE_CITY), (NEW_YORK, LOS_ANGELES)])
def test_long_trips_use_coarser_cells_not_more_of_them(stops):
    grid, _, _ = grid_between(*stops)
    assert MAX_CELLS / 4 < len(grid.cells) <= MAX_CELLS


def test_cell_positions_match_the_box():
    grid, _, _ = grid_between(DENVER, SALT_LAKE_CITY)
    left, top = mercator(grid.northwest)
    right, bottom = mercator(grid.southeast)
    for cell, center in zip(grid.cells, grid.centers, strict=True):
        row, col = divmod(cell, grid.cols)
        x = left + (right - left) * (col + 0.5) / grid.cols
        y = top + (bottom - top) * (row + 0.5) / grid.rows
        assert mercator(center) == pytest.approx((x, y))


def test_overlapping_trips_share_points():
    half_way = LatLon(40.4, -108.4)
    one, _, _ = grid_between(DENVER, half_way, SALT_LAKE_CITY)
    other, _, _ = grid_between(SALT_LAKE_CITY, half_way, DENVER)
    assert {(round(c.lat, 6), round(c.lon, 6)) for c in one.centers} == {
        (round(c.lat, 6), round(c.lon, 6)) for c in other.centers
    }
