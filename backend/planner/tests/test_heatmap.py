from datetime import UTC, datetime, timedelta

import pytest
from django.core.cache import caches

from planner.api.presenters import heatmap_json
from planner.domain.risk import RiskLevel
from planner.domain.weather import HOUR_S, HourlyForecast
from planner.services.heatmap import build_heatmap
from planner.services.planning import Trip, plan_trip
from planner.tests.fakes import DESTINATION, DIRECT, EAST, ORIGIN, WEST, FakeRouter, FakeWeather


class Squalls(FakeWeather):
    """Weather that changes every hour and every few miles, like a line of thunderstorms."""

    def hourly_forecasts(self, places, until):
        hours = tuple(self.first_hour + i * HOUR_S for i in range(self.hours))

        def series(place, scale, pattern):
            seed = int(place.lat * 100) * 31 + int(place.lon * 100) * 17
            return tuple(scale * ((seed + i * pattern) % 97) / 97 for i in range(self.hours))

        return [
            HourlyForecast(
                hours=hours,
                wind_mph=series(place, 60, 13),
                gust_mph=(None,) * self.hours,
                rain_in=series(place, 1.2, 29),
                snow_in=series(place, 3.5, 41),
                timezone=self.timezone,
            )
            for place in places
        ]


def trip(load_lb: float = 20_000, minutes: int = 95, interval_miles: float = 25) -> Trip:
    leave = datetime.now(UTC) + timedelta(minutes=minutes)
    return Trip(ORIGIN, DESTINATION, leave, load_lb, interval_miles)


def router() -> FakeRouter:
    return FakeRouter([DIRECT, EAST, WEST])


def shown_severity(answer: dict, point: int, moment: datetime) -> float:
    """What the map shows at a point and a moment: the frontend's arithmetic, in Python."""
    since = (moment - datetime.fromisoformat(answer["first_hour"])).total_seconds() / HOUR_S
    hour, share, width = int(since), since % 1, len(answer["points"])

    def value(name: str, at: int) -> int:
        return answer[name][at * width + point]

    wind = value("wind", hour) + (value("wind", hour + 1) - value("wind", hour)) * share
    readings = {"wind": round(wind), "rain": value("rain", hour), "snow": value("snow", hour)}
    tables = answer["severity"]
    return max(tables[name][min(r, len(tables[name]) - 1)] for name, r in readings.items())


@pytest.mark.parametrize("load_lb", [20_000, 35_000, 45_000])
@pytest.mark.parametrize("shares_forecasts", [False, True])
def test_the_map_agrees_with_every_checkpoint_at_its_eta(load_lb, shares_forecasts, monkeypatch):
    if shares_forecasts:
        monkeypatch.setattr("planner.services.planning.MAX_FORECAST_PLACES", 30)
    this_trip, weather = trip(load_lb, interval_miles=10), Squalls()
    plan = plan_trip(this_trip, router=router(), weather=weather)
    answer = heatmap_json(build_heatmap(this_trip, router=router(), weather=weather))
    at = {tuple(point): i for i, point in enumerate(answer["points"])}

    levels = set()
    for route in plan.routes:
        for item in route.checkpoints:
            position = item.checkpoint.position
            point = at[round(position.lon, 5), round(position.lat, 5)]
            shown = shown_severity(answer, point, item.checkpoint.eta)
            # Wind is sent in tenths, so at the very edge of a band it may round across it.
            assert abs(shown - item.risk.level) < 1.02 and shown > item.risk.level - 0.02
            levels.add(item.risk.level)
    assert {RiskLevel.HIGH, RiskLevel.SEVERE, RiskLevel.NO_TRAVEL} <= levels


def test_it_covers_48_hours_from_any_minute_of_the_hour():
    for minutes in (61, 90, 119):
        this_trip = trip(minutes=minutes)
        heatmap = build_heatmap(this_trip, router=router(), weather=FakeWeather())
        end = heatmap.first_hour + timedelta(hours=len(heatmap.hours) - 1)
        assert heatmap.first_hour <= this_trip.departure
        assert end >= this_trip.departure + timedelta(hours=48)


def test_hours_past_the_forecast_are_empty():
    heatmap = build_heatmap(trip(), router=router(), weather=FakeWeather(hours=10))
    assert all(reading is not None for reading in heatmap.hours[0])
    assert all(reading is None for reading in heatmap.hours[-1])
    assert heatmap_json(heatmap)["wind"][-1] == -1


def test_the_heatmap_reuses_the_plans_routes():
    shared, weather, same_trip = router(), FakeWeather(), trip()
    plan_trip(same_trip, router=shared, weather=weather, route_cache=caches["routes"])
    build_heatmap(same_trip, router=shared, weather=weather, route_cache=caches["routes"])
    assert len(shared.calls) == 1
