from datetime import UTC, datetime, timedelta

import pytest

from planner.domain.risk import RiskLevel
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


def plan(load_lb: float = 20_000, wind=gale_on_the_direct_road, **weather_options):
    """Routes A (direct), B (east) and C (west), checkpoints every 10 miles."""
    trip = Trip(ORIGIN, DESTINATION, datetime.now(UTC) + timedelta(hours=1), load_lb, 10)
    router = FakeRouter([DIRECT, EAST, WEST])
    return plan_trip(trip, router=router, weather=FakeWeather(wind, **weather_options))


def test_the_calm_detour_beats_the_fast_road_through_the_gale():
    result = plan()

    assert result.routes[0].summary.miles(RiskLevel.SEVERE) == pytest.approx(70, abs=10)
    assert result.recommended.name == "B"
    assert [result.routes[i].name for i in result.ranking] == ["B", "C", "A"]
    assert result.reasons[0].startswith("vs Route C: same risk,")
    assert result.reasons[1].startswith("vs Route A: ")
    assert "fewer Severe miles" in result.reasons[1]
    assert result.warnings == ()


def test_a_heavy_load_turns_the_gale_into_no_travel():
    result = plan(load_lb=35_000)
    assert result.routes[0].summary.miles(RiskLevel.NO_TRAVEL) == pytest.approx(70, abs=10)
    assert result.recommended.name == "B"


def test_in_calm_weather_the_fastest_route_wins():
    result = plan(wind=lambda place: 10.0)
    assert result.recommended.name == "A"
    assert result.reasons[0].startswith("vs Route B: same risk,")


def test_warns_when_every_route_is_closed():
    result = plan(wind=lambda place: 60.0)
    assert any("Every route meets No-Travel" in warning for warning in result.warnings)


def test_checkpoints_past_the_forecast_have_no_risk_level():
    result = plan(hours=4)  # the forecast ends about three hours from now
    direct = result.routes[0]
    assert direct.checkpoints[0].risk is not None
    assert direct.checkpoints[-1].risk is None
    assert direct.summary.unknown_miles > 0
    assert any("forecast does not reach" in warning for warning in result.warnings)


def test_each_checkpoint_knows_its_time_zone():
    result = plan()
    assert {item.timezone for item in result.routes[0].checkpoints} == {"America/Chicago"}
