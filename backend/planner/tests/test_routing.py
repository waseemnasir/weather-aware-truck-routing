from collections.abc import Sequence
from datetime import UTC, datetime

import pytest

from planner.domain.alternatives import Box
from planner.domain.geo import LatLon
from planner.services.routing import find_routes
from planner.tests.fakes import FakeRouter, route_through

ORIGIN, DESTINATION = LatLon(30.0, -100.0), LatLon(33.0, -100.0)
DEPARTURE = datetime(2026, 12, 22, 14, tzinfo=UTC)
DIRECT = route_through(ORIGIN, DESTINATION)


def find(router: FakeRouter):
    return find_routes(router, ORIGIN, DESTINATION, departure=DEPARTURE, load_lb=20_000)


def test_three_routes_from_tomtom_need_no_detours():
    east = route_through(ORIGIN, LatLon(31.5, -99.0), DESTINATION)
    west = route_through(ORIGIN, LatLon(31.5, -101.0), DESTINATION)
    router = FakeRouter([DIRECT, east, west])

    assert find(router) == [DIRECT, east, west]
    assert len(router.calls) == 1
    assert router.calls[0]["max_alternatives"] == 2


def test_too_few_routes_are_topped_up_with_ways_around_the_known_ones():
    east = route_through(ORIGIN, LatLon(31.5, -99.0), DESTINATION)
    west = route_through(ORIGIN, LatLon(31.5, -101.2), DESTINATION)
    router = FakeRouter([DIRECT], detour=lambda boxes: east if len(boxes) == 1 else west)

    assert find(router) == [DIRECT, east, west]
    # TomTom's answer, then a smaller and a larger area to keep off for each missing route.
    assert len(router.calls) == 5
    (southwest, northeast), around_east = router.calls[-1]["avoid"]
    assert southwest.lat < 31.5 < northeast.lat and southwest.lon < -100 < northeast.lon
    assert around_east.southwest.lon < -99 < around_east.northeast.lon


def test_the_fastest_detour_is_taken():
    near = route_through(ORIGIN, LatLon(31.5, -99.5), DESTINATION)
    far = route_through(ORIGIN, LatLon(31.5, -98.8), DESTINATION)

    def detour(boxes: Sequence[Box]):
        southwest, northeast = boxes[0]
        return near if northeast.lat - southwest.lat < 0.4 else far

    assert find(FakeRouter([DIRECT], detour=detour)) == [DIRECT, near, far]


@pytest.mark.parametrize(
    "detour",
    [
        DIRECT,  # the same road again: TomTom may ignore an area
        route_through(ORIGIN, LatLon(31.5, -99.0), DESTINATION, mph=25),  # far too slow
        None,  # no way around
    ],
)
def test_detours_that_are_no_real_option_are_dropped(detour):
    assert find(FakeRouter([DIRECT], detour=lambda boxes: detour)) == [DIRECT]
