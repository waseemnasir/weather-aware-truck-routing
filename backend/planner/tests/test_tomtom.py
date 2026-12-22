import json
import re
import uuid
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

import pytest
import responses
from django.core.cache.backends.locmem import LocMemCache

from planner.domain.alternatives import Box
from planner.domain.geo import LatLon
from planner.services.tomtom import (
    NoRouteFound,
    RoutingError,
    TomTomGeocoder,
    TomTomRouter,
    main_roads,
    parse_place,
)

ROUTE_URL = re.compile(r"https://api\.tomtom\.com/routing/1/calculateRoute/.+/json")
SEARCH_URL = re.compile(r"https://api\.tomtom\.com/search/2/search/.+\.json")
GEOCODE_URL = re.compile(r"https://api\.tomtom\.com/search/2/geocode/.+\.json")
NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
DALLAS = LatLon(32.7767, -96.7970)
CHICAGO = LatLon(41.8781, -87.6298)
HOUSTON = LatLon(29.7604, -95.3698)
SEATTLE = LatLon(47.6062, -122.3321)
MIAMI = LatLon(25.7617, -80.1918)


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


def test_asks_a_stalled_request_again_sooner_on_a_short_trip(mocked, router):
    mocked.add(responses.GET, ROUTE_URL, json={"routes": [tt_route()]})

    for origin, destination in ((DALLAS, HOUSTON), (DALLAS, CHICAGO), (SEATTLE, MIAMI)):
        router.truck_routes(origin, destination, departure=NOW, load_lb=20_000)

    waits_s = [call.request.req_kwargs["timeout"][1] for call in mocked.calls]
    assert waits_s == pytest.approx([7.8, 12.4, 27.9], abs=0.1)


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


def test_timing_comes_from_the_finer_progress_points_when_present(mocked, router):
    item = tt_route()
    item["progress"] = [
        {"pointIndex": 0, "distanceInMeters": 0, "travelTimeInSeconds": 0},
        {"pointIndex": 1, "distanceInMeters": 100_000, "travelTimeInSeconds": 6_000},
        {"pointIndex": 2, "distanceInMeters": 1_000_000, "travelTimeInSeconds": 36_000},
    ]
    mocked.add(responses.GET, ROUTE_URL, json={"routes": [item]})
    (route,) = router.truck_routes(DALLAS, CHICAGO, departure=NOW, load_lb=0)
    assert route.profile.elapsed_at(100_000) == 6_000
    assert request_of(mocked.calls[0])[1]["extendedRouteRepresentation"] == [
        "distance",
        "travelTime",
    ]


def test_main_roads_are_listed_in_driving_order_without_compass_points():
    steps = [("US-75 N", 0), ("I-44 E", 200), ("I-44 E", 500), ("Main St", 900), ("I-55 N", 910)]
    instructions = [
        {"routeOffsetInMeters": offset * 1_000, "roadNumbers": [road]} for road, offset in steps
    ]
    assert main_roads(instructions, 1_000_000) == ("US-75", "I-44", "I-55")  # Main St is too short


def test_a_departure_about_now_is_sent_as_now(mocked, router):
    mocked.add(responses.GET, ROUTE_URL, json={"routes": [tt_route()]})
    router.truck_routes(DALLAS, CHICAGO, departure=NOW + timedelta(seconds=30), load_lb=0)
    assert request_of(mocked.calls[0])[1]["departAt"] == ["now"]


def test_areas_to_avoid_are_posted_and_get_one_route(mocked, router):
    mocked.add(responses.POST, ROUTE_URL, json={"routes": [tt_route()]})
    area = Box(LatLon(36.0, -95.0), LatLon(37.0, -94.0))
    router.truck_routes(DALLAS, CHICAGO, departure=NOW, load_lb=0, avoid=[area])
    assert request_of(mocked.calls[0])[1]["maxAlternatives"] == ["0"]
    assert json.loads(mocked.calls[0].request.body)["avoidAreas"]["rectangles"] == [
        {
            "southWestCorner": {"latitude": 36.0, "longitude": -95.0},
            "northEastCorner": {"latitude": 37.0, "longitude": -94.0},
        }
    ]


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


def test_no_route_has_its_own_error(mocked, router):
    mocked.add(
        responses.GET,
        ROUTE_URL,
        status=400,
        json={"detailedError": {"code": "NO_ROUTE_FOUND", "message": "No route"}},
    )
    with pytest.raises(NoRouteFound):
        router.truck_routes(DALLAS, CHICAGO, departure=NOW, load_lb=0)


def test_an_empty_answer_means_no_route(mocked, router):
    mocked.add(responses.GET, ROUTE_URL, json={"routes": []})
    with pytest.raises(NoRouteFound, match="No truck route found"):
        router.truck_routes(DALLAS, CHICAGO, departure=NOW, load_lb=0)


def test_a_key_is_required():
    with pytest.raises(RoutingError, match="TOMTOM_API_KEY"):
        TomTomRouter("")
    with pytest.raises(RoutingError, match="TOMTOM_API_KEY"):
        TomTomGeocoder("")


def tt_place(label: str, lat: float, lon: float, kind: str = "Geography") -> dict:
    return {
        "type": kind,
        "address": {"freeformAddress": label},
        "position": {"lat": lat, "lon": lon},
    }


@pytest.fixture
def geocoder():
    return TomTomGeocoder("test-key", cache=LocMemCache(f"test-{uuid.uuid4()}", {}))


def test_geocoder_suggests_places_as_the_user_types(mocked, geocoder):
    results = [
        tt_place("Dallas, TX", 32.7767, -96.797),
        tt_place("Dallas, TX", 32.78, -96.8),  # the same label twice is shown once
        tt_place("Dallas Parkway, Plano, TX 75093", 33.0, -96.8, kind="Street"),
    ]
    mocked.add(responses.GET, SEARCH_URL, json={"results": results})

    places = geocoder.search("  Dallas,   TX ")

    assert [(place.label, place.kind) for place in places] == [
        ("Dallas, TX", "city"),
        ("Dallas Parkway, Plano, TX", "street"),  # without the postal code
    ]
    path, q = request_of(mocked.calls[0])
    assert path == "/search/2/search/Dallas%2C%20TX.json"
    assert q["typeahead"] == ["true"]
    assert q["countrySet"] == ["US,CA"]


@pytest.mark.parametrize(
    ("address", "label"),
    [
        ("Denver, CO", "Denver, CO"),
        ("350 5th Avenue, New York, NY 10001", "350 5th Avenue, New York, NY"),
        ("Main Street, Springfield, MO 65802-1234", "Main Street, Springfield, MO"),
        ("Karachi Drive, Markham ON L3S 0B5", "Karachi Drive, Markham, ON"),
        ("Old US 50, Salida, CO", "Old US 50, Salida, CO"),
        ("Quebec", "Quebec"),
    ],
)
def test_places_are_named_without_their_postal_code(address, label):
    assert parse_place(tt_place(address, 40.0, -90.0)).label == label


def test_geocoder_answers_repeat_searches_from_the_cache(mocked, geocoder):
    mocked.add(responses.GET, SEARCH_URL, json={"results": [tt_place("Dallas, TX", 32.8, -96.8)]})
    geocoder.search("dallas")
    geocoder.search("Dallas")
    assert len(mocked.calls) == 1


def test_geocoder_falls_back_when_the_search_quota_is_used_up(mocked, geocoder):
    mocked.add(responses.GET, SEARCH_URL, status=429, json={})
    mocked.add(responses.GET, GEOCODE_URL, json={"results": [tt_place("Dallas, TX", 32.8, -96.8)]})
    assert [place.label for place in geocoder.search("dallas")] == ["Dallas, TX"]


def test_geocoder_waits_for_three_letters(mocked, geocoder):
    assert geocoder.search("da") == []
    assert len(mocked.calls) == 0
