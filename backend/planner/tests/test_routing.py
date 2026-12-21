from datetime import UTC, datetime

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


def test_too_few_routes_are_topped_up_through_detour_points():
    router = FakeRouter([DIRECT], detour=lambda via: route_through(ORIGIN, via, DESTINATION))

    routes = find(router)

    assert len(routes) == 3
    assert routes[0] is DIRECT
    assert len(router.calls) == 5  # TomTom's answer, then four detours asked at once


def test_detours_that_repeat_a_route_or_drag_on_are_dropped():
    def detour(via: LatLon):
        if via.lon < -100:  # west side: TomTom snaps back onto the direct road
            return DIRECT
        return route_through(ORIGIN, via, DESTINATION, mph=25)  # east side: far too slow

    assert find(FakeRouter([DIRECT], detour=detour)) == [DIRECT]


def test_failed_detours_are_skipped():
    assert find(FakeRouter([DIRECT], detour=lambda via: None)) == [DIRECT]
