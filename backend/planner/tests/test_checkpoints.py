import math
from datetime import UTC, datetime

import pytest

from planner.domain.checkpoints import (
    checkpoint_distances_m,
    checkpoint_spans_m,
    place_checkpoints,
)
from planner.domain.geo import EARTH_RADIUS_M, METERS_PER_MILE, Polyline
from planner.domain.route import RouteOption, TimeProfile

MILE = METERS_PER_MILE
ONE_DEGREE_M = math.pi * EARTH_RADIUS_M / 180
DEPARTURE = datetime(2026, 12, 22, 14, 0, tzinfo=UTC)


def straight_route(length_miles: float, hours: float, drawn_scale: float = 1.0) -> RouteOption:
    """A route due north at constant speed; the drawn line is `drawn_scale` x the length."""
    length_m = length_miles * MILE
    degrees = length_m * drawn_scale / ONE_DEGREE_M
    line = Polyline.from_points(
        [(30.0, -100.0), (30.0 + degrees / 2, -100.0), (30.0 + degrees, -100.0)]
    )
    profile = TimeProfile.from_samples([], total_m=length_m, total_s=hours * 3600)
    return RouteOption(
        polyline=line, length_m=length_m, travel_time_s=hours * 3600, profile=profile
    )


@pytest.mark.parametrize(
    ("length_miles", "interval", "expected_miles"),
    [
        (100, 25, [0, 25, 50, 75, 100]),
        (101, 25, [0, 25, 50, 75, 100, 101]),
        (30, 10, [0, 10, 20, 30]),
        (8, 50, [0, 8]),
        (0, 10, [0]),
    ],
)
def test_checkpoint_distances(length_miles, interval, expected_miles):
    marks = checkpoint_distances_m(length_miles * MILE, interval)
    assert marks == pytest.approx([m * MILE for m in expected_miles])


def test_interval_must_be_positive():
    with pytest.raises(ValueError):
        checkpoint_distances_m(10 * MILE, 0)


def test_time_profile_keeps_city_and_highway_speeds():
    # 10 km of city driving in 15 minutes, then 90 km of highway in 50 minutes.
    profile = TimeProfile.from_samples([(10_000, 900)], total_m=100_000, total_s=3_900)
    assert profile.elapsed_at(5_000) == pytest.approx(450)
    assert profile.elapsed_at(55_000) == pytest.approx(900 + 1_500)
    assert profile.elapsed_at(-1) == 0
    assert profile.elapsed_at(200_000) == 3_900


def test_time_profile_cleans_up_provider_samples():
    profile = TimeProfile.from_samples(
        [(50_000, 2_000), (10_000, 900), (10_000, 950), (30_000, 800), (120_000, 9_999)],
        total_m=100_000,
        total_s=3_900,
    )
    assert profile.distances_m == (0, 10_000, 30_000, 50_000, 100_000)
    # Repeated distances keep the later time, and time never runs backwards.
    assert profile.elapsed_s == (0, 950, 950, 2_000, 3_900)


def test_checkpoints_every_25_miles_with_etas():
    route = straight_route(length_miles=110, hours=2)
    checkpoints = place_checkpoints(route, DEPARTURE, interval_miles=25)

    assert [c.miles for c in checkpoints] == pytest.approx([0, 25, 50, 75, 100, 110])
    assert checkpoints[0].position == route.polyline.points[0]
    assert checkpoints[-1].position.lat == pytest.approx(route.polyline.points[-1].lat)
    elapsed = [(c.eta - DEPARTURE).total_seconds() for c in checkpoints]
    assert elapsed == pytest.approx([m / 110 * 7_200 for m in (0, 25, 50, 75, 100, 110)])


def test_positions_follow_the_drawn_line_when_lengths_differ():
    route = straight_route(length_miles=110, hours=2, drawn_scale=1.02)
    checkpoints = place_checkpoints(route, DEPARTURE, interval_miles=25)

    drawn_degrees = route.polyline.points[-1].lat - 30.0
    assert checkpoints[2].position.lat == pytest.approx(30.0 + drawn_degrees * 50 / 110)
    assert checkpoints[-1].position.lat == pytest.approx(route.polyline.points[-1].lat)


def test_departure_must_be_timezone_aware():
    with pytest.raises(ValueError):
        place_checkpoints(straight_route(10, 1), datetime(2026, 12, 22, 14), 10)


def test_spans_cover_the_route_without_overlap():
    spans = checkpoint_spans_m([0, 25 * MILE, 50 * MILE, 60 * MILE], 60 * MILE)
    flat = [edge / MILE for span in spans for edge in span]
    assert flat == pytest.approx([0, 12.5, 12.5, 37.5, 37.5, 55, 55, 60])
    assert sum(end - start for start, end in spans) == pytest.approx(60 * MILE)
