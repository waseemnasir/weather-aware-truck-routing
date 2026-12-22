from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from planner.domain.geo import LatLon
from planner.services import providers
from planner.services.openmeteo import WeatherError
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
        raise WeatherError("Open-Meteo rate limit reached; try again in a minute")

    monkeypatch.setattr(fakes.weather, "hourly_forecasts", broken)
    response = post_plan(client, trip_body())
    assert response.status_code == 502
    assert "rate limit" in response.json()["detail"]


def test_geocode_suggestions(client, fakes):
    response = client.get("/api/geocode", {"q": "dallas"})
    assert response.json() == {
        "results": [{"label": "Dallas, TX", "lat": 32.7767, "lon": -96.797, "kind": "city"}]
    }


def test_geocode_waits_for_two_letters(client, fakes):
    assert client.get("/api/geocode", {"q": "d"}).json() == {"results": []}


def test_timezone_of_a_place(client, fakes):
    response = client.get("/api/timezone", {"lat": 32.78, "lon": -96.8})
    data = response.json()
    assert data["timezone"] == "America/Chicago"
    assert data["abbreviation"] in {"CST", "CDT"}
    assert datetime.fromisoformat(data["now"]).utcoffset() is not None


def test_detours_fill_in_when_tomtom_offers_one_route(client, fakes):
    fakes.router.routes = [DIRECT]
    fakes.router.detour = lambda via: route_through(ORIGIN, via, DESTINATION)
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
    assert heatmap["hours"] == 48
    assert set(heatmap["metrics"]) == {"overall", "wind", "rain", "snow"}
    for values in heatmap["metrics"].values():
        assert len(values) == 49 * len(heatmap["cells"])
    assert max(heatmap["cells"]) < heatmap["cols"] * heatmap["rows"]
    # 50 mph with a 20,000 lb load is Severe: whole part 3 of the severity.
    assert max(heatmap["metrics"]["overall"]) // heatmap["steps_per_level"] == 3
    assert heatmap["bounds"]["west"] < -100 < heatmap["bounds"]["east"]
    assert heatmap["bounds"]["south"] < 30 < 33 < heatmap["bounds"]["north"]
    assert len(fakes.router.calls) == 1  # the plan's routes were reused


def test_heatmap_errors_match_the_plans(client, fakes):
    fakes.router.error = NoRouteFound("No truck route found between these places")
    response = client.post("/api/heatmap", trip_body(), content_type="application/json")
    assert response.status_code == 422
