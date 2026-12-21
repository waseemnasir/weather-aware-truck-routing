import json
import uuid
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import pytest
import responses
from django.core.cache.backends.locmem import LocMemCache

from planner.domain.geo import LatLon
from planner.services.openmeteo import FORECAST_URL, OpenMeteoClient, WeatherError

NOW = datetime(2026, 12, 22, 14, 20, tzinfo=UTC)
FIRST_HOUR = int(datetime(2026, 12, 22, 13, tzinfo=UTC).timestamp())  # past_hours=1
DALLAS = LatLon(32.7767, -96.7970)
CHICAGO = LatLon(41.8781, -87.6298)


def om_item(hours: int = 50, wind: float = 12.0) -> dict:
    return {
        "latitude": 0,
        "longitude": 0,
        "timezone": "America/Chicago",
        "utc_offset_seconds": -21_600,
        "hourly_units": {
            "time": "unixtime",
            "wind_speed_10m": "mp/h",
            "wind_gusts_10m": "mp/h",
            "rain": "inch",
            "showers": "inch",
            "snowfall": "inch",
        },
        "hourly": {
            "time": [FIRST_HOUR + i * 3600 for i in range(hours)],
            "wind_speed_10m": [wind] * hours,
            "wind_gusts_10m": [wind + 8] * hours,
            "rain": [0.02] * hours,
            "showers": [0.01] * hours,
            "snowfall": [0.0] * hours,
        },
    }


def query(call) -> dict[str, list[str]]:
    return parse_qs(urlparse(call.request.url).query)


@pytest.fixture
def mocked():
    with responses.RequestsMock(assert_all_requests_are_fired=False) as rsps:
        yield rsps


@pytest.fixture
def weather():
    return OpenMeteoClient(cache=LocMemCache(f"test-{uuid.uuid4()}", {}), clock=lambda: NOW)


def test_many_places_in_one_request(mocked, weather):
    mocked.add(responses.GET, FORECAST_URL, json=[om_item(), om_item(wind=30.0)])

    dallas, chicago = weather.hourly_forecasts([DALLAS, CHICAGO], NOW + timedelta(hours=10))

    assert len(mocked.calls) == 1
    q = query(mocked.calls[0])
    assert q["latitude"] == ["32.78,41.88"]
    assert q["longitude"] == ["-96.80,-87.63"]
    assert q["wind_speed_unit"] == ["mph"]
    assert q["precipitation_unit"] == ["inch"]
    assert q["timeformat"] == ["unixtime"]
    assert q["forecast_hours"] == ["48"]
    assert dallas.rain_in[0] == pytest.approx(0.03)  # rain + showers
    assert chicago.wind_mph[0] == 30.0
    assert dallas.timezone == "America/Chicago"


def test_repeat_requests_come_from_the_cache(mocked, weather):
    mocked.add(responses.GET, FORECAST_URL, json=om_item())  # one place: an object, not a list
    weather.hourly_forecasts([DALLAS], NOW + timedelta(hours=5))
    weather.hourly_forecasts([DALLAS], NOW + timedelta(hours=5))
    assert len(mocked.calls) == 1


def test_nearby_points_share_one_forecast(mocked, weather):
    mocked.add(responses.GET, FORECAST_URL, json=om_item())
    a, b = weather.hourly_forecasts([DALLAS, LatLon(32.7801, -96.7951)], NOW + timedelta(hours=5))
    assert a is b
    assert query(mocked.calls[0])["latitude"] == ["32.78"]


def test_a_longer_trip_fetches_a_longer_forecast(mocked, weather):
    mocked.add(responses.GET, FORECAST_URL, json=om_item(hours=50))
    mocked.add(responses.GET, FORECAST_URL, json=om_item(hours=100))
    weather.hourly_forecasts([DALLAS], NOW + timedelta(hours=5))
    weather.hourly_forecasts([DALLAS], NOW + timedelta(days=3))
    assert len(mocked.calls) == 2
    assert query(mocked.calls[1])["forecast_hours"] == ["96"]


def test_large_requests_are_split(mocked, weather):
    def reply(request):
        count = len(parse_qs(urlparse(request.url).query)["latitude"][0].split(","))
        return 200, {}, json.dumps([om_item()] * count)

    mocked.add_callback(responses.GET, FORECAST_URL, callback=reply)
    places = [LatLon(30 + i * 0.1, -100.0) for i in range(150)]

    forecasts = weather.hourly_forecasts(places, NOW + timedelta(hours=2))

    assert len(mocked.calls) == 2
    assert all(forecast is not None for forecast in forecasts)


def test_errors_carry_the_reason(mocked, weather):
    mocked.add(
        responses.GET,
        FORECAST_URL,
        status=400,
        json={"error": True, "reason": "Latitude must be in range of -90 to 90"},
    )
    with pytest.raises(WeatherError, match="Latitude must be in range"):
        weather.hourly_forecasts([DALLAS], NOW + timedelta(hours=1))


def test_unexpected_units_are_refused(mocked, weather):
    item = om_item()
    item["hourly_units"]["wind_speed_10m"] = "km/h"
    mocked.add(responses.GET, FORECAST_URL, json=item)
    with pytest.raises(WeatherError, match="units"):
        weather.hourly_forecasts([DALLAS], NOW + timedelta(hours=1))


def test_until_must_be_timezone_aware(weather):
    with pytest.raises(ValueError):
        weather.hourly_forecasts([DALLAS], datetime(2026, 12, 22, 18))
