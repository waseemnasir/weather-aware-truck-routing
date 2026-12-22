import pytest

from planner.domain.alternatives import corridor_cells, middle_box, shared_share
from planner.domain.geo import LatLon, Polyline, haversine_m

ORIGIN, DESTINATION = LatLon(30.0, -100.0), LatLon(32.0, -100.0)


def test_a_route_fully_shares_its_own_corridor():
    cells = corridor_cells(Polyline.from_points([ORIGIN, DESTINATION]))
    assert shared_share(cells, cells) == 1.0


def test_parallel_routes_far_apart_share_nothing():
    west = corridor_cells(Polyline.from_points([ORIGIN, DESTINATION]))
    east = corridor_cells(Polyline.from_points([(30.0, -99.0), (32.0, -99.0)]))
    assert shared_share(east, west) == 0.0


def test_the_box_to_keep_off_is_a_square_around_the_middle_of_the_route():
    southwest, northeast = middle_box(Polyline.from_points([ORIGIN, DESTINATION]), 40_000)
    assert (southwest.lat + northeast.lat) / 2 == pytest.approx(31.0)
    assert (southwest.lon + northeast.lon) / 2 == pytest.approx(-100.0)
    southeast = LatLon(southwest.lat, northeast.lon)
    assert haversine_m(southeast, northeast) == pytest.approx(40_000, rel=0.01)
    assert haversine_m(southwest, southeast) == pytest.approx(40_000, rel=0.01)
