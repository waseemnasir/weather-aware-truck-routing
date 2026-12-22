from datetime import UTC, datetime, timedelta

from django.core.cache import caches

from planner.domain.risk import RiskLevel
from planner.services.heatmap import HEATMAP_HOURS, build_heatmap
from planner.services.planning import Trip, plan_trip
from planner.tests.fakes import (
    DESTINATION,
    DIRECT,
    EAST,
    ORIGIN,
    WEST,
    FakeRouter,
    FakeWeather,
    gale_on_the_direct_road,
)


def trip(load_lb: float = 20_000) -> Trip:
    return Trip(ORIGIN, DESTINATION, datetime.now(UTC) + timedelta(hours=1), load_lb, 25)


def heatmap(load_lb: float = 20_000, weather=None):
    router = FakeRouter([DIRECT, EAST, WEST])
    return build_heatmap(trip(load_lb), router=router, weather=weather or FakeWeather())


def test_one_frame_for_every_hour_from_departure_to_48_hours():
    result = heatmap()
    assert len(result.frames) == HEATMAP_HOURS + 1 == 49
    assert all(len(frame) == len(result.grid.cells) for frame in result.frames)


def test_colours_follow_the_risk_rules_and_the_load():
    windy = FakeWeather(gale_on_the_direct_road)
    for load_lb, level in [(20_000, RiskLevel.SEVERE), (35_000, RiskLevel.NO_TRAVEL)]:
        result = heatmap(load_lb, windy)
        for center, cell in zip(result.grid.centers, result.frames[0], strict=True):
            in_the_gale = gale_on_the_direct_road(center) > 40
            assert int(cell.overall) == (level if in_the_gale else RiskLevel.LOW)
        assert any(int(cell.overall) == level for cell in result.frames[0])


def test_hours_past_the_forecast_are_empty():
    result = heatmap(weather=FakeWeather(hours=10))
    assert all(cell is not None for cell in result.frames[0])
    assert all(cell is None for cell in result.frames[-1])


def test_the_heatmap_reuses_the_plans_routes():
    router, weather, same_trip = FakeRouter([DIRECT, EAST, WEST]), FakeWeather(), trip()
    plan_trip(same_trip, router=router, weather=weather, route_cache=caches["routes"])
    build_heatmap(same_trip, router=router, weather=weather, route_cache=caches["routes"])
    assert len(router.calls) == 1
