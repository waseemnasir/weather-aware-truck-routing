from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pytest
import responses
from django.core.cache import caches

from planner.domain.geo import LatLon
from planner.domain.weather import HOUR_S
from planner.services import providers
from planner.services.openmeteo import FORECAST_URL, OpenMeteoClient, WeatherError
from planner.services.tomtom import NoRouteFound
from planner.tests.fakes import (
    DESTINATION,
    DIRECT,
    EAST,
    ORIGIN,
    WEST,
    FakeGeocoder,
    FakeRouter,
    FakeWeather,
    gale_on_the_direct_road,
    open_meteo_item,
    route_through,
)


@pytest.fixture
def fakes(monkeypatch):
    router = FakeRouter([DIRECT, EAST, WEST])
    weather = FakeWeather(gale_on_the_direct_road)
    monkeypatch.setattr(providers, "router", lambda: router)
    monkeypatch.setattr(providers, "weather_client", lambda: weather)
    monkeypatch.setattr(providers, "geocoder", lambda: FakeGeocoder())
    return SimpleNamespace(router=router, weather=weather)


def trip_body(**changes):
    body = {
        "origin": {"lat": 30.0, "lon": -100.0},
        "destination": {"lat": 33.0, "lon": -100.0},
        "departure": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
        "load_lb": 20_000,
        "interval_miles": 25,
    }
    body.update(changes)
    return body


def post_plan(client, body):
    return client.post("/api/plan", body, content_type="application/json")


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_plan_returns_routes_checkpoints_and_the_recommendation(client, fakes):
    response = post_plan(client, trip_body())

    assert response.status_code == 200
    plan = response.json()
    assert plan["recommended_route"] == "B"
    assert plan["ranking"] == ["B", "C", "A"]
    assert len(plan["reasons"]) == 2

    direct = plan["routes"][0]
    assert (direct["id"], direct["fastest"], direct["recommended"]) == ("A", True, False)
    assert direct["risk"]["miles"]["severe"] > 0
    assert direct["risk"]["worst"] == "severe"

    first = direct["checkpoints"][0]
    assert set(first) == {"index", "mile", "lat", "lon", "eta", "timezone", "weather", "risk"}
    assert first["eta"].endswith("Z")
    assert first["risk"]["level"] == "low"

    # The line is cut where the level changes; coordinates are [lon, lat].
    assert [segment["level"] for segment in direct["segments"]] == ["low", "severe", "low"]
    assert direct["segments"][0]["coordinates"][0] == [-100.0, 30.0]
    assert direct["segments"][-1]["coordinates"][-1] == [-100.0, 33.0]


def test_routes_are_reused_when_only_the_sampling_changes(client, fakes):
    post_plan(client, trip_body(interval_miles=25))
    post_plan(client, trip_body(interval_miles=10))
    assert len(fakes.router.calls) == 1


@pytest.mark.parametrize(
    ("changes", "field"),
    [
        ({"interval_miles": 30}, "interval_miles"),
        ({"load_lb": -1}, "load_lb"),
        ({"load_lb": 90_000}, "load_lb"),
        ({"departure": "2026-12-22T08:00"}, "departure"),  # no UTC offset
        ({"departure": "2020-01-01T00:00:00Z"}, "departure"),  # in the past
        ({"departure": (datetime.now(UTC) + timedelta(days=8)).isoformat()}, "departure"),
        ({"origin": {"lat": 95, "lon": 0}}, "origin"),
        ({"destination": {"lat": 30.0, "lon": -100.0}}, "non_field_errors"),  # same place
    ],
)
def test_plan_rejects_bad_input(client, fakes, changes, field):
    response = post_plan(client, trip_body(**changes))
    assert response.status_code == 400
    assert field in response.json()


def test_no_route_is_a_422(client, fakes):
    fakes.router.error = NoRouteFound("No truck route found between these places")
    response = post_plan(client, trip_body())
    assert response.status_code == 422
    assert "No truck route" in response.json()["detail"]


def test_a_weather_outage_is_a_502(client, fakes, monkeypatch):
    def broken(places, until):
        raise WeatherError("Open-Meteo could not be reached (ReadTimeout)")

    monkeypatch.setattr(fakes.weather, "hourly_forecasts", broken)
    response = post_plan(client, trip_body())
    assert response.status_code == 502
    assert "could not be reached" in response.json()["detail"]


@pytest.fixture
def refused(fakes, monkeypatch):
    """A server whose free calls to Open-Meteo are used up."""
    client = OpenMeteoClient(cache=caches["default"])
    monkeypatch.setattr(providers, "weather_client", lambda: client)
    with responses.RequestsMock() as mocked:
        reason = {"error": True, "reason": "Daily API request limit exceeded."}
        mocked.add(responses.GET, FORECAST_URL, json=reason, status=429)
        yield


def ask_from_the_browser(url: str, wind: float) -> dict:
    places = parse_qs(urlsplit(url).query)["latitude"][0].split(",")
    this_hour = int(datetime.now(UTC).timestamp()) // HOUR_S * HOUR_S
    body = [open_meteo_item(this_hour - HOUR_S, 73, wind) for _ in places]
    return {"url": url, "body": body if len(body) > 1 else body[0]}


@pytest.mark.parametrize("path", ["/api/plan", "/api/heatmap"])
def test_a_refused_server_works_with_weather_from_the_browser(client, refused, path):
    def post(**changes):
        return client.post(path, trip_body(**changes), content_type="application/json")

    needed = post()
    assert needed.status_code == 503
    assert "Daily" in needed.json()["detail"]

    answers = [ask_from_the_browser(url, wind=33) for url in needed.json()["weather_urls"]]
    result = post(weather_answers=answers)
    assert result.status_code == 200
    if path == "/api/plan":
        checkpoints = [c for route in result.json()["routes"] for c in route["checkpoints"]]
        assert {c["weather"]["wind_mph"] for c in checkpoints} == {33}
    else:
        assert set(result.json()["wind"]) == {330}

    assert post().status_code == 503  # one browser's weather is not used for the next one


def test_made_up_weather_answers_are_a_400(client, fakes):
    for answer in ({"url": "https://example.com", "body": {}}, {"url": "no address", "body": 7}):
        response = post_plan(client, trip_body(weather_answers=[answer]))
        assert response.status_code == 400
        assert "weather_answers" in response.json()


def test_geocode_suggestions(client, fakes):
    response = client.get("/api/geocode", {"q": "dallas"})
    assert response.json() == {
        "results": [{"label": "Dallas, TX", "lat": 32.7767, "lon": -96.797, "kind": "city"}]
    }


def test_timezone_of_a_place(client, fakes):
    response = client.get("/api/timezone", {"lat": 32.78, "lon": -96.8})
    assert response.json() == {"timezone": "America/Chicago"}


def test_detours_fill_in_when_tomtom_offers_one_route(client, fakes):
    fakes.router.routes = [DIRECT]
    # Another road for every route that is known already.
    fakes.router.detour = lambda boxes: route_through(
        ORIGIN, LatLon(31.5, -100 + len(boxes) / 2), DESTINATION
    )
    plan = post_plan(client, trip_body()).json()
    assert [route["id"] for route in plan["routes"]] == ["A", "B", "C"]
    assert plan["warnings"] == []


def test_one_route_only_is_flagged(client, fakes):
    fakes.router.routes = [DIRECT]
    plan = post_plan(client, trip_body()).json()
    assert plan["warnings"] == ["Only 1 distinct truck route found for this trip."]
    assert LatLon(*reversed(plan["routes"][0]["segments"][0]["coordinates"][0])) == ORIGIN


def test_heatmap_covers_48_hours_with_the_plans_routes(client, fakes):
    body = trip_body()
    post_plan(client, body)
    response = client.post("/api/heatmap", body, content_type="application/json")

    assert response.status_code == 200
    heatmap = response.json()
    points = heatmap["points"]
    assert heatmap["hours"] == 48
    for name in ("wind", "rain", "snow"):
        assert len(heatmap[name]) == 50 * len(points)
    # The checkpoints follow the grid, and 50 mph with a 20,000 lb load is Severe.
    assert [-100.0, 30.0] in points[heatmap["grid_points"] :]
    assert max(heatmap["wind"]) == 500
    assert heatmap["severity"]["wind"][500] == pytest.approx(3.5)
    west, south = min(p[0] for p in points), min(p[1] for p in points)
    assert heatmap["bounds"]["west"] < west and heatmap["bounds"]["south"] < south
    assert len(fakes.router.calls) == 1  # the plan's routes were reused


def test_heatmap_errors_match_the_plans(client, fakes):
    fakes.router.error = NoRouteFound("No truck route found between these places")
    response = client.post("/api/heatmap", trip_body(), content_type="application/json")
    assert response.status_code == 422
