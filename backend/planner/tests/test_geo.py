import math

import pytest

from planner.domain.geo import EARTH_RADIUS_M, LatLon, Polyline, haversine_m, simplify

ONE_DEGREE_M = math.pi * EARTH_RADIUS_M / 180


def test_one_degree_of_latitude():
    assert haversine_m(LatLon(0, 0), LatLon(1, 0)) == pytest.approx(ONE_DEGREE_M)


def test_dallas_to_chicago_as_the_crow_flies():
    distance = haversine_m(LatLon(32.7767, -96.7970), LatLon(41.8781, -87.6298))
    assert distance == pytest.approx(1_294_000, rel=0.01)


def test_length_and_point_at():
    line = Polyline.from_points([(0, 0), (1, 0), (2, 0)])
    assert line.length_m == pytest.approx(2 * ONE_DEGREE_M)
    middle = line.point_at(1.5 * ONE_DEGREE_M)
    assert middle.lat == pytest.approx(1.5)
    assert middle.lon == pytest.approx(0)


def test_point_at_is_clamped_to_the_ends():
    line = Polyline.from_points([(0, 0), (1, 0)])
    assert line.point_at(-10) == LatLon(0, 0)
    assert line.point_at(10 * ONE_DEGREE_M) == LatLon(1, 0)


def test_repeated_vertices_are_harmless():
    line = Polyline.from_points([(0, 0), (0, 0), (1, 0)])
    assert line.point_at(0.5 * ONE_DEGREE_M).lat == pytest.approx(0.5)


def test_a_polyline_needs_a_point():
    with pytest.raises(ValueError):
        Polyline.from_points([])


def test_slice_returns_the_part_between_two_distances():
    line = Polyline.from_points([(0, 0), (1, 0), (2, 0), (3, 0)])
    part = line.slice(0.5 * ONE_DEGREE_M, 2.5 * ONE_DEGREE_M)
    assert [round(point.lat, 6) for point in part] == [0.5, 1, 2, 2.5]


def test_simplify_drops_points_on_a_straight_road():
    points = [LatLon(30 + i * 0.01, -100.0) for i in range(101)]
    assert simplify(points, tolerance_m=5) == [points[0], points[-1]]


def test_simplify_keeps_real_bends():
    points = [LatLon(30.0, -100.0), LatLon(30.5, -99.5), LatLon(31.0, -100.0)]
    assert simplify(points, tolerance_m=50) == points


def test_simplify_keeps_short_lines_as_they_are():
    points = [LatLon(30.0, -100.0), LatLon(31.0, -100.0)]
    assert simplify(points, tolerance_m=50) == points
