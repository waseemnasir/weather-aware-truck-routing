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


def test_simplify_stays_within_the_tolerance_of_a_winding_road():
    # Bends of every size, a straight stretch, and a spur that doubles back on itself.
    road = [
        LatLon(40 + 0.3 * math.sin(i / 40) + 0.004 * math.sin(i / 3), -100 + i * 0.002)
        for i in range(2_000)
    ]
    road += [LatLon(road[-1].lat, road[-1].lon + i * 0.001) for i in range(1, 200)]
    road += [LatLon(road[-1].lat + i * 0.001, road[-1].lon) for i in (1, 2, 3, 2, 1, 0)]

    drawn = simplify(road, tolerance_m=50)

    assert len(drawn) < len(road) / 4
    assert (drawn[0], drawn[-1]) == (road[0], road[-1])
    line = Polyline.from_points(drawn)
    samples = [line.point_at(line.length_m * k / 60_000) for k in range(60_001)]
    grid: dict[tuple[int, int], list[LatLon]] = {}
    for sample in samples:
        grid.setdefault((round(sample.lat / 0.002), round(sample.lon / 0.002)), []).append(sample)
    for vertex in road:
        row, col = round(vertex.lat / 0.002), round(vertex.lon / 0.002)
        near = [p for r in (-1, 0, 1) for c in (-1, 0, 1) for p in grid.get((row + r, col + c), [])]
        assert min(haversine_m(vertex, p) for p in near) < 75


def test_simplify_keeps_short_lines_as_they_are():
    points = [LatLon(30.0, -100.0), LatLon(31.0, -100.0)]
    assert simplify(points, tolerance_m=50) == points
