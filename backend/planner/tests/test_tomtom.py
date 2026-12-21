import re
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import pytest
import responses

from planner.domain.geo import LatLon
from planner.services.tomtom import RoutingError, TomTomRouter

ROUTE_URL = re.compile(r"https://api\.tomtom\.com/routing/1/calculateRoute/.+/json")
NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
DALLAS = LatLon(32.7767, -96.7970)
CHICAGO = LatLon(41.8781, -87.6298)


def tt_route(length_m: int = 1_000_000, travel_s: int = 36_000) -> dict:
    return {
        "summary": {
            "lengthInMeters": length_m,
            "travelTimeInSeconds": travel_s,
            "trafficDelayInSeconds": 120,
        },
        "legs": [
            {
                "points": [
                    {"latitude": 32.7767, "longitude": -96.797},
                    {"latitude": 37.0, "longitude": -92.0},
                    {"latitude": 41.8781, "longitude": -87.6298},
                ]
            }
        ],
        "guidance": {
            "instructions": [
                {"routeOffsetInMeters": 0, "travelTimeInSeconds": 0, "roadNumbers": ["I-35"]},
                {
                    "routeOffsetInMeters": 600_000,
                    "travelTimeInSeconds": 21_000,
                    "roadNumbers": ["I-44"],
                },
                {"routeOffsetInMeters": length_m, "travelTimeInSeconds": travel_s},
            ]
        },
    }


def request_of(call):
    url = urlparse(call.request.url)
    return url.path, parse_qs(url.query)


@pytest.fixture
def mocked():
    with responses.RequestsMock(assert_all_requests_are_fired=False) as rsps:
        yield rsps


@pytest.fixture
def router():
    return TomTomRouter("test-key", clock=lambda: NOW)


def test_asks_for_truck_routes_with_alternatives(mocked, router):
    routes = [tt_route(), tt_route(1_050_000, 37_000), tt_route(1_100_000, 39_000)]
    mocked.add(responses.GET, ROUTE_URL, json={"routes": routes})

    result = router.truck_routes(
        DALLAS, CHICAGO, departure=NOW + timedelta(hours=6), load_lb=30_000
    )

    assert len(result) == 3
    path, q = request_of(mocked.calls[0])
    assert path == "/routing/1/calculateRoute/32.776700,-96.797000:41.878100,-87.629800/json"
    assert q["travelMode"] == ["truck"]
    assert q["vehicleWeight"] == [str(round(65_000 * 0.45359237))]  # 35,000 lb truck + load
    assert q["maxAlternatives"] == ["2"]
    assert q["departAt"] == ["2026-12-22T18:00:00+00:00"]
    assert q["instructionsType"] == ["coded"]


def test_reads_geometry_timing_and_main_roads(mocked, router):
    mocked.add(responses.GET, ROUTE_URL, json={"routes": [tt_route()]})

    (route,) = router.truck_routes(
        DALLAS, CHICAGO, departure=NOW + timedelta(hours=1), load_lb=20_000
    )

    assert route.length_m == 1_000_000
    assert route.travel_time_s == 36_000
    assert route.traffic_delay_s == 120
    assert len(route.polyline.points) == 3
    assert route.profile.elapsed_at(300_000) == pytest.approx(10_500)
    assert route.main_roads == ("I-35", "I-44")


def test_a_departure_about_now_is_sent_as_now(mocked, router):
    mocked.add(responses.GET, ROUTE_URL, json={"routes": [tt_route()]})
    router.truck_routes(DALLAS, CHICAGO, departure=NOW + timedelta(seconds=30), load_lb=0)
    assert request_of(mocked.calls[0])[1]["departAt"] == ["now"]


def test_via_points_turn_off_alternatives(mocked, router):
    mocked.add(responses.GET, ROUTE_URL, json={"routes": [tt_route()]})
    router.truck_routes(DALLAS, CHICAGO, departure=NOW, load_lb=0, via=[LatLon(36.0, -95.0)])
    path, q = request_of(mocked.calls[0])
    assert path.count(":") == 2
    assert q["maxAlternatives"] == ["0"]


@pytest.mark.parametrize(
    ("status", "body", "message"),
    [
        (403, {"detailedError": {"code": "Forbidden", "message": "Developer Inactive"}}, "API key"),
        (429, {}, "rate limit"),
        (
            400,
            {
                "error": {
                    "description": "Engine error while executing route request: NO_ROUTE_FOUND"
                }
            },
            "No truck route found",
        ),
        (
            400,
            {"detailedError": {"code": "BAD_INPUT", "message": "Invalid value"}},
            "Invalid value",
        ),
    ],
)
def test_errors_become_readable_routing_errors(mocked, router, status, body, message):
    mocked.add(responses.GET, ROUTE_URL, status=status, json=body)
    with pytest.raises(RoutingError, match=message):
        router.truck_routes(DALLAS, CHICAGO, departure=NOW, load_lb=0)


def test_an_empty_answer_means_no_route(mocked, router):
    mocked.add(responses.GET, ROUTE_URL, json={"routes": []})
    with pytest.raises(RoutingError, match="No truck route found"):
        router.truck_routes(DALLAS, CHICAGO, departure=NOW, load_lb=0)


def test_a_key_is_required():
    with pytest.raises(RoutingError, match="TOMTOM_API_KEY"):
        TomTomRouter("")
