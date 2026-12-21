import pytest

from planner.domain.alternatives import corridor_cells, detour_points, shared_share
from planner.domain.geo import LatLon, Polyline, haversine_m

ORIGIN, DESTINATION = LatLon(30.0, -100.0), LatLon(32.0, -100.0)


def test_a_route_fully_shares_its_own_corridor():
    cells = corridor_cells(Polyline.from_points([ORIGIN, DESTINATION]))
    assert shared_share(cells, cells) == 1.0


def test_parallel_routes_far_apart_share_nothing():
    west = corridor_cells(Polyline.from_points([ORIGIN, DESTINATION]))
    east = corridor_cells(Polyline.from_points([(30.0, -99.0), (32.0, -99.0)]))
    assert shared_share(east, west) == 0.0


def test_detour_points_lie_beside_the_middle_of_the_trip():
    left_near, right_near, left_far, right_far = detour_points(ORIGIN, DESTINATION)
    straight = haversine_m(ORIGIN, DESTINATION)
    middle = LatLon(31.0, -100.0)
    assert left_near.lon < -100 < right_near.lon  # heading north, left is west
    assert left_near.lat == pytest.approx(31.0)
    assert haversine_m(middle, left_near) == pytest.approx(0.15 * straight, rel=0.01)
    assert haversine_m(middle, right_far) == pytest.approx(0.30 * straight, rel=0.01)
    assert left_far.lon < left_near.lon


def test_no_detours_for_a_zero_length_trip():
    assert detour_points(ORIGIN, ORIGIN) == []
