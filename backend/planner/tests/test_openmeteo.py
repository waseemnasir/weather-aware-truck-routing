import json
import uuid
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import pytest
import requests
import responses
from django.core.cache.backends.locmem import LocMemCache

from planner.domain.geo import LatLon
from planner.services.openmeteo import (
    FORECAST_URL,
    OpenMeteoClient,
    WeatherError,
    WeatherUnavailable,
)
from planner.tests.fakes import open_meteo_item

NOW = datetime(2026, 12, 22, 14, 20, tzinfo=UTC)
FIRST_HOUR = int(datetime(2026, 12, 22, 13, tzinfo=UTC).timestamp())  # past_hours=1
DALLAS = LatLon(32.7767, -96.7970)
CHICAGO = LatLon(41.8781, -87.6298)


def om_item(hours: int = 50, wind: float = 12.0) -> dict:
    return open_meteo_item(FIRST_HOUR, hours, wind)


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


def test_a_refusal_returns_at_once_with_what_a_browser_could_ask(mocked, weather):
    mocked.add(
        responses.GET,
        FORECAST_URL,
        json={"error": True, "reason": "Daily API request limit exceeded."},
        status=429,
        headers={"Retry-After": "30"},
    )

    with pytest.raises(WeatherUnavailable, match="Daily") as caught:
        weather.hourly_forecasts([DALLAS], NOW + timedelta(hours=10))

    assert len(mocked.calls) == 1  # no second try, and no 30 seconds of sleep
    assert caught.value.urls == (mocked.calls[0].request.url,)


@pytest.mark.parametrize("trouble", [{"body": requests.ReadTimeout()}, {"status": 502}])
def test_without_an_answer_it_is_the_browsers_turn_at_once(mocked, weather, trouble):
    mocked.add(responses.GET, FORECAST_URL, **trouble)
    with pytest.raises(WeatherUnavailable) as caught:
        weather.hourly_forecasts([DALLAS], NOW + timedelta(hours=10))
    assert len(mocked.calls) == 1  # the driver does not wait for a second try
    assert caught.value.urls == (mocked.calls[0].request.url,)


def test_only_the_refused_part_is_asked_again(mocked, weather):
    places = [LatLon(30 + i * 0.1, -100) for i in range(150)]
    refused = []

    def answer(request):
        count = len(parse_qs(urlparse(request.url).query)["latitude"][0].split(","))
        if count == 50 and not refused:
            refused.append(request.url)
            return 429, {}, json.dumps({"reason": "Minutely API request limit exceeded."})
        return 200, {}, json.dumps([om_item()] * count)

    mocked.add_callback(responses.GET, FORECAST_URL, callback=answer)
    with pytest.raises(WeatherUnavailable) as caught:
        weather.hourly_forecasts(places, NOW + timedelta(hours=10))
    assert list(caught.value.urls) == refused
    calls = len(mocked.calls)

    assert all(weather.hourly_forecasts(places, NOW + timedelta(hours=10)))
    assert len(mocked.calls) == calls + 1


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
